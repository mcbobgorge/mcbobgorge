#!/usr/bin/env python3
"""Make the phone-sized WebP copies of the site's photos (see build_lib/images.py).

Run after adding or replacing a blog photo or the About page photo:

    pip install -r requirements.txt   # Pillow, only this tool needs it
    python3 tools/resize_photos.py

Writes blog/img/resized/ and resized/ (for wooding-pond.jpg), each with a
manifest.json. Commit them with the photo. Copies that are up to date are kept.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "build_lib"))

import images  # noqa: E402

try:
    from PIL import Image, ImageOps
except ImportError:
    sys.exit("Pillow is needed: pip install -r requirements.txt")

QUALITY = 72
PHOTO_SUFFIXES = {".jpg", ".jpeg", ".png"}


def resize_folder(folder: Path, files: list[Path], widths: tuple[int, ...]) -> int:
    out_dir = folder / "resized"
    out_dir.mkdir(exist_ok=True)
    manifest = images.load_manifest(folder)
    made = 0
    for src in files:
        digest = images.sha256(src)
        old = manifest.get(src.name)
        if old and old["sha256"] == digest and all(
            (out_dir / f"{src.stem}-{w}.webp").exists() for w in old["widths"]
        ):
            continue
        with Image.open(src) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            w, h = im.size
            # Skip a width within 10% of the original: the original width stands in for it.
            use = sorted({x for x in widths if x <= w * 0.9} | {min(max(widths), w)})
            for width in use:
                copy = im if width == w else im.resize((width, round(h * width / w)), Image.LANCZOS)
                copy.save(out_dir / f"{src.stem}-{width}.webp", "WEBP", quality=QUALITY, method=6)
        manifest[src.name] = {"sha256": digest, "width": w, "height": h, "widths": use}
        made += 1
        print(f"resized {src.relative_to(ROOT)} -> {use}")
    # Drop copies of photos that are gone.
    live = {f.name for f in files}
    for name in [n for n in manifest if n not in live]:
        for width in manifest.pop(name)["widths"]:
            (out_dir / f"{Path(name).stem}-{width}.webp").unlink(missing_ok=True)
    images.manifest_path(folder).write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    return made


def main() -> int:
    blog_img = ROOT / "blog" / "img"
    posts = sorted(p for p in blog_img.iterdir() if p.suffix.lower() in PHOTO_SUFFIXES)
    made = resize_folder(blog_img, posts, images.POST_WIDTHS)
    made += resize_folder(ROOT, [ROOT / "wooding-pond.jpg"], images.POND_WIDTHS)
    print(f"{made} photo(s) resized; the rest were up to date")
    return 0


if __name__ == "__main__":
    sys.exit(main())
