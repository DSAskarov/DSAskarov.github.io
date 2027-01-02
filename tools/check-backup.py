"""Offline export and recovery tests. Run python3 -B tools/check-backup.py."""
import base64, gzip, hashlib, io, json, os, shutil, subprocess, tempfile, unittest, zipfile
from pathlib import Path
from unittest.mock import patch
import backup as bk

# Exercise the exact server code without network, credentials or global YDB access.
SERVER=r"""
const s=require("fs").readFileSync("server/api/index.js","utf8");
const a=s.indexOf('if (b.done) {',s.indexOf('if (a === "backup"'));
const b=s.indexOf('\n  }',a);
const block=s.slice(a,b);
const AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
const run=new AsyncFunction('driver','TypedData','zlib','cfgGet','smtpDec','b','cfgSet',block);
const assert=require("node:assert/strict");
let fail=false,logged=null;
const driver={tableClient:{withSession:async fn=>fn({
 executeQuery:async sql=>{
  const [,name,limit,offset]=/FROM (\w+).* LIMIT (\d+) OFFSET (\d+)/.exec(sql);
  if(fail&&name==="users")throw Error();
  let rows=[];
  if(name==="cfg")rows=[{k:"salt",v:"sample"}];
  if(name==="users")rows=Array.from({length:1234},(_,i)=>({uid:String(i),ts:"1678204347780"})).slice(+offset,+offset+Number(limit));
  return {resultSets:[{rows}]}
 }
})}};
async function call(t,b={}){
 const x=await run(driver,{createNativeObjects:v=>v.rows},require("zlib"),async()=>t,x=>x,b,async(k,v)=>{logged=JSON.parse(v)});
 return JSON.parse(x.body)
}
(async()=>{
 assert.equal((await call("")).error,"disk");
 const sample=await call("probe");
 assert.ok(sample.gz);
 fail=true;assert.equal((await call("probe")).error,"export");
 await call("probe",{done:true,ok:true});assert.equal(logged.verified,false);
 await call("probe",{done:true,ok:true,verified:true});assert.equal(logged.verified,true);
 process.stdout.write(sample.gz)
})()
"""
class TestBackup(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gz=base64.b64decode(subprocess.check_output(["node","-e",SERVER],cwd=Path(__file__).resolve().parents[1]))

    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.target=self.root/"restore"
        self.data=json.loads(gzip.decompress(self.gz))
        with zipfile.ZipFile(self.root/"site.zip","w") as z:
            for name in ("index.html","mod.html","kabinet.html","server/api/index.js","server/api/package.json"):
                z.writestr(name,"demo")
        self.save()

    def save(self):
        (self.root/"db.json.gz").write_bytes(gzip.compress(json.dumps(self.data).encode()))
        hashes={f:bk.digest(self.root/f) for f in bk.FILES}
        (self.root/"manifest.json").write_text(json.dumps(dict(v=2,commit="a"*40,sha256=hashes)))

    def test_roundtrip(self):
        self.assertEqual(self.data["counts"]["users"],1234)
        self.assertTrue({"usess","msess","ulogin","ucode","tgout","tglink"}.isdisjoint(self.data["tables"]))
        self.assertEqual(bk.recover(self.root,self.target),1235)
        self.assertEqual((self.target/"site/index.html").read_text(),"demo")
        with self.assertRaises(FileExistsError):bk.recover(self.root,self.target)

    def test_corruption(self):
        (self.root/"site.zip").write_bytes(b"bad")
        with self.assertRaises(ValueError):bk.validate(self.root)

    def test_incomplete(self):
        self.data["cut"]=["users"]
        self.save()
        with self.assertRaises(ValueError):bk.validate(self.root)

    def test_duplicate(self):
        self.data["tables"]["users"][10]["uid"]="1"
        self.save()
        with self.assertRaises(ValueError):bk.validate(self.root)

    def test_legacy(self):
        self.data["v"]=1
        self.data["tables"]["ulogin"]=[{"code":"placeholder"}]
        self.save()
        (self.root/"manifest.json").unlink()
        with self.assertRaises(FileNotFoundError):bk.validate(self.root)
        self.assertEqual(bk.recover(self.root,self.target,True),1235)

    def test_invalid_archive(self):
        with zipfile.ZipFile(self.root/"site.zip","a") as z:z.writestr("../escaped.txt","demo")
        self.save()
        with self.assertRaises(ValueError):bk.recover(self.root,self.target)
        self.assertFalse(self.target.exists())

    def test_disk_mismatch(self):
        with patch.object(bk,"disk",return_value=dict(href="https://uploader.disk.yandex.net/test",size=5,sha256="0"*64)),patch.object(bk,"request"),patch("time.sleep"):
            with self.assertRaises(ValueError):bk.upload("","test",self.root/"site.zip")

    def test_retention(self):
        entries=[{"name":"run-20270101-%d-1"%n,"type":"dir"} for n in range(10,26)]
        entries.append({"name":"personal","type":"dir"})
        removed=[]
        def disk(token,folder,**kwargs):
            if kwargs.get("method")=="DELETE":
                removed.append(folder)
                return
            items=entries if not folder else [{"name":n,"type":"file"} for n in (*bk.FILES,"manifest.json")]
            return {"_embedded":{"items":items}}
        with patch.object(bk,"disk",disk):bk.retain("fake")
        self.assertEqual(removed,["run-20270101-11-1","run-20270101-10-1"])
if __name__=="__main__":unittest.main()
