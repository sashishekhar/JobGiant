"""Runs python-jobspy searches and prints the results as one JSON array.

Input (stdin): {"sites": [...], "location": "India", "hours_old": 48,
                "results_per_search": 25, "linkedin_fetch_description": true,
                "linkedin_pause_seconds": 20,
                "searches": [{"term": "...", "remote": false, "job_type": "internship",
                              "sites": ["indeed", "naukri"]}]}   # per-search sites are optional
Output (stdout): JSON array of job dicts. Per-site failures go to stderr and
don't stop the other sites.

LinkedIn's guest endpoints rate-limit quickly (HTTP 429), so LinkedIn searches
are spaced out, and after the first 429 LinkedIn is skipped for the rest of the run.
"""

import json
import logging
import math
import sys
import time
import warnings

warnings.filterwarnings("ignore")

from jobspy import scrape_jobs  # noqa: E402

FIELDS = [
    "id", "site", "job_url", "job_url_direct", "title", "company", "location", "date_posted",
    "job_type", "interval", "min_amount", "max_amount", "currency", "is_remote", "job_level",
    "emails", "description", "skills", "experience_range", "company_url",
]


def clean(value):
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


class RateLimitWatch(logging.Handler):
    """JobSpy logs (rather than raises) LinkedIn 429s; watch its log to notice them."""

    def __init__(self) -> None:
        super().__init__()
        self.linkedin_limited = False

    def emit(self, record: logging.LogRecord) -> None:
        msg = record.getMessage()
        if "LinkedIn" in record.name + msg and "429" in msg:
            self.linkedin_limited = True


def main() -> None:
    cfg = json.load(sys.stdin)
    watch = RateLimitWatch()

    def attach_watch() -> None:
        # JobSpy creates its per-site loggers lazily, so re-check before every search.
        for name in list(logging.root.manager.loggerDict):
            log = logging.getLogger(name)
            if name.startswith("JobSpy") and watch not in log.handlers:
                log.addHandler(watch)

    seen: dict[str, dict] = {}
    linkedin_calls = 0
    for search in cfg["searches"]:
        for site in search.get("sites") or cfg["sites"]:
            if site == "linkedin":
                if watch.linkedin_limited:
                    continue
                if linkedin_calls:
                    time.sleep(cfg.get("linkedin_pause_seconds", 20))
                linkedin_calls += 1
            kwargs = dict(
                site_name=[site],
                search_term=search["term"],
                location=cfg.get("location", "India"),
                results_wanted=cfg.get("results_per_search", 25),
                hours_old=cfg.get("hours_old", 48),
                country_indeed="India",
                linkedin_fetch_description=cfg.get("linkedin_fetch_description", False),
                verbose=0,
            )
            if search.get("remote"):
                kwargs["is_remote"] = True
            if search.get("job_type"):
                kwargs["job_type"] = search["job_type"]
            try:
                attach_watch()
                df = scrape_jobs(**kwargs)
            except Exception as err:  # one site failing must not stop the rest
                print(f"{site} / {search['term']}: {type(err).__name__}: {err}", file=sys.stderr)
                continue
            for row in df.to_dict(orient="records"):
                job = {f: clean(row.get(f)) for f in FIELDS}
                if job["id"] and job["title"]:
                    seen[job["id"]] = job
    if watch.linkedin_limited:
        print("linkedin: rate-limited (HTTP 429); skipped remaining LinkedIn searches", file=sys.stderr)
    json.dump(list(seen.values()), sys.stdout)


if __name__ == "__main__":
    main()
