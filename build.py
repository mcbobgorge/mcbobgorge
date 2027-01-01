#!/usr/bin/env python3
"""Build the static site from content/reviews/*.md and content/posts/*.md into the repo tree.

Run: python3 build.py
Reads content/reviews/*.md and content/posts/*.md, writes reviews/<slug>.html,
blog/<slug>.html, blog/index.html, index.html (the homepage: the best coconut
water ranking, canonical to best-coconut-water.html), coconut-water.html, feed.xml,
sitemap.xml, about.html, weather/files.json, and copies style.css.
Exits non-zero with a clear message if validation fails.
"""
import hashlib
import json
import shutil
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "build_lib"))

from reviews import ValidationError, load_all  # noqa: E402
import render  # noqa: E402
import filters  # noqa: E402
import dataset  # noqa: E402
import posts as posts_lib  # noqa: E402

CONTENT_REVIEWS = ROOT / "content" / "reviews"
OUT_REVIEWS = ROOT / "reviews"
OUT_BRANDS = ROOT / "brands"
TEMPLATES = ROOT / "templates"
CONTENT_POSTS = ROOT / "content" / "posts"
OUT_BLOG = ROOT / "blog"


def siblings_line(current) -> str:
    """Cross-links from one filtered ranking to the full ranking and the others."""
    others = [s for s in filters.PAGES if s["slug"] != current["slug"]]
    links = " ".join(
        f'<a href="{s["slug"]}.html">{s["h1"]}</a>.' for s in others
    )
    return f"More rankings: {links}"


def site_config() -> dict:
    with open(ROOT / "content" / "site.toml", "rb") as fh:
        return tomllib.load(fh)


PUBLISH_FILES = [
    "index.html",
    "best-coconut-water.html",
    "404.html",
    "rating-guide.html",
    "about.html",
    "coconut-water.html",
    "style.css",
    "feed.xml",
    "sitemap.xml",
    "robots.txt",
    "llms.txt",
    "CNAME",
    "deb40f8399261227a16024fc1038b027.txt",
    "coconut-water-data.html",
    "coconut-water-scores.csv",
] + [f"{spec['slug']}.html" for spec in filters.PAGES]


def stage(out_dir: Path, reviews, brands, posts) -> None:
    """Copy only the files the public site needs into out_dir (for deployment)."""
    if out_dir.exists():
        shutil.rmtree(out_dir)
    (out_dir / "reviews").mkdir(parents=True)
    (out_dir / "brands").mkdir(parents=True)
    for name in PUBLISH_FILES:
        src = ROOT / name
        if src.exists():
            shutil.copy(src, out_dir / name)
    # Loose images used by the top-level pages (e.g. wooding-pond.jpg)
    for pattern in ("*.jpg", "*.png", "*.ico", "*.svg"):
        for src in ROOT.glob(pattern):
            shutil.copy(src, out_dir / src.name)
    for r in reviews:
        shutil.copy(OUT_REVIEWS / f"{r.slug}.html", out_dir / "reviews" / f"{r.slug}.html")
    shutil.copytree(OUT_REVIEWS / "img", out_dir / "reviews" / "img")
    shutil.copytree(ROOT / "data", out_dir / "data")
    for brand in brands:
        name = f"{render.brand_slug(brand)}.html"
        shutil.copy(OUT_BRANDS / name, out_dir / "brands" / name)
    (out_dir / "blog").mkdir()
    shutil.copy(OUT_BLOG / "index.html", out_dir / "blog" / "index.html")
    for p in posts:
        shutil.copy(OUT_BLOG / f"{p.slug}.html", out_dir / "blog" / f"{p.slug}.html")
    if (OUT_BLOG / "img").exists():
        shutil.copytree(OUT_BLOG / "img", out_dir / "blog" / "img", ignore=shutil.ignore_patterns("manifest.json"))
    # Self-hosted headline font, and the phone-sized copies of wooding-pond.jpg.
    shutil.copytree(ROOT / "fonts", out_dir / "fonts")
    shutil.copytree(ROOT / "resized", out_dir / "resized", ignore=shutil.ignore_patterns("manifest.json"))
    # Temporary, unlisted pages: served as-is, never linked or put in the sitemap.
    if (ROOT / "unlisted").exists():
        shutil.copytree(ROOT / "unlisted", out_dir / "unlisted")
    # Nate's short unlisted page at /pv (noindex, not linked, not in the sitemap).
    if (ROOT / "pv").exists():
        shutil.copytree(ROOT / "pv", out_dir / "pv")
    # Nate's Dec 19 walk guide at /dec19 (noindex, not linked, not in the sitemap).
    if (ROOT / "dec19").exists():
        shutil.copytree(ROOT / "dec19", out_dir / "dec19")
    # Nate's Dec 21 night walk at /dec21 (noindex, not linked, not in the sitemap).
    if (ROOT / "dec21").exists():
        shutil.copytree(ROOT / "dec21", out_dir / "dec21")
    # Three weekend walk guides at /walks (noindex, not linked, not in the sitemap).
    if (ROOT / "walks").exists():
        shutil.copytree(ROOT / "walks", out_dir / "walks")
    # Nate's weather map at /weather (noindex, not linked, not in the sitemap).
    if (ROOT / "weather").exists():
        shutil.copytree(ROOT / "weather", out_dir / "weather", ignore=shutil.ignore_patterns("README.md"))


def list_weather_files(folder: Path) -> None:
    """Write weather/files.json: every file of the weather page with its SHA-256. With it, weather/sw.js can
    tell when a phone has the whole of a new version, and opens the page from the phone. Commit it like the
    generated pages, because GitHub can also publish the repo tree itself."""
    files = {
        path.relative_to(folder).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(folder.rglob("*"))
        if path.is_file() and path.name not in ("README.md", "files.json", "sw.js") and not path.name.startswith(".")
    }
    (folder / "files.json").write_text(json.dumps(files, indent=1) + "\n", encoding="utf-8")


def main() -> int:
    out_dir = None
    args = sys.argv[1:]
    if args[:1] == ["--out"] and len(args) == 2:
        out_dir = ROOT / args[1]
    elif args:
        print("usage: build.py [--out DIR]", file=sys.stderr)
        return 2
    try:
        reviews = load_all(CONTENT_REVIEWS)
        posts = posts_lib.load_all(CONTENT_POSTS, ROOT)
    except ValidationError as e:
        print(f"build failed: {e}", file=sys.stderr)
        return 1

    ranked = render.by_score(reviews)
    brands = render.brands_with_multiple(reviews)
    for r in reviews:
        out_path = OUT_REVIEWS / f"{r.slug}.html"
        out_path.write_text(render.render_review_page(r, ranked, brands), encoding="utf-8")

    OUT_BRANDS.mkdir(exist_ok=True)
    for brand, items in brands.items():
        page = render.render_brand_page(brand, items, ranked, brands)
        (OUT_BRANDS / f"{render.brand_slug(brand)}.html").write_text(page, encoding="utf-8")

    (ROOT / "coconut-water.html").write_text(render.render_listing_page(reviews, filters.narrower_links()), encoding="utf-8")
    best_page = render.render_best_page(reviews, site_config()["best_page_intro"], filters.narrower_links())
    (ROOT / "best-coconut-water.html").write_text(best_page, encoding="utf-8")
    # The homepage is the full ranking. It is the same page as best-coconut-water.html
    # (same canonical), because GitHub Pages cannot send a server-side redirect.
    (ROOT / "index.html").write_text(best_page, encoding="utf-8")
    (ROOT / "rating-guide.html").write_text(
        (TEMPLATES / "rating-guide.html").read_text(encoding="utf-8"), encoding="utf-8"
    )
    (ROOT / "404.html").write_text(
        (TEMPLATES / "404.html").read_text(encoding="utf-8"), encoding="utf-8"
    )

    for spec in filters.PAGES:
        subset = filters.page_subset(spec, reviews)
        page = render.render_filtered_page(spec, subset, ranked, siblings_line(spec))
        (ROOT / f"{spec['slug']}.html").write_text(page, encoding="utf-8")

    (ROOT / "coconut-water-data.html").write_text(render.render_data_page(reviews), encoding="utf-8")
    (ROOT / "coconut-water-scores.csv").write_text(dataset.csv_text(reviews), encoding="utf-8")
    (ROOT / "data").mkdir(exist_ok=True)
    (ROOT / "data" / "ratings.csv").write_text(dataset.csv_text(reviews), encoding="utf-8")

    # Drop pages for posts that no longer have a source file, so they stop being served.
    live = {f"{p.slug}.html" for p in posts} | {"index.html"}
    for old in OUT_BLOG.glob("*.html") if OUT_BLOG.exists() else []:
        if old.name not in live:
            old.unlink()
    OUT_BLOG.mkdir(exist_ok=True)
    (OUT_BLOG / "index.html").write_text(render.render_blog_index(posts), encoding="utf-8")
    for p in posts:
        (OUT_BLOG / f"{p.slug}.html").write_text(render.render_post_page(p), encoding="utf-8")

    (ROOT / "feed.xml").write_text(render.render_feed(reviews, posts), encoding="utf-8")
    (ROOT / "sitemap.xml").write_text(render.render_sitemap(reviews, posts), encoding="utf-8")

    (ROOT / "about.html").write_text(render.render_about_page(), encoding="utf-8")
    shutil.copy(TEMPLATES / "style.css", ROOT / "style.css")

    tag = render.analytics_snippet(site_config().get("ga_measurement_id", ""))
    if tag:
        names = ["index.html", "about.html", "coconut-water.html", "best-coconut-water.html", "404.html", "coconut-water-data.html", "rating-guide.html"]
        names += [f"{spec['slug']}.html" for spec in filters.PAGES]
        pages = [ROOT / n for n in names]
        pages += sorted(OUT_REVIEWS.glob("*.html")) + sorted(OUT_BRANDS.glob("*.html"))
        pages += sorted(OUT_BLOG.glob("*.html"))
        for page in pages:
            html = page.read_text(encoding="utf-8")
            if "googletagmanager.com" in html:
                continue
            page.write_text(html.replace("</head>", tag + "</head>", 1), encoding="utf-8")
        print(f"analytics tag added to {len(pages)} pages")

    if (ROOT / "weather").exists():
        list_weather_files(ROOT / "weather")

    if out_dir is not None:
        stage(out_dir, reviews, brands, posts)
        print(f"staged publishable files in {out_dir.name}/")

    print(
        f"built {len(reviews)} review pages + {len(brands)} brand pages + "
        f"{len(posts)} blog posts + listing + feed + sitemap"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
