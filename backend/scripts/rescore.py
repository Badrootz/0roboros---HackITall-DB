"""Re-score recorded games with the CURRENT scorers — for tuning thresholds on real people.

Recordings come from the demo page (/): after a game, "Save recording ⬇" downloads one JSON
(format oroboros-recording/1: kind, seed, events, the verdict at the time, a tag like "p01").

    cd backend
    .venv/bin/python -m scripts.rescore ../recordings            # Windows: .venv\\Scripts\\python
    .venv/bin/python -m scripts.rescore ../recordings --csv out.csv

Change a threshold in app/scoring/, run again, see which humans/bots flip.
"""

import argparse
import csv
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

from app.models import Challenge, TelemetryEvent
from app.scoring import score
from app.scoring.tilt_ball import gust_count_for_recording

SHOW = ["reaction_ms", "reaction_cv", "retarget_ms", "smoothness", "corrections", "exploration"]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("folder", type=Path)
    ap.add_argument("--csv", type=Path, help="also write all signals to this CSV file")
    args = ap.parse_args()

    files = sorted(args.folder.glob("*.json"))
    if not files:
        sys.exit(f"no .json recordings in {args.folder}")

    rows = []
    for f in files:
        rec = json.loads(f.read_text(encoding="utf-8"))
        if rec.get("format") != "oroboros-recording/1":
            print(f"skip {f.name}: not a recording")
            continue
        ch = Challenge(
            id="rescore", kind=rec["kind"], seed=rec["seed"], expires_at=datetime.now(UTC)
        )
        events = [TelemetryEvent(**e) for e in rec["events"]]
        opts = {"gust_count": gust_count_for_recording(rec["seed"], events)} if rec["kind"] == "tilt-ball" else {}
        v = score(ch, events, **opts)
        rows.append(
            {
                "file": f.name,
                "tag": rec["tag"],
                "kind": rec["kind"],
                "player": rec["player"],
                "then": rec["verdict"],
                "now": v.verdict,
                "score": round(v.human_score, 2),
                **{k: round(val, 3) for k, val in v.signals.items()},
            }
        )

    head = ["tag", "kind", "player", "then", "now", "score", *SHOW]
    print(" ".join(f"{h:>11}" for h in head))
    for r in rows:
        flag = "  <- changed" if r["then"] != r["now"] else ""
        print(" ".join(f"{str(r.get(h, '')):>11}" for h in head) + flag)

    # quick summary: what the people (camera) vs the bots get
    for who in sorted({r["player"] for r in rows}):
        mine = [r for r in rows if r["player"] == who]
        counts = {k: sum(r["now"] == k for r in mine) for k in ("human", "unsure", "bot")}
        print(f"{who:>8}: {len(mine)} games -> {counts}")

    if args.csv:
        keys = sorted({k for r in rows for k in r}, key=lambda k: (k not in head, k))
        with args.csv.open("w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=keys)
            w.writeheader()
            w.writerows(rows)
        print(f"wrote {args.csv}")


if __name__ == "__main__":
    main()
