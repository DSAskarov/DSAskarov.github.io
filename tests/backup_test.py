"""Run from the repository root with python -B tests/backup_test.py."""
import base64
import hashlib
from pathlib import Path
import tempfile
import unittest
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import project_backup as b


class Recovery(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = b"PK\x03\x04" + bytes(range(256)) * 3500
        self.sha = hashlib.sha256(self.data).hexdigest()
        self.calls = []
        self.pid = "c-demo"
        self.card = dict(id=self.pid, dlUrl=b.SITE + "/download.html#" + self.pid)
        self.dst = self.root / "restore"

    def api(self, action, **args):
        if action == "published":
            return dict(version=1, projects=[dict(self.card), dict(id="c-ext", dlUrl="https://example.org/a.zip")])
        self.assertEqual(action, "publicFile")
        self.assertEqual(args["pid"], self.pid)
        if "part" not in args:
            return dict(ok=True, size=len(self.data), parts=3, sha256=self.sha, ext="zip")
        self.calls.append(args["part"])
        start = args["part"] * b.PART
        return dict(data=base64.b64encode(self.data[start:start+b.PART]).decode())

    def test_roundtrip(self):
        path = b.capture(self.root, self.api)
        self.assertEqual(b.verify(path, self.dst), 1)
        self.assertEqual((self.dst / "c-demo.zip.quarantine").read_bytes(), self.data)
        self.assertEqual(len(list(self.dst.iterdir())), 2)
        with self.assertRaises(FileExistsError):
            b.verify(path, self.dst)
        b.capture(self.root, self.api)
        self.assertEqual(self.calls, [0, 1, 2])

    def test_corruption(self):
        path = b.capture(self.root, self.api)
        (self.root / "objects" / self.sha).write_bytes(b"X" * len(self.data))
        with self.assertRaises(ValueError):
            b.verify(path, self.dst)
        self.assertFalse(self.dst.exists())
        b.capture(self.root, self.api)
        self.assertEqual(b.verify(path), 1)
        path.write_bytes(path.read_bytes() + b" ")
        with self.assertRaises(ValueError):
            b.verify(path)

    def test_interruption(self):
        def interrupted(action, **args):
            if args.get("part") == 1:
                raise TimeoutError()
            return self.api(action, **args)
        with self.assertRaises(TimeoutError):
            b.capture(self.root, interrupted)
        self.assertFalse(list(self.root.rglob("*.*")))

    def test_unsafe_id(self):
        self.card["id"] = "../escape"
        with self.assertRaises(ValueError):
            b.capture(self.root, self.api)

    def test_withdrawn(self):
        def changed(action, **args):
            if self.calls and action == "published":
                return dict(version=1, projects=[])
            return self.api(action, **args)
        with self.assertRaises(ValueError):
            b.capture(self.root, changed)
        self.assertFalse(list(self.root.glob("*.json")))


if __name__ == "__main__":
    unittest.main()
