"""Scores the self-test (web/selftest.html): old rules against the decision tree.

python selftest.py      picks up selftest_*.csv from Downloads and study/selftest/

Fixed before any self-test data existed, and the same for both:
  * The first 3 seconds of each turn are dropped, to allow for reacting.
  * A turn is "flagged" when at least half of its remaining rows are.
  * The tree may also say "can't tell". A turn where that is at least half the
    rows is counted as unanswered, and reported, not hidden.
One person acting on purpose: this shows the software sees these actions in
these conditions. It says nothing about other people or real lapses.
"""
import csv
import json
import shutil
import subprocess
import sys
from pathlib import Path

from distraction_model import DISTRACTED, HeuristicTree

ROOT = Path(__file__).resolve().parent
FOLDER = ROOT / "study" / "selftest"
FEATURES = ("calibrated", "face_visible", "head_pitch", "head_yaw",
            "iris_delta", "eye_openness", "phone_present")
SKIP_SECONDS = 3.0
OLD, NEW = "old rules", "decision tree"


def collect(downloads, folder):
    """Copy new downloads into study/selftest/. The originals are left alone."""
    folder.mkdir(parents=True, exist_ok=True)
    for path in Path(downloads).glob("selftest_*.csv"):
        if not (folder / path.name).exists() and not (folder / "practice" / path.name).exists():
            shutil.copy2(path, folder / path.name)


def load(folder):
    """[(run, condition, cue, expected, rows)], one entry per turn."""
    turns, seen = [], set()
    for path in sorted(Path(folder).glob("selftest_*.csv")):
        text = path.read_text(encoding="utf-8")
        if text in seen:              # the same run downloaded twice
            continue
        seen.add(text)
        grouped = {}
        for row in csv.DictReader(text.splitlines()):
            grouped.setdefault(int(row["trial"]), []).append(row)
        for rows in grouped.values():
            first = rows[0]
            turns.append((path.stem, first["condition"], first["cue"], first["expected"], rows))
    return turns


def tree_outcomes(turns):
    done = subprocess.run(["node", str(ROOT / "tree_replay.mjs")], input=json.dumps(turns),
                          capture_output=True, text=True, encoding="utf-8", cwd=ROOT)
    if done.returncode:
        sys.exit(f"Could not run the decision tree:\n{done.stderr}")
    return json.loads(done.stdout)


def score(turns):
    """[{run, condition, cue, expected, old rules: bool, decision tree: bool|None}]"""
    rules = HeuristicTree(signals={"phone", "camera"})
    results = []
    for (run, condition, cue, expected, rows), outcomes in zip(turns, tree_outcomes([t[4] for t in turns])):
        kept = [i for i, r in enumerate(rows) if float(r["elapsed"]) >= SKIP_SECONDS]
        if not kept:
            continue
        old = sum(rules.predict({n: float(rows[i][n]) for n in FEATURES})[0] == DISTRACTED for i in kept)
        flagged = sum(outcomes[i] == "distracted" for i in kept)
        unsure = sum(outcomes[i] == "unsure" for i in kept)
        results.append({"run": run, "condition": condition, "cue": cue, "expected": expected,
                        OLD: old * 2 >= len(kept),
                        NEW: None if unsure * 2 >= len(kept) else flagged * 2 >= len(kept)})
    return results


def balanced(results, which):
    """Mean of the share right on focused turns and on distracted turns; None if either is empty."""
    shares = []
    for expected, flag in (("focused", False), ("distracted", True)):
        mine = [r[which] for r in results if r["expected"] == expected and r[which] is not None]
        if not mine:
            return None
        shares.append(sum(v == flag for v in mine) / len(mine))
    return sum(shares) / 2


def right(results, which):
    answered = [r for r in results if r[which] is not None]
    return sum(r[which] == (r["expected"] == "distracted") for r in answered), len(answered)


def table(results, key):
    print(f"\n{key:<10}{'turns':>6}{OLD + ' right':>18}{NEW + ' right':>22}{'cannot tell':>13}")
    for name in sorted({r[key] for r in results}):
        mine = [r for r in results if r[key] == name]
        (a, na), (b, nb) = right(mine, OLD), right(mine, NEW)
        print(f"{name:<10}{len(mine):>6}{f'{a}/{na}':>18}{f'{b}/{nb}':>22}{len(mine) - nb:>13}")


def chart(results, path):
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return False
    names = sorted({r["condition"] for r in results})
    figure, axes = plt.subplots(figsize=(8, 4.2), dpi=200)
    for offset, which, colour in ((-0.2, OLD, "#2a78d6"), (0.2, NEW, "#eb6834")):
        values = [balanced([r for r in results if r["condition"] == n], which) for n in names]
        bars = axes.bar([i + offset for i in range(len(names))], [v or 0 for v in values],
                        width=0.38, color=colour, label=which)
        axes.bar_label(bars, ["n/a" if v is None else f"{v:.0%}" for v in values], fontsize=8)
    axes.axhline(0.5, color="#666", linestyle="--", linewidth=1, label="guessing (50%)")
    axes.set_xticks(range(len(names)), names)
    axes.set_ylim(0, 1.1)
    axes.set_ylabel("balanced accuracy")
    axes.set_title("Self-test: one person acting on cue")
    axes.spines[["top", "right"]].set_visible(False)
    axes.legend(frameon=False, ncols=3, fontsize=8, loc="upper center", bbox_to_anchor=(0.5, -0.09))
    figure.tight_layout()
    figure.savefig(path)
    return True


def main(folder=FOLDER, downloads=None):
    folder = Path(folder)
    collect(downloads or Path.home() / "Downloads", folder)
    results = score(load(folder))
    if not results:
        sys.exit("No selftest_*.csv files yet. Do a run at /selftest first.")
    runs = len({r["run"] for r in results})
    print(f"{runs} run(s), {len(results)} turns, one person acting on cue")
    table(results, "condition")
    table(results, "cue")
    print()
    for which in (OLD, NEW):
        value = balanced(results, which)
        answered = right(results, which)[1]
        shown = "n/a" if value is None else f"{value:.0%}"
        print(f"{which:<15}balanced accuracy {shown} on {answered} of {len(results)} turns (guessing: 50%)")
    if chart(results, folder / "selftest.png"):
        print(f"\nGraph: {folder / 'selftest.png'}")


if __name__ == "__main__":
    main()
