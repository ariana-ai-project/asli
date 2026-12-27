import io
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile
from . import release as r

SHA = "a" * 40


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        p = Path(temp.name)
        env = patch.multiple(r, ROOT=p / "code", DROP=p / "current", BACKUPS=p / "backups", DATA=p / "live.sqlite")
        env.start()
        self.addCleanup(env.stop)
        db = sqlite3.connect(r.DATA)
        db.executescript("create table original(n); insert into original values (42);")
        db.close()
        r.DROP.write_text("original")

    def test_exact_push_only(self):
        run = dict(head_sha=SHA, head_branch="main", event="push", status="completed",
                   conclusion="success", head_repository={"full_name": r.REPO})
        with patch.object(r, "github", return_value={"workflow_runs": [run]}):
            self.assertTrue(r.passed(SHA))
            self.assertFalse(r.passed("b" * 40))
            for key, value in [("event", "pull_request"), ("conclusion", "failure"), ("head_branch", "dev")]:
                with patch.dict(run, {key: value}):
                    self.assertFalse(r.passed(SHA))

    def test_unsafe_archive(self):
        buf = io.BytesIO()
        with ZipFile(buf, "w") as archive:
            archive.writestr("asli-" + SHA + "/frontend/../../bad", "bad")
        with self.assertRaisesRegex(ValueError, "Unsafe"):
            r.extract(buf, r.ROOT, SHA)

    def exercise(self, healthy, stale=False):
        def stage(sha):
            (r.ROOT / sha).mkdir()
        with patch.object(r, "head", side_effect=[SHA, "b" * 40 if stale else SHA]), \
                patch.object(r, "passed", return_value=True), patch.object(r, "stage", stage), \
                patch.object(r, "healthy", return_value=healthy), patch.object(r.subprocess, "run") as call:
            if healthy:
                r.publish()
            else:
                with self.assertRaisesRegex(RuntimeError, "health"):
                    r.publish()
            return call.call_count

    def test_upgrade(self):
        self.assertEqual(self.exercise(True), 2)
        self.assertIn(SHA, r.DROP.read_text())
        self.assertIn(r.ORIGIN, (r.ROOT / SHA / "release.env").read_text())
        for path in [r.DATA, next(r.BACKUPS.iterdir())]:
            db = sqlite3.connect(path)
            self.assertEqual(db.execute("select n from original").fetchone(), (42,))
            db.close()

    def test_rollback(self):
        self.assertEqual(self.exercise(False), 4)
        self.assertEqual(r.DROP.read_text(), "original")
        self.assertTrue((r.ROOT / ("failed-" + SHA)).is_file())

    def test_superseded(self):
        self.assertEqual(self.exercise(True, stale=True), 0)
        self.assertEqual(r.DROP.read_text(), "original")
