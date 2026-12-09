import os
import tempfile
import time
import unittest
from pathlib import Path

from retention import erase_context, sweep_expired


class RetentionTests(unittest.TestCase):
    def test_sweep_keeps_pinned_dirs_and_drops_idle_contexts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            live = root / "live"
            idle = root / "idle"
            pinned = root / "ouroboros"
            for path in (live, idle, pinned, root / "auth"):
                path.mkdir()
            now = time.time()
            os.utime(live, (now, now))
            os.utime(idle, (now - 100_000, now - 100_000))
            os.utime(pinned, (now - 100_000, now - 100_000))
            chunk = root / "chunks" / "a.bin"
            chunk.parent.mkdir()
            chunk.write_bytes(b"x")
            os.utime(chunk, (now - 100_000, now - 100_000))
            out = sweep_expired(root, 86_400, now)
            self.assertEqual(out["contexts"], 1)
            self.assertEqual(out["chunks"], 1)
            self.assertTrue(live.is_dir())
            self.assertFalse(idle.exists())
            self.assertTrue(pinned.is_dir())
            self.assertTrue((root / "auth").is_dir())

    def test_ttl_zero_skips(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(sweep_expired(Path(tmp), 0, time.time())["skipped"], True)

    def test_unbind_all_erases_the_directory(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "ctx").mkdir()
            (root / "ctx" / "state.npz").write_bytes(b"1")
            (root / "ctx.json").write_text("{}", encoding="utf-8")
            erase_context(root, "ctx")
            self.assertFalse((root / "ctx").exists())
            self.assertFalse((root / "ctx.json").exists())


if __name__ == "__main__":
    unittest.main()
