import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "build_lib"))

import images  # noqa: E402
import posts  # noqa: E402
from reviews import ValidationError  # noqa: E402


class ResponsiveTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.photo = self.dir / "a.jpg"
        self.photo.write_bytes(b"photo")
        (self.dir / "resized").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def write_manifest(self, digest):
        entry = {"sha256": digest, "width": 1600, "height": 1000, "widths": [800, 1600]}
        images.manifest_path(self.dir).write_text(json.dumps({"a.jpg": entry}))
        for w in (800, 1600):
            (self.dir / "resized" / f"a-{w}.webp").write_bytes(b"x")

    def test_srcset_from_manifest(self):
        self.write_manifest(images.sha256(self.photo))
        info = images.responsive(self.photo, "img/a.jpg")
        self.assertEqual(info.srcset, "img/resized/a-800.webp 800w, img/resized/a-1600.webp 1600w")
        self.assertEqual((info.width, info.height), (1600, 1000))

    def test_missing_or_stale_copies_fail_the_build(self):
        with self.assertRaisesRegex(ValidationError, "resize_photos"):
            images.responsive(self.photo, "img/a.jpg")
        self.write_manifest("old")
        with self.assertRaisesRegex(ValidationError, "changed"):
            images.responsive(self.photo, "img/a.jpg")

    def test_figure_uses_picture(self):
        info = images.Responsive(1600, 1000, "img/resized/a-800.webp 800w")
        out = posts.body_html("![Alt](img/a.jpg)", photo=lambda src: info)
        self.assertIn('<picture><source type="image/webp" srcset="img/resized/a-800.webp 800w"', out)
        self.assertIn('<img class="post-img" src="img/a.jpg" alt="Alt" width="1600" height="1000"></picture>', out)


class RepoPhotosTest(unittest.TestCase):
    def test_every_blog_photo_has_current_copies(self):
        folder = ROOT / "blog" / "img"
        for photo in folder.iterdir():
            if photo.suffix.lower() in {".jpg", ".jpeg", ".png"}:
                images.responsive(photo, f"img/{photo.name}")
        images.responsive(ROOT / "wooding-pond.jpg", "wooding-pond.jpg")


if __name__ == "__main__":
    unittest.main()
