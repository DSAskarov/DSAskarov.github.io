"""Back up publicly released files only. Python 3.9+, no credentials or dependencies."""
import argparse
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import urllib.request

API = "https://functions.yandexcloud.net/d4enbk0c6huhltqsm5av?a="
SITE = "https://dsaskarov.github.io"
PART = 393216
LIMIT = 16 * 1024 * 1024
TOTAL = 128 * 1024 * 1024
MANIFEST_LIMIT = 6 * 1024 * 1024


def require(ok, why):
    if not ok:
        raise ValueError(why)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("Unexpected redirect")


def request(action, **fields):
    body = json.dumps(fields).encode() if fields else None
    req = urllib.request.Request(API + action, data=body, headers={
        "Origin": SITE, "Content-Type": "application/json", "Cache-Control": "no-cache"})
    limit = MANIFEST_LIMIT if action == "published" else 530000
    with urllib.request.build_opener(NoRedirect).open(req, timeout=30) as resp:
        data = resp.read(limit + 1)
        require(resp.status == 200 and len(data) <= limit, "Unexpected API response")
        return json.loads(data)


def metadata(pid, obj):
    size = obj["size"]
    require(obj.get("ok") is True and type(size) is int and 0 < size <= LIMIT
            and obj["parts"] == (size + PART - 1) // PART
            and obj["ext"] in ("zip", "apk", "exe")
            and re.fullmatch("[0-9a-f]{64}", obj["sha256"]), "Invalid file metadata")
    return dict(pid=pid, size=size, ext=obj["ext"], sha256=obj["sha256"])


def validate(snapshot):
    require(snapshot.get("format") == 1 and snapshot["catalog"]["version"] == 1, "Version")
    cards = snapshot["catalog"]["projects"]
    require(isinstance(cards, list) and len(cards) <= 1000, "Invalid catalog")
    ids, hosted = set(), set()
    for c in cards:
        pid = c["id"]
        require(re.fullmatch("c-[a-z0-9][a-z0-9_-]{0,37}", pid) and pid not in ids, "Invalid ID")
        ids.add(pid)
        if c["dlUrl"] == SITE + "/download.html#" + pid:
            hosted.add(pid)
    files = snapshot.get("files")
    if files is not None:
        require(isinstance(files, list) and len(files) == len(hosted) <= 300, "File count")
        for f in files:
            require(f["pid"] in hosted, "Unexpected file")
            hosted.remove(f["pid"])
            metadata(f["pid"], dict(f, ok=True, parts=(f["size"] + PART - 1) // PART))
        require(sum(f["size"] for f in files) <= TOTAL, "Storage limit")
    return sorted(hosted)


def digest_ok(path, f):
    if path.is_symlink() or not path.is_file() or path.stat().st_size != f["size"]:
        return False
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(PART), b""):
            h.update(chunk)
    return h.hexdigest() == f["sha256"]


def atomic(path, chunks, meta=None):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        temp = Path(out.name)
        try:
            for chunk in chunks:
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())
            out.close()
            if meta:
                require(digest_ok(temp, meta), "Digest mismatch")
            os.replace(temp, path)
        finally:
            out.close()
            temp.unlink(missing_ok=True)


def parts(f, api):
    for i, start in enumerate(range(0, f["size"], PART)):
        data = api("publicFile", pid=f["pid"], part=i, sha256=f["sha256"])
        chunk = base64.b64decode(data["data"], validate=True)
        require(len(chunk) == min(PART, f["size"] - start), "Truncated part")
        yield chunk


def capture(root, api=request):
    local = Path(__file__).resolve().parents[1]
    require(local != root.resolve() and local not in root.resolve().parents,
            "Keep backups outside the website repository")
    objects = root / "objects"
    objects.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(not objects.is_symlink(), "Invalid object directory")
    snapshot = dict(format=1, catalog=api("published"))
    def get(pid):
        return metadata(pid, api("publicFile", pid=pid))
    snapshot["files"] = [get(pid) for pid in validate(snapshot)]
    validate(snapshot)
    for f in snapshot["files"]:
        path = objects / f["sha256"]
        if not digest_ok(path, f):
            atomic(path, parts(f, api), f)
        require(get(f["pid"]) == f, "Release changed during backup")
    require(api("published") == snapshot["catalog"], "Catalog changed during backup")
    payload = json.dumps(snapshot, ensure_ascii=False, sort_keys=True, indent=2).encode()
    require(len(payload) <= MANIFEST_LIMIT, "Large catalog")
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    manifest = root / (stamp + "-" + hashlib.sha256(payload).hexdigest() + ".json")
    atomic(manifest, [payload])
    return manifest


def verify(manifest, destination=None):
    require(not manifest.is_symlink() and manifest.stat().st_size <= MANIFEST_LIMIT, "Invalid manifest")
    payload = manifest.read_bytes()
    require(manifest.stem.endswith("-" + hashlib.sha256(payload).hexdigest()), "Manifest mismatch")
    snapshot = json.loads(payload)
    require(isinstance(snapshot.get("files"), list), "Missing inventory")
    validate(snapshot)
    objects = manifest.parent / "objects"
    require(not objects.is_symlink(), "Invalid object directory")
    for f in snapshot["files"]:
        require(digest_ok(objects / f["sha256"], f), "Missing or corrupt object")
    if destination:
        destination.mkdir(mode=0o700, exist_ok=False)
        try:
            for f in snapshot["files"]:
                target = destination / (f["pid"] + "." + f["ext"] + ".quarantine")
                with (objects / f["sha256"]).open("rb") as src:
                    atomic(target, iter(lambda: src.read(PART), b""), f)
            atomic(destination / manifest.name, [payload])
        except BaseException:
            shutil.rmtree(destination)
            raise
    return len(snapshot["files"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    for cmd in ("save", "verify", "restore"):
        p = sub.add_parser(cmd)
        p.add_argument("path", type=Path)
        if cmd == "restore":
            p.add_argument("destination", type=Path)
    args = parser.parse_args()
    path = capture(args.path) if args.action == "save" else args.path
    count = verify(path, getattr(args, "destination", None))
    print("OK", count, "files", path)
