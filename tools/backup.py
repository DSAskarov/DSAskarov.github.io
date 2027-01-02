"""Verify backups and rehearse recovery offline. No write path to production YDB."""
import argparse, base64, datetime as dt, gzip, hashlib, json, os, re, shutil
import sqlite3, stat, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request, zipfile
from pathlib import Path

KEYS = dict(users="uid",uauth="k",uprof="uid",team="name",teamacc="uid",own="id",
    orders="id",purch="uid,id",receipts="id",scores="game,nk",rate="pid,k",inbox="id",
    msgs="room,ts,id",replies="id,ts",mgames="uid,gid",tg="chat",statsub="name",bans="ip",
    prio="id",devs="dev",dlscan="h",modlog="ts,id",mgon="d",pv="pid,day,dev",hstat="day,k",cfg="k")
FILES = ("db.json.gz","site.zip")
API="https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a=backup"
DISK="https://cloud-api.yandex.net/v1/disk/resources"
ROOT="app:/iigry/"
MAX_SIZE=128*1024*1024

def require(test, name="integrity"):
    if not test:
        raise ValueError(name)

def digest(path):
    with path.open("rb") as fp:
        return hashlib.file_digest(fp,"sha256").hexdigest()

def validate(path, legacy=False):
    if not legacy:
        manifest=json.loads((path/"manifest.json").read_bytes())
        require(manifest["v"]==2 and re.fullmatch("[a-f0-9]{40}",manifest["commit"]))
    for f in FILES:
        file=path/f
        require(file.stat().st_size<=MAX_SIZE)
        if not legacy:
            require(digest(file)==manifest["sha256"][f])
    with gzip.open(path/FILES[0]) as fp:
        raw=fp.read(MAX_SIZE+1)
    require(len(raw)<=MAX_SIZE)
    data=json.loads(raw)
    if legacy and data["v"]==1:
        for field in ("ulogin","tglink","tgout"):
            data["tables"].pop(field,None)
        data["counts"]={k:len(rows) for k,rows in data["tables"].items()}
        data["v"]=2
    require(data["v"]==2 and data["ts"]>0 and data["cut"]==[])
    require(set(data["tables"])==set(KEYS))
    for table, rows in data["tables"].items():
        require(isinstance(rows,list) and len(rows)==data["counts"][table])
        seen=set()
        for row in rows:
            require(isinstance(row,dict))
            key=tuple(str(row[k]) for k in KEYS[table].split(',') if row[k] is not None)
            require(len(key)==len(KEYS[table].split(',')) and key not in seen)
            seen.add(key)
            if table=="cfg" and row["k"]=="dsa:creators:1":
                state=json.loads(row["v"])
                for field in ("claims","contracts","teams","founders"):
                    require(isinstance(state[field],list))
    require(any(r["k"]=="salt" and r["v"] for r in data["tables"]["cfg"]))
    with zipfile.ZipFile(path/FILES[1]) as z:
        names=z.namelist()
        require({"index.html","kabinet.html","mod.html","server/api/index.js","server/api/package.json"}<=set(names))
        require(len(names)==len(set(names)) and sum(f.file_size for f in z.infolist())<=MAX_SIZE)
        for f in z.infolist():
            parts=f.filename.rstrip("/").split("/")
            require(not stat.S_ISLNK(f.external_attr>>16) and all(part not in ("",".","..") and ":" not in part and "\\" not in part for part in parts))
        require(z.testzip() is None)
    return data

def recover(path, destination, legacy=False):
    """Use a fresh private directory and check every row after a local round trip."""
    data=validate(path,legacy)
    destination.mkdir(mode=0o700,parents=False,exist_ok=False)
    try:
        db=destination/"rehearsal.sqlite"
        conn=sqlite3.connect(db)
        try:
            for t,rows in data["tables"].items():
                require(t in KEYS)
                conn.execute(f'CREATE TABLE "{t}"(seq INTEGER PRIMARY KEY, payload TEXT NOT NULL)')
                conn.executemany(f'INSERT INTO "{t}" VALUES (?,?)',((n,json.dumps(row,ensure_ascii=False)) for n,row in enumerate(rows)))
            conn.commit()
        finally:
            conn.close()
        conn=sqlite3.connect(db)
        try:
            require(conn.execute("PRAGMA integrity_check").fetchone()==("ok",))
            for t,rows in data["tables"].items():
                require([json.loads(r[0]) for r in conn.execute(f'SELECT payload FROM "{t}" ORDER BY seq')]==rows)
        finally:
            conn.close()
        with zipfile.ZipFile(path/"site.zip") as z:
            z.extractall(destination/"site")
        return sum(data["counts"].values())
    except BaseException:
        shutil.rmtree(destination)
        raise

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def request(url,method="GET",headers=None,body=None):
    req=urllib.request.Request(url,method=method,headers=headers or {},data=body)
    for wait in (0,3,12):
        if wait: time.sleep(wait)
        try:
            with urllib.request.build_opener(NoRedirect).open(req,timeout=45) as response:
                return json.loads(response.read() or b"{}")
        except urllib.error.HTTPError as ex:
            if ex.code not in (408,429,500,502,503,504):raise
        except (urllib.error.URLError,TimeoutError):pass
    raise RuntimeError("network")

def disk(token, path, op="",method="GET",**kwargs):
    query=urllib.parse.urlencode(dict(path=ROOT+path,**kwargs))
    return request(DISK+op+"?"+query,method,{"Authorization":"OAuth "+token})

def upload(token,folder,file):
    target=folder+"/"+file.name
    url=disk(token,target,"/upload",overwrite="false")["href"]
    u=urllib.parse.urlparse(url)
    require(u.scheme=="https" and not u.username and u.hostname and u.hostname.endswith((".yandex.net",".yandex.ru",".yandex.com")),"upload")
    request(url,"PUT",{"Content-Type":"application/octet-stream"},file.read_bytes())
    for wait in (0,2,6):
        if wait:time.sleep(wait)
        try:
            meta=disk(token,target,fields="size,sha256")
        except urllib.error.HTTPError as ex:
            if ex.code==404:continue
            raise
        if meta.get("size")==file.stat().st_size and meta.get("sha256")==digest(file):return
    raise ValueError("upload")

def retain(token):
    folders=disk(token,"",limit=100,sort="-name")["_embedded"]["items"]
    names=sorted((f["name"] for f in folders if f["type"]=="dir" and re.fullmatch(r"run-\d{8}-\d+-\d+",f["name"])),reverse=True)
    valid=0
    for name in names:
        files=disk(token,name,limit=4)["_embedded"]["items"]
        if len(files)!=3 or {f["name"] for f in files if f["type"]=="file"}!={*FILES,"manifest.json"}:continue
        valid+=1
        if valid>14:
            disk(token,name,method="DELETE",permanently="false")

def backup(path):
    require(os.environ.get("CRON_KEY"),"config")
    def server(payload):
        return request(API,"POST",{"Content-Type":"application/json","X-Cron-Key":os.environ["CRON_KEY"]},json.dumps(payload).encode())
    stage="network"
    try:
        r=server({})
        stage="export"
        require(not r.get("error"),r.get("error"))
        token=r.get("token")
        require(token and re.fullmatch(r"[\w.-]{20,200}",token),"disk")
        require(r["cut"]==[])
        (path/FILES[0]).write_bytes(base64.b64decode(r["gz"],validate=True))
        subprocess.run(["git","archive","--format=zip","-o",str(path/FILES[1]),"HEAD"],check=True)
        stage="integrity"
        commit=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
        meta=dict(v=2,commit=commit,sha256={name:digest(path/name) for name in FILES})
        (path/"manifest.json").write_text(json.dumps(meta))
        count=recover(path,path/"check")
        stage="upload"
        today=dt.datetime.now(dt.timezone(dt.timedelta(hours=3))).strftime("%Y%m%d")
        folder=f'run-{today}-{int(os.environ["GITHUB_RUN_ID"])}-{int(os.environ["GITHUB_RUN_ATTEMPT"])}'
        try:
            disk(token,"",method="PUT")
        except urllib.error.HTTPError as ex:
            if ex.code!=409:raise
        disk(token,folder,method="PUT")
        for file in (*FILES,"manifest.json"):
            upload(token,folder,path/file)
        stage="network"
        server(dict(done=True,ok=True,verified=True,folder=folder,size=sum((path/n).stat().st_size for n in FILES)))
    except Exception as ex:
        if str(ex) in ("network","disk","integrity","export","upload"):stage=str(ex)
        try:server(dict(done=True,ok=False,error=stage))
        except Exception:pass
        print("::error::Backup failed at "+stage)
        return 1
    print("Verified backup",folder,"rows",count)
    try:retain(token)
    except Exception:print("::warning::Old backups retained, inspect available storage")
    return 0

def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory",type=Path,nargs="?")
    parser.add_argument("--restore",type=Path)
    parser.add_argument("--scheduled",action="store_true")
    parser.add_argument("--legacy",action="store_true",help="Rehearse a trusted old backup without a manifest, no prior hash verification")
    args=parser.parse_args()
    if args.legacy:
        if args.scheduled or not args.directory or (args.directory/"manifest.json").exists():parser.error("Legacy mode applies only to old archives without manifest")
        print("Warning: no manifest. Original file hashes and table completeness cannot be confirmed.",file=sys.stderr)
    if args.scheduled:
        if os.environ.get("GITHUB_ACTIONS")!="true" or args.directory or args.restore:parser.error("CI only")
        with tempfile.TemporaryDirectory() as d:return backup(Path(d))
    if not args.directory:parser.error("Select directory")
    if args.restore:print("Recovered rows",recover(args.directory,args.restore,args.legacy))
    else:print("Verified rows",sum(validate(args.directory,args.legacy)["counts"].values()))
    return 0

if __name__=="__main__":
    try:sys.exit(main())
    except Exception as ex:
        print("Backup check failed",type(ex).__name__,file=sys.stderr)
        sys.exit(1)
