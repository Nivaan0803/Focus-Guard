"""The poster's main test: who matches the probe answers best?

Compares three guessers on people the classifier was never trained on:
the built-in decision rules, a trained decision tree, and always saying
"on task". One probe answer counts as one example, however many rows of
face measurements sit behind it.

Usage:
    python main_test.py --fetch    # download each participant, then test
    python main_test.py            # test the files already in study/by_person/
    python main_test.py --demo     # check the code on MADE-UP data

Choices fixed before seeing any real results:
  * A probe window counts as "distracted" when at least half its rows do.
  * Only camera and phone measurements are used. In own-work sessions the
    participant is in other apps, so tab, keyboard and mouse signals are not
    measuring their work.
  * Each person is scored by a tree trained only on the other people.
  * Pilot and practice codes are left out.
"""
from __future__ import annotations

import argparse
import csv
import json
import random
import sys
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np
from sklearn.tree import DecisionTreeClassifier

from distraction_model import DISTRACTED, FOCUSED, HeuristicTree

HERE = Path(__file__).resolve().parent
DATA_DIR = HERE / "study" / "by_person"
OUT_DIR = HERE / "study" / "main_test"

# P10 is left out because there is no consent record. Its file is kept.
PILOT_CODES = ("T1", "T3", "T9", "P01", "P08", "P10")
FEATURES = ("calibrated", "face_visible", "head_pitch", "head_yaw",
            "iris_delta", "eye_openness", "phone_present")
# How far from neutral matters, not which side.
ABSOLUTE = {"head_pitch", "head_yaw", "iris_delta"}
# A probe labels at most a few minutes of rows, sampled about once a second or
# faster, so a longer silence means the next probe's window has started.
WINDOW_GAP = 10.0

RULES, TREE, ALWAYS = "Decision rules", "Trained classifier", 'Always "on task"'
NAMES = (RULES, TREE, ALWAYS)


def split_windows(rows):
    """Cut one person's rows (ordered by session, then time) into probe windows."""
    windows, last = [], None
    for row in rows:
        elapsed, label = float(row["elapsed"]), row["label"].strip()
        if label not in (FOCUSED, DISTRACTED):
            continue
        if (last is None or elapsed < last[0] or elapsed - last[0] > WINDOW_GAP
                or label != last[1]):
            windows.append((label, []))
        windows[-1][1].append({name: float(row.get(name) or 0.0) for name in FEATURES})
        last = (elapsed, label)
    return windows


def load(folder, exclude):
    people = {}
    for path in sorted(Path(folder).glob("*.csv")):
        code = path.stem.upper()
        if code in exclude:
            continue
        with open(path, newline="", encoding="utf-8") as handle:
            windows = split_windows(csv.DictReader(handle))
        if windows:
            people[code] = windows
    return people


def matrix_of(window):
    return [[abs(row[n]) if n in ABSOLUTE else row[n] for n in FEATURES] for row in window]


def majority(row_says_distracted):
    share = sum(row_says_distracted) / len(row_says_distracted)
    return DISTRACTED if share >= 0.5 else FOCUSED


def train(people):
    X, y, weight = [], [], []
    # Balance the two answers by probe, not by row: windows differ in length.
    probes = Counter(label for windows in people.values() for label, _ in windows)
    for windows in people.values():
        for label, window in windows:
            X += matrix_of(window)
            y += [label] * len(window)
            weight += [1.0 / (len(window) * probes[label])] * len(window)
    if len(set(y)) < 2:
        return None
    tree = DecisionTreeClassifier(max_depth=3, min_weight_fraction_leaf=0.05,
                                  random_state=0)
    return tree.fit(X, y, sample_weight=weight)


def run(people):
    """One record per held-out probe: who, the true answer and all three guesses."""
    rules = HeuristicTree(signals={"phone", "camera"})
    records, skipped = [], []
    for person, windows in people.items():
        tree = train({p: w for p, w in people.items() if p != person})
        if tree is None:
            skipped.append(person)  # nothing to learn from: skip for all three
            continue
        for label, window in windows:
            records.append({
                "person": person,
                "true": label,
                RULES: majority([rules.predict(row)[0] == DISTRACTED for row in window]),
                TREE: majority(list(tree.predict(matrix_of(window)) == DISTRACTED)),
                ALWAYS: FOCUSED,
            })
    return records, skipped


def confusion(records, name):
    return Counter((r["true"], r[name]) for r in records)


def balanced_accuracy(records, name):
    cm = confusion(records, name)
    recalls = []
    for label in (FOCUSED, DISTRACTED):
        total = cm[(label, FOCUSED)] + cm[(label, DISTRACTED)]
        if total == 0:
            return None  # undefined without both kinds of answer
        recalls.append(cm[(label, label)] / total)
    return sum(recalls) / 2


def report(records, skipped, out, made_up):
    if made_up:
        print("*** MADE-UP DATA - this checks the code and says nothing about people ***\n")
    n_people = len({r["person"] for r in records})
    answers = Counter(r["true"] for r in records)
    print(f"{n_people} people, {len(records)} probe answers "
          f"({answers[FOCUSED]} on task, {answers[DISTRACTED]} distracted)")
    if skipped:
        print(f"Skipped (the others' data had only one kind of answer): {', '.join(skipped)}")
    if not answers[FOCUSED] or not answers[DISTRACTED]:
        sys.exit("Need both kinds of answer to run the test.")

    print(f"\n{'guesser':<20}{'balanced accuracy':>19}")
    scores = {name: balanced_accuracy(records, name) for name in NAMES}
    for name, score in scores.items():
        print(f"{name:<20}{score:>19.2f}")

    print("\nTrained classifier, what it got right and wrong:")
    cm = confusion(records, TREE)
    print(f"{'':<18}{'said on task':>14}{'said distracted':>18}")
    for label, title in ((FOCUSED, "was on task"), (DISTRACTED, "was distracted")):
        print(f"{title:<18}{cm[(label, FOCUSED)]:>14}{cm[(label, DISTRACTED)]:>18}")

    print("\nEach person, scored by a tree trained on everyone else:")
    per_person = []
    for person in sorted({r["person"] for r in records}):
        mine = [r for r in records if r["person"] == person]
        right = sum(r["true"] == r[TREE] for r in mine)
        per_person.append((person, right / len(mine), len(mine)))
        print(f"  {person:<10}{right}/{len(mine)} correct")

    if len(answers) == 2 and min(answers.values()) < 10:
        print("\nWarning: fewer than 10 answers of one kind. These scores can swing a lot.")
    charts(out, scores, cm, per_person, n_people, len(records), made_up)
    print(f"\nGraphs saved in {out}")


def charts(out, scores, cm, per_person, n_people, n_probes, made_up):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    out.mkdir(parents=True, exist_ok=True)
    size = f"n = {n_people} people, {n_probes} probe answers"

    def save(fig, ax, filename):
        ax.set_xlabel((ax.get_xlabel() + "\n" if ax.get_xlabel() else "") + size)
        if made_up:
            fig.text(0.5, 0.5, "MADE-UP DATA", fontsize=40, color="red", alpha=0.3,
                     ha="center", va="center", rotation=25)
        fig.tight_layout()
        fig.savefig(out / filename, dpi=300)
        plt.close(fig)

    fig, ax = plt.subplots(figsize=(6, 3.6))
    ax.bar(list(scores), list(scores.values()), color=["#2f6f9f", "#3f7d4e", "#9aa3ab"])
    for i, value in enumerate(scores.values()):
        ax.text(i, value + 0.02, f"{value:.2f}", ha="center")
    ax.set_ylim(0, 1.05)
    ax.set_ylabel("Balanced accuracy")
    ax.spines[["top", "right"]].set_visible(False)
    save(fig, ax, "comparison.png")

    labels = (FOCUSED, DISTRACTED)
    grid = np.array([[cm[(t, p)] for p in labels] for t in labels])
    fig, ax = plt.subplots(figsize=(4.5, 4))
    ax.imshow(grid, cmap="Blues", vmin=0)
    ax.set_xticks([0, 1], ["on task", "distracted"])
    ax.set_yticks([0, 1], ["on task", "distracted"])
    ax.set_xlabel("Classifier said")
    ax.set_ylabel("Person said")
    for i in range(2):
        for j in range(2):
            ax.text(j, i, grid[i, j], ha="center", va="center", fontsize=16,
                    color="white" if grid[i, j] > grid.max() / 2 else "black")
    save(fig, ax, "confusion.png")

    fig, ax = plt.subplots(figsize=(max(6, len(per_person)), 3.6))
    ax.bar([p[0] for p in per_person], [p[1] for p in per_person], color="#3f7d4e")
    for i, (_, value, n) in enumerate(per_person):
        ax.text(i, value + 0.02, f"{value:.2f}\n({n})", ha="center", fontsize=9)
    ax.set_ylim(0, 1.2)
    ax.set_ylabel("Share of answers matched")
    ax.spines[["top", "right"]].set_visible(False)
    save(fig, ax, "per_person.png")


def make_up(folder, people=7, probes=12, signal=True, seed=1):
    """Write fake participants. With signal=True, distracted rows turn the head more."""
    rng = random.Random(seed)
    folder.mkdir(parents=True, exist_ok=True)
    for p in range(1, people + 1):
        with open(folder / f"FAKE{p}.csv", "w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=("elapsed", *FEATURES, "label"))
            writer.writeheader()
            for probe in range(probes):
                label = DISTRACTED if probe % 3 == 0 else FOCUSED
                turn = 30.0 if signal and label == DISTRACTED else 8.0
                for tick in range(60):
                    writer.writerow({
                        "elapsed": 200 * probe + tick, "calibrated": 1, "face_visible": 1,
                        "head_pitch": rng.gauss(0, 6), "head_yaw": rng.gauss(turn, 8),
                        "iris_delta": rng.gauss(0, 0.05), "eye_openness": rng.gauss(1, 0.1),
                        "phone_present": 0, "label": label})


def fetch():
    """Download training rows one participant at a time into study/by_person/."""
    import fetch_study_data as f
    token = f.read_token(f.ENV_FILE)
    listing = f.fetch(f.DEFAULT_BASE, "participants", token, None)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    for old in DATA_DIR.glob("*.csv"):
        old.unlink()  # so a withdrawn participant does not linger here
    for row in json.loads(listing)["participants"]:
        code = row["participant"].strip().upper()
        if code.isalnum():
            text = f.fetch(f.DEFAULT_BASE, "training", token, code)
            (DATA_DIR / f"{code}.csv").write_text(text, encoding="utf-8", newline="")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fetch", action="store_true", help="download the latest data first")
    ap.add_argument("--demo", action="store_true", help="run on made-up data")
    args = ap.parse_args(argv)

    if args.demo:
        # A temporary folder, so fake rows can never mix with real ones.
        root = Path(tempfile.mkdtemp(prefix="focusguard_demo_"))
        make_up(root / "data")
        report(*run(load(root / "data", ())), root / "graphs", made_up=True)
        return
    if args.fetch:
        fetch()
    people = load(DATA_DIR, PILOT_CODES)
    if len(people) < 2:
        sys.exit(f"Need probe answers from at least 2 non-pilot participants; "
                 f"found {len(people)}. Nothing to test yet.")
    report(*run(people), OUT_DIR, made_up=False)


if __name__ == "__main__":
    main()
