"""Phone-sized copies of the site's photos.

Originals stay as they are (they are also the share-preview images). Next to
each photo folder, `resized/` holds WebP copies at a few widths plus
`manifest.json`, and pages offer the copies with srcset, so a phone downloads a
copy sized for its screen instead of the full camera file.

The copies are made by `python3 tools/resize_photos.py` (needs Pillow) and
committed, so the build itself stays standard-library only. The build refuses
to run if a photo has no copies, or changed since its copies were made, and
prints that command.
"""
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

from reviews import ValidationError

# Widths of the copies, per kind of photo. A copy is never wider than its original.
POST_WIDTHS = (800, 1200, 1600)
POND_WIDTHS = (480, 960)
# How wide the photo shows, so the browser can pick a copy. Keep in step with style.css
# (body padding is 16px a side under 600px, 20px above; .post-body is 680px at most).
POST_SIZES = "(max-width: 600px) calc(100vw - 32px), (max-width: 720px) calc(100vw - 40px), 680px"
POND_SIZES = "(max-width: 600px) calc(100vw - 32px), 480px"

FIX = "run: python3 tools/resize_photos.py"


@dataclass
class Responsive:
    width: int  # the original's size, for the img width/height attributes
    height: int
    srcset: str  # relative to the page's folder, like the original's src


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest_path(folder: Path) -> Path:
    return folder / "resized" / "manifest.json"


def load_manifest(folder: Path) -> dict:
    p = manifest_path(folder)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def responsive(src_file: Path, src_url: str) -> Responsive:
    """The copies of src_file, as listed in its folder's manifest. src_url is how
    the page refers to the original, e.g. img/photo.jpg."""
    entry = load_manifest(src_file.parent).get(src_file.name)
    if entry is None:
        raise ValidationError(f"{src_file.name} has no phone-sized copies; {FIX}")
    if entry["sha256"] != sha256(src_file):
        raise ValidationError(f"{src_file.name} changed since its copies were made; {FIX}")
    url_dir = src_url.rsplit("/", 1)[0] + "/resized/" if "/" in src_url else "resized/"
    for width in entry["widths"]:
        if not (src_file.parent / "resized" / f"{src_file.stem}-{width}.webp").exists():
            raise ValidationError(f"{src_file.stem}-{width}.webp is missing; {FIX}")
    srcset = ", ".join(f"{url_dir}{src_file.stem}-{w}.webp {w}w" for w in entry["widths"])
    return Responsive(width=entry["width"], height=entry["height"], srcset=srcset)


def picture(img_attrs: str, info: Responsive | None, sizes: str) -> str:
    """An <img>, wrapped in <picture> with the WebP copies when there are any.
    The original stays as the fallback src for browsers without WebP."""
    if info is None:
        return f"<img {img_attrs}>"
    img = f'<img {img_attrs} width="{info.width}" height="{info.height}">'
    return (
        f'<picture><source type="image/webp" srcset="{info.srcset}" sizes="{sizes}">'
        f"{img}</picture>"
    )
