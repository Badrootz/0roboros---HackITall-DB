"""Calibration report: real people vs bots, before/after tuning — the numbers and charts in docs/CALIBRATION.md.

    cd backend && .venv/bin/pip install matplotlib        # once (offline tool, not a server dependency)
    cd backend && .venv/bin/python -m scripts.report_charts

Prints every number the report uses and writes docs/img/calibration/*.png.
- Real rounds: data/recordings/p3-phone (phone app, tuned on; split in data/splits.json) and
  data/recordings/p1 (laptop browser, reference only).
- "Before" = the verdict the server gave when the round was played (stored in the recording, from the
  scorers before tuning); "after" = re-scored now with the current scorers.
- Bots: the simulated attackers from backend/tests (30 seeds each) + real recordings replayed on 20
  other seeds (what an attacker with one recording of a real person can do).
"""

import json
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

from app.models import Challenge, TelemetryEvent  # noqa: E402
from app.scoring import score  # noqa: E402
from tests import sim_sword, sim_tilt_ball, sim_zone, test_light, test_rune  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
OUT = ROOT / "docs" / "img" / "calibration"
GAMES = ["tilt-ball", "sword", "rune", "light", "zone"]
NAMES = {
    "tilt-ball": "Ring in the wind",
    "sword": "Sword",
    "rune": "Rune",
    "light": "Light check",
    "zone": "Find the zone",
}
VERDICTS = ["human", "unsure", "bot"]
COLORS = {"human": "#2e9d5b", "unsure": "#e0a325", "bot": "#d1453b"}
SEEDS = range(30)
REPLAY_SEEDS = 20
KEY_SIGNALS = {
    "tilt-ball": ["reaction_ms", "reaction_cv", "smoothness"],
    "sword": ["reaction_ms", "retarget_ms", "smoothness"],
    "rune": ["curve_slowdown", "speed_cv", "smoothness"],
    "light": ["reflection_z", "signs_done"],
    "zone": ["follow", "lag_ms", "lag_cv", "smoothness"],
}


def verdict(s: float) -> str:
    return "human" if s >= 0.7 else "bot" if s <= 0.3 else "unsure"


def run(kind: str, seed: int, events) -> tuple[float, dict]:
    ch = Challenge(id="report", kind=kind, seed=seed % 2**32, expires_at=datetime.now(UTC))
    ev = [e if isinstance(e, TelemetryEvent) else TelemetryEvent(**e) for e in events]
    v = score(ch, ev)
    return v.human_score, v.signals


def real_rounds() -> list[dict]:
    splits = json.loads((DATA / "splits.json").read_text(encoding="utf-8"))
    part_of = {
        p: part for part in ("calibration", "holdout") for ps in splits[part].values() for p in ps
    }
    rows = []
    for who, folder in (("phone", "p3-phone"), ("laptop", "p1")):
        for f in sorted((DATA / "recordings" / folder).glob("*.json")):
            rec = json.loads(f.read_text(encoding="utf-8"))
            after, sig = run(rec["kind"], rec["seed"], rec["events"])
            rows.append(
                {
                    "game": rec["kind"],
                    "who": who,
                    "file": f.name,
                    "events": rec["events"],
                    "seed": rec["seed"],
                    "split": part_of.get(f"recordings/{folder}/{f.name}", "reference"),
                    "before": rec["human_score"],
                    "before_v": rec["verdict"],
                    "after": after,
                    "sig": sig,
                }
            )
    return rows


def bot_rounds(real: list[dict]) -> list[dict]:
    """(game, attacker name, score, signals) for every simulated / replayed attack."""
    rows = []

    def add(game, name, result):
        rows.append({"game": game, "bot": name, "after": result[0], "sig": result[1]})

    for s in SEEDS:
        add(
            "tilt-ball",
            "Perfect bot",
            run("tilt-ball", s, sim_tilt_ball.simulate(s, "bot", rng_seed=s)),
        )
        add(
            "tilt-ball",
            "Delay + jitter bot",
            run("tilt-ball", s, sim_tilt_ball.simulate(s, "sneaky", rng_seed=s)),
        )
        add("sword", "Perfect bot", run("sword", s, sim_sword.simulate(s, "bot", rng_seed=s)))
        add(
            "sword",
            "Delay + jitter bot",
            run("sword", s, sim_sword.simulate(s, "sneaky", rng_seed=s)),
        )
        for fps in (30, 13):
            add(
                "rune",
                "Constant speed",
                run("rune", s, test_rune.simulate(s, "linear", fps, rng_seed=s)),
            )
            add(
                "rune",
                "Knows the curve law",
                run("rune", s, test_rune.simulate(s, "law", fps, rng_seed=s)),
            )
        add("light", "Photo", run("light", s, test_light.simulate(s, "photo", 15, rng_seed=s)))
        add(
            "light",
            "Replayed session",
            run("light", s, test_light.simulate(s, "replay", 15, rng_seed=s)),
        )
        add(
            "light",
            "Signs, no reflection",
            run("light", s, test_light.simulate(s, "signbot", 15, rng_seed=s)),
        )
        add("zone", "Reads the path", run("zone", s, sim_zone.simulate(s, "bot", rng_seed=s)))
        add("zone", "Fixed delay", run("zone", s, sim_zone.simulate(s, "fixed", rng_seed=s)))
        add(
            "zone", "Delay + jitter bot", run("zone", s, sim_zone.simulate(s, "sneaky", rng_seed=s))
        )
    # one real recording, re-sent for another challenge (tilt-ball / sword: rejected by the seed check)
    for r in real:
        for k in range(1, REPLAY_SEEDS + 1):
            add(r["game"], "Real round replayed", run(r["game"], r["seed"] + k * 7919, r["events"]))
    return rows


def counts(scores) -> dict[str, int]:
    c = Counter(verdict(s) for s in scores)
    return {v: c.get(v, 0) for v in VERDICTS}


def fmt(c: dict[str, int]) -> str:
    return " / ".join(str(c[v]) for v in VERDICTS)


def rng(vals) -> str:
    vals = [v for v in vals if v is not None]
    return f"{min(vals):.3g} … {max(vals):.3g}" if vals else "-"


def report(real, bots) -> None:
    print("Real rounds (human / unsure / bot), before -> after")
    for g in GAMES:
        for who, split in (("phone", "calibration"), ("phone", "holdout"), ("laptop", "reference")):
            rs = [r for r in real if r["game"] == g and r["who"] == who and r["split"] == split]
            b = counts(r["before"] for r in rs)
            assert b == counts(
                0.75 if r["before_v"] == "human" else 0.0 if r["before_v"] == "bot" else 0.5
                for r in rs
            )
            print(
                f"  {g:9} {who:6} {split:11} n={len(rs):2}  {fmt(b)} -> {fmt(counts(r['after'] for r in rs))}"
                f"  (lowest after {min(r['after'] for r in rs):.2f})"
            )
    print("\nBots (after; human / unsure / bot, highest score)")
    for g in GAMES:
        for name in dict.fromkeys(b["bot"] for b in bots if b["game"] == g):
            sc = [b["after"] for b in bots if b["game"] == g and b["bot"] == name]
            print(f"  {g:9} {name:22} n={len(sc):3}  {fmt(counts(sc))}  highest {max(sc):.2f}")
    print("\nKey signals: ranges")
    for g in GAMES:
        for k in KEY_SIGNALS[g]:
            groups = {
                f"people {w}": [r["sig"].get(k) for r in real if r["game"] == g and r["who"] == w]
                for w in ("phone", "laptop")
            }
            for name in dict.fromkeys(b["bot"] for b in bots if b["game"] == g):
                groups[name] = [
                    b["sig"].get(k) for b in bots if b["game"] == g and b["bot"] == name
                ]
            print(f"  {g:9} {k:15} " + " | ".join(f"{n}: {rng(v)}" for n, v in groups.items()))


def style(ax) -> None:
    ax.spines[["top", "right"]].set_visible(False)
    ax.tick_params(labelsize=12)


def game_chart(g, real, bots) -> None:
    groups = [
        ("People\nphone", [r for r in real if r["game"] == g and r["who"] == "phone"]),
        ("People\nlaptop", [r for r in real if r["game"] == g and r["who"] == "laptop"]),
    ]
    names = list(dict.fromkeys(b["bot"] for b in bots if b["game"] == g))
    groups += [
        (
            n.replace(" + ", " +\n").replace(" replayed", "\nreplayed"),
            [b for b in bots if b["game"] == g and b["bot"] == n],
        )
        for n in names
    ]
    fig, ax = plt.subplots(figsize=(11, 5.2), dpi=150)
    ax.axhspan(0.7, 1.05, color=COLORS["human"], alpha=0.08)
    ax.axhspan(-0.05, 0.3, color=COLORS["bot"], alpha=0.08)
    for y in (0.3, 0.7):
        ax.axhline(y, color="#555", lw=1, ls="--")
    ax.text(len(groups) - 0.45, 0.72, "human ≥ 0.7", ha="right", fontsize=11, color=COLORS["human"])
    ax.text(len(groups) - 0.45, 0.25, "bot ≤ 0.3", ha="right", fontsize=11, color=COLORS["bot"])
    j = np.random.default_rng(0)
    for i, (_, rows) in enumerate(groups):
        if not rows:
            continue
        if "before" in rows[0]:  # people: before (hollow) and after (filled)
            for dx, key, face in ((-0.17, "before", "none"), (0.17, "after", None)):
                ys = np.array([r[key] for r in rows])
                cs = [COLORS[verdict(y)] for y in ys]
                ax.scatter(
                    i + dx + j.uniform(-0.09, 0.09, len(ys)),
                    ys,
                    s=46,
                    zorder=3,
                    facecolors="none" if face else cs,
                    edgecolors=cs,
                    linewidths=1.5,
                )
        else:
            ys = np.array([r["after"] for r in rows])
            ax.scatter(
                i + j.uniform(-0.25, 0.25, len(ys)),
                ys,
                s=14,
                alpha=0.55,
                zorder=3,
                color=[COLORS[verdict(y)] for y in ys],
            )
    ax.set_xticks(range(len(groups)), [n for n, _ in groups], fontsize=11)
    ax.set_xlim(-0.6, len(groups) - 0.4)
    ax.set_ylim(-0.05, 1.05)
    ax.set_ylabel("human score", fontsize=13)
    ax.set_title(f"{NAMES[g]}: real people vs bots", fontsize=15, loc="left")
    ax.scatter([], [], s=46, facecolors="none", edgecolors="#555", label="people, before tuning")
    ax.scatter([], [], s=46, color="#555", label="after tuning (bots: current)")
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=2, frameon=False, fontsize=11)
    style(ax)
    fig.tight_layout()
    fig.savefig(OUT / f"{g}.png")
    plt.close(fig)


def before_after_chart(real) -> None:
    phone = [r for r in real if r["who"] == "phone"]
    labels = [NAMES[g] for g in GAMES] + ["All games"]
    sets = [[r for r in phone if r["game"] == g] for g in GAMES] + [phone]
    fig, ax = plt.subplots(figsize=(11, 5.2), dpi=150)
    x = np.arange(len(labels))
    w = 0.36
    for dx, key, tag in ((-w / 2 - 0.02, "before", "before"), (w / 2 + 0.02, "after", "after")):
        bottom = np.zeros(len(labels))
        for v in VERDICTS:
            share = np.array([100 * sum(verdict(r[key]) == v for r in rs) / len(rs) for rs in sets])
            ax.bar(
                x + dx,
                share,
                w,
                bottom=bottom,
                color=COLORS[v],
                alpha=0.45 if tag == "before" else 1,
                label=v if tag == "after" else None,
                edgecolor="white",
            )
            bottom += share
        for xi in x:
            ax.text(xi + dx, 102, tag, ha="center", fontsize=10, color="#555")
    ax.set_xticks(
        x, [f"{lab}\n(n={len(rs)})" for lab, rs in zip(labels, sets, strict=True)], fontsize=11
    )
    ax.set_ylabel("% of real rounds", fontsize=13)
    ax.set_ylim(0, 110)
    ax.set_title(
        "Real people on the phone app: verdict before → after tuning", fontsize=15, loc="left"
    )
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=3, frameon=False, fontsize=12)
    style(ax)
    fig.tight_layout()
    fig.savefig(OUT / "before_after.png")
    plt.close(fig)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    real = real_rounds()
    bots = bot_rounds([r for r in real if r["game"] in ("zone", "rune")])
    report(real, bots)
    for g in GAMES:
        game_chart(g, real, bots)
    before_after_chart(real)
    print(
        f"\nwrote {', '.join(sorted(p.name for p in OUT.glob('*.png')))} to {OUT.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
