"""Filtered ranking pages, built from tag fields Nate already records.

Every word on these pages comes from his own scores and flags. Nothing here
describes how anything tastes.
"""

from render import by_score, ordinal, fmt_overall


def _positions(subset, ranked):
    index = {r.slug: i for i, r in enumerate(ranked, start=1)}
    return [index[r.slug] for r in subset]


def _placings_line(subset, ranked):
    spots = sorted(_positions(subset, ranked))
    if len(spots) > 8:
        return ""
    worded = [ordinal(n) for n in spots]
    joined = ", ".join(worded[:-1]) + f" and {worded[-1]}"
    return f" Overall they placed {joined}."


def organic_intro(subset, ranked):
    return (
        f"{len(subset)} of the {len(ranked)} coconut waters I have scored are organic."
    )


def no_sugar_intro(subset, ranked):
    return (
        f"{len(subset)} of the {len(ranked)} coconut waters I have scored have no added sugar."
    )


def unpasteurized_intro(subset, ranked):
    return (
        f"{len(subset)} of the {len(ranked)} coconut waters I have scored are unpasteurized."
        + _placings_line(subset, ranked)
    )


def _origin_count_line(ranked):
    missing = sum(1 for r in ranked if not r.origin)
    if not missing:
        return ""
    return (
        f" Another {missing} reviews have no origin listed."
    )


def origin_intro(country, adjective):
    def intro(subset, ranked):
        return (
            f"{len(subset)} of the {len(ranked)} coconut waters I have scored are from {country}."
            + _placings_line(subset, ranked)
            + _origin_count_line(ranked)
        )
    return intro


def _origin_page(country, adjective):
    return {
        "slug": f"best-{adjective.lower()}-coconut-water",
        "h1": f"The Best {adjective} Coconut Water",
        "description": (
            f"Every coconut water from {country} that I have bought and scored, ranked best "
            "to worst by overall score, with a one-line verdict and a link to each review."
        ),
        "ld_name": f"{adjective} coconut waters I have bought and scored, ranked",
        "predicate": lambda r, c=country: r.origin == c,
        "intro": origin_intro(country, adjective),
    }


PAGES = [
    {
        "slug": "best-organic-coconut-water",
        "h1": "The Best Organic Coconut Water",
        "description": (
            "Every organic coconut water I have bought and scored, ranked best to worst by "
            "overall score, with a one-line verdict on each and a link to the full review."
        ),
        "ld_name": "Organic coconut waters I have bought and scored, ranked",
        "predicate": lambda r: r.organic,
        "intro": organic_intro,
    },
    {
        "slug": "coconut-water-no-added-sugar",
        "h1": "Coconut Water With No Added Sugar",
        "title": "Coconut Water With No Added Sugar: Every Brand I've Tried, Ranked",
        "description": (
            "Every coconut water with no added sugar that I have bought and scored, ranked "
            "best to worst by overall score, with a one-line verdict and a link to each review."
        ),
        "ld_name": "Coconut waters with no added sugar that I have bought and scored, ranked",
        "predicate": lambda r: not r.added_sugar,
        "intro": no_sugar_intro,
    },
    {
        "slug": "unpasteurized-coconut-water",
        "h1": "Unpasteurized Coconut Water",
        "description": (
            "Every unpasteurized coconut water I have bought and scored, ranked by overall "
            "score, and how they placed against the pasteurized ones."
        ),
        "ld_name": "Unpasteurized coconut waters I have bought and scored, ranked",
        "predicate": lambda r: r.pasteurized is False,
        "intro": unpasteurized_intro,
    },
    _origin_page("Thailand", "Thai"),
    _origin_page("Vietnam", "Vietnamese"),
]


def page_subset(spec, reviews):
    return by_score([r for r in reviews if spec["predicate"](r)])


def narrower_links():
    """The link line on the full ranking and the listing, generated so no page is missed."""
    return " ".join(f'<a href="{p["slug"]}.html">{p["h1"]}</a>.' for p in PAGES)
