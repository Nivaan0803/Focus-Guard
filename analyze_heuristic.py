"""Explain and test the built-in heuristic tree on labelled study data.

This is the companion script for ``docs/heuristic-tree.md``. It does four things:

1. Draws the heuristic tree in ``distraction_model.py`` as a flowchart
   (``docs/figures/heuristic_tree.png``). No data is needed for this step.
2. Runs every signal subset of the tree (all three groups, camera + phone,
   camera only, phone only) over a labelled CSV and reports the confusion
   matrix, precision, recall, specificity and balanced accuracy.
3. Shows which rule fired for each true label, and how far each row sat from
   the camera rule's box, using the box score
   ``b = max(|pitch|/18, |yaw|/22, |iris|/0.18)``: the camera rule fires
   exactly when ``b > 1``. Saves ``docs/figures/heuristic_pose_box.png``.
4. Checks the data for two problems that break any accuracy number:
   *clock features*, which separate the classes only because they grow with
   time, and *few independent windows*, where many rows come from one probe.

Usage:
    python analyze_heuristic.py                       # diagram only
    python analyze_heuristic.py study/training.csv    # diagram + analysis

Reads only the numeric feature CSVs the study already stores. Writes only the
two PNGs above.
"""
from __future__ import annotations

import argparse
import csv
import math
import sys
from collections import Counter
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

from distraction_model import DISTRACTED, FEATURE_NAMES, FOCUSED, HeuristicTree

HERE = Path(__file__).resolve().parent
DIAGRAM_PATH = HERE / "docs" / "figures" / "heuristic_tree.png"
POSE_BOX_PATH = HERE / "docs" / "figures" / "heuristic_pose_box.png"

# The thresholds hard-coded in HeuristicTree.predict.
PITCH_T, YAW_T, IRIS_T = 18.0, 22.0, 0.18
TAB_SWITCH_T = 15.0

# A gap this long between rows (seconds) starts a new labelled window.
WINDOW_GAP = 30.0

VARIANTS: Tuple[Tuple[str, ...], ...] = (
    ("phone", "tab", "camera"),
    ("phone", "camera"),
    ("camera",),
    ("phone",),
)


# --------------------------------------------------------------------------- data

def load(paths: Sequence[str]) -> List[Dict[str, float]]:
    rows: List[Dict[str, float]] = []
    for p in paths:
        with open(p, newline="", encoding="utf-8") as fh:
            for raw in csv.DictReader(fh):
                label = (raw.get("label") or "").strip()
                if label not in (FOCUSED, DISTRACTED):
                    continue  # provenance rows (task/probe/calibration) are not labels
                row = {k: float(raw.get(k) or 0.0) for k in FEATURE_NAMES}
                row["elapsed"] = float(raw.get("elapsed") or 0.0)
                row["label"] = label  # type: ignore[assignment]
                rows.append(row)
    return rows


def box_score(row: Dict[str, float]) -> float:
    """Weighted Chebyshev distance from the neutral pose; >1 means 'looking away'."""
    return max(abs(row["head_pitch"]) / PITCH_T,
               abs(row["head_yaw"]) / YAW_T,
               abs(row["iris_delta"]) / IRIS_T)


def windows(rows: List[Dict[str, float]]) -> List[List[Dict[str, float]]]:
    """Split rows into contiguous labelled windows (one per thought probe)."""
    out: List[List[Dict[str, float]]] = []
    for r in sorted(rows, key=lambda r: r["elapsed"]):
        if out and r["elapsed"] - out[-1][-1]["elapsed"] <= WINDOW_GAP and \
                r["label"] == out[-1][-1]["label"]:
            out[-1].append(r)
        else:
            out.append([r])
    return out


# --------------------------------------------------------------------------- metrics

def metrics(cm: Counter) -> Dict[str, float]:
    tp = cm[(DISTRACTED, DISTRACTED)]
    fn = cm[(DISTRACTED, FOCUSED)]
    fp = cm[(FOCUSED, DISTRACTED)]
    tn = cm[(FOCUSED, FOCUSED)]
    n = tp + fn + fp + tn
    div = lambda a, b: a / b if b else float("nan")
    recall = div(tp, tp + fn)
    spec = div(tn, tn + fp)
    return {
        "tp": tp, "fn": fn, "fp": fp, "tn": tn,
        "accuracy": div(tp + tn, n),
        "precision": div(tp, tp + fp),
        "recall": recall,
        "specificity": spec,
        "balanced_accuracy": (recall + spec) / 2,
    }


def gini(counts: Sequence[int]) -> float:
    n = sum(counts)
    return 1.0 - sum((c / n) ** 2 for c in counts) if n else 0.0


def best_stump(rows: List[Dict[str, float]], feature: str) -> Tuple[float, float]:
    """Best single threshold on one feature: (threshold, weighted child Gini)."""
    values = sorted({r[feature] for r in rows})
    best = (float("nan"), gini([sum(r["label"] == FOCUSED for r in rows),
                                sum(r["label"] == DISTRACTED for r in rows)]))
    for a, b in zip(values, values[1:]):
        t = (a + b) / 2
        left = [r for r in rows if r[feature] <= t]
        right = [r for r in rows if r[feature] > t]
        g = sum(len(side) / len(rows) * gini([sum(r["label"] == FOCUSED for r in side),
                                               sum(r["label"] == DISTRACTED for r in side)])
                for side in (left, right))
        if g < best[1]:
            best = (t, g)
    return best


def pearson(xs: Sequence[float], ys: Sequence[float]) -> float:
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    sx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    sy = math.sqrt(sum((y - my) ** 2 for y in ys))
    return sxy / (sx * sy) if sx and sy else float("nan")


# --------------------------------------------------------------------------- report

def report(rows: List[Dict[str, float]]) -> None:
    labels = Counter(r["label"] for r in rows)
    wins = windows(rows)
    print(f"\n{len(rows)} labelled rows: {labels[FOCUSED]} focused, {labels[DISTRACTED]} distracted")
    print(f"They come from {len(wins)} labelled window(s):")
    for w in wins:
        print(f"  {w[0]['label']:10s} elapsed {w[0]['elapsed']:7.1f}-{w[-1]['elapsed']:7.1f} s  ({len(w)} rows)")
    if len(wins) < 10:
        print("  !! Fewer than 10 independent windows. Rows inside a window are near-copies")
        print("     of each other, so treat every number below as describing these windows,")
        print("     not as an accuracy estimate for people in general.")

    print("\n--- Tree variants ------------------------------------------------------")
    print(f"{'signals':22s} {'TP':>4s} {'FN':>4s} {'FP':>4s} {'TN':>4s} {'acc':>6s} {'prec':>6s} "
          f"{'recall':>6s} {'spec':>6s} {'bal.acc':>7s}")
    for sig in VARIANTS:
        tree = HeuristicTree(sig)
        cm: Counter = Counter()
        for r in rows:
            pred, _, _ = tree.predict(r)
            cm[(r["label"], pred)] += 1
        m = metrics(cm)
        print(f"{' + '.join(sig):22s} {m['tp']:4d} {m['fn']:4d} {m['fp']:4d} {m['tn']:4d} "
              f"{m['accuracy']:6.3f} {m['precision']:6.3f} {m['recall']:6.3f} "
              f"{m['specificity']:6.3f} {m['balanced_accuracy']:7.3f}")

    print("\n--- Which rule fired (full tree, then camera + phone) -------------------")
    for sig in (VARIANTS[0], VARIANTS[1]):
        tree = HeuristicTree(sig)
        fired: Counter = Counter()
        for r in rows:
            fired[(r["label"], tree.predict(r)[2])] += 1
        print(f"[{' + '.join(sig)}]")
        for (lab, why), n in sorted(fired.items()):
            print(f"  true {lab:10s} -> {why:26s} {n:4d}")

    print("\n--- Camera box score b = max(|pitch|/18, |yaw|/22, |iris|/0.18) -------")
    for lab in (FOCUSED, DISTRACTED):
        sub = [r for r in rows if r["label"] == lab and r["face_visible"]]
        bs = sorted(box_score(r) for r in sub)
        if not bs:
            continue
        med = bs[len(bs) // 2]
        over = sum(b > 1 for b in bs)
        print(f"  {lab:10s} median b = {med:.2f}   b > 1 in {over}/{len(bs)} face-visible rows")

    print("\n--- Leakage check: best single split per feature -----------------------")
    print("  A feature that splits the classes perfectly AND rises with elapsed time")
    print("  is a clock, not a distraction signal. A trained tree would pick it first.")
    elapsed = [r["elapsed"] for r in rows]
    root = gini([labels[FOCUSED], labels[DISTRACTED]])
    print(f"  root Gini = {root:.3f}")
    for f in FEATURE_NAMES:
        vals = [r[f] for r in rows]
        if len(set(vals)) < 2:
            print(f"  {f:22s} constant ({vals[0]:g}) - carries no information here")
            continue
        t, g = best_stump(rows, f)
        r_time = pearson(vals, elapsed)
        flag = "  <-- CLOCK: perfect split that tracks time" if g < 1e-9 and abs(r_time) > 0.9 else ""
        print(f"  {f:22s} split <= {t:9.3f}  child Gini {g:.3f}  gain {root - g:.3f}  "
              f"r(elapsed) {r_time:+.2f}{flag}")


# --------------------------------------------------------------------------- figures

def draw_diagram(out: Path) -> bool:
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        from matplotlib.patches import FancyBboxPatch
    except Exception:
        print("matplotlib not installed - skipping the diagram.")
        return False

    fig, ax = plt.subplots(figsize=(11, 12))
    ax.set_xlim(0, 11)
    ax.set_ylim(0, 12.6)
    ax.axis("off")

    def box(x, y, text, kind):
        colors = {"q": ("#eef2f7", "#4a5a70"), "d": ("#fbe3e1", "#b4372c"),
                  "f": ("#e2f3e6", "#2f7d43"), "g": ("#fff6dd", "#9a7a14")}
        face, edge = colors[kind]
        w, h = (3.9, 0.9) if kind in ("q", "g") else (3.0, 0.8)
        ax.add_patch(FancyBboxPatch((x - w / 2, y - h / 2), w, h,
                                    boxstyle="round,pad=0.05,rounding_size=0.15",
                                    fc=face, ec=edge, lw=1.6))
        ax.text(x, y, text, ha="center", va="center", fontsize=10.5, color="#1d2430")

    def arrow(x1, y1, x2, y2, label=""):
        ax.annotate("", xy=(x2, y2), xytext=(x1, y1),
                    arrowprops=dict(arrowstyle="-|>", color="#55606e", lw=1.3))
        if label:
            ax.text((x1 + x2) / 2 + 0.12, (y1 + y2) / 2 + 0.08, label, fontsize=9.5,
                    color="#55606e", fontweight="bold")

    qx, dx = 3.2, 8.4
    steps = [
        (11.6, "1. phone_present = 1 ?", "phone in view\nconf 0.90", "phone"),
        (9.9, "2. task_tab_active = 0 ?", "non-task window active\nconf 0.80", "tab"),
        (8.2, "3. gaze calibrated ?", None, "camera"),
        (6.6, "3a. face_visible = 0 ?", "face not visible\nconf 0.70", "camera"),
        (5.0, "3b. |pitch|>18° or |yaw|>22°\nor |iris|>0.18 ?", "looking away\nconf 0.75", "camera"),
        (3.3, "4. tab_switches/min >= 15 ?", "rapid tab switching\nconf 0.55", "tab"),
    ]
    for y, q, verdict, group in steps:
        box(qx, y, q, "q")
        ax.text(qx - 2.35, y, group, ha="right", va="center", fontsize=9,
                color="#8a94a3", style="italic")
        if verdict:
            box(dx, y, "DISTRACTED\n" + verdict, "d")
            arrow(qx + 1.95, y, dx - 1.5, y, "yes")
    # calibrated? -> no skips the camera block
    for (y1, _, _, _), (y2, _, _, _) in zip(steps, steps[1:]):
        label = "no"
        if y1 == 8.2:
            label = "yes"
        if y1 == 5.0:
            label = "no"
        arrow(qx, y1 - 0.5, qx, y2 + 0.5, label)
    ax.annotate("", xy=(qx - 1.95, 3.3 + 0.2), xytext=(qx - 1.95, 8.2),
                arrowprops=dict(arrowstyle="-|>", color="#55606e", lw=1.3,
                                connectionstyle="arc3,rad=0.35", ls="--"))
    ax.text(qx - 2.75, 5.8, "no\n(skip\ncamera)", fontsize=9, color="#55606e",
            ha="center", fontweight="bold")
    box(qx, 1.6, "FOCUSED\non task · conf 0.65", "f")
    arrow(qx, 3.3 - 0.5, qx, 1.6 + 0.45, "no")

    box(dx, 1.6, "then: leaky score\ns ← s + α(target − s)\nalert when s ≥ 0.55 for 3 s", "g")
    ax.text(5.5, 12.45, "Focus Guard built-in heuristic tree  (distraction_model.py · HeuristicTree)",
            ha="center", fontsize=12.5, fontweight="bold", color="#1d2430")
    ax.text(5.5, 0.55, "Rules are checked top to bottom; the first one that is true decides the tick.\n"
            "Own-work sessions turn the tab group off (web/study/ownwork.js · DETECTOR_SIGNALS).",
            ha="center", fontsize=9.5, color="#55606e")

    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=150, bbox_inches="tight")
    plt.close(fig)
    print(f"Saved {out}")
    return True


def draw_pose_box(rows: List[Dict[str, float]], out: Path) -> None:
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        from matplotlib.patches import Rectangle
    except Exception:
        return
    fig, ax = plt.subplots(figsize=(7, 6))
    ax.add_patch(Rectangle((-YAW_T, -PITCH_T), 2 * YAW_T, 2 * PITCH_T, fill=True,
                           fc="#e2f3e6", ec="#2f7d43", lw=1.5, label="camera rule says 'focused'"))
    for lab, color, marker in ((FOCUSED, "#2f7d43", "o"), (DISTRACTED, "#b4372c", "x")):
        sub = [r for r in rows if r["label"] == lab and r["face_visible"]]
        ax.scatter([r["head_yaw"] for r in sub], [r["head_pitch"] for r in sub],
                   c=color, marker=marker, s=28, alpha=0.75,
                   label=f"self-report: {lab} ({len(sub)})")
    ax.axhline(0, color="#ccc", lw=0.8)
    ax.axvline(0, color="#ccc", lw=0.8)
    ax.set_xlabel("head yaw from neutral (deg)")
    ax.set_ylabel("head pitch from neutral (deg)")
    ax.set_title("Where labelled rows fall relative to the camera rule's box\n"
                 "(iris limit |iris| ≤ 0.18 not shown)")
    ax.legend(loc="lower left", fontsize=9)
    lim = max(30, *(abs(r["head_yaw"]) + 3 for r in rows), *(abs(r["head_pitch"]) + 3 for r in rows))
    ax.set_xlim(-lim, lim)
    ax.set_ylim(-lim, lim)
    ax.set_aspect("equal")
    fig.savefig(out, dpi=150, bbox_inches="tight")
    plt.close(fig)
    print(f"Saved {out}")


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("csv", nargs="*", help="labelled feature CSVs (e.g. study/training.csv)")
    args = ap.parse_args(argv)

    draw_diagram(DIAGRAM_PATH)
    if not args.csv:
        return 0
    rows = load(args.csv)
    if not rows:
        print("No rows labelled focused/distracted in the given files.")
        return 1
    report(rows)
    draw_pose_box(rows, POSE_BOX_PATH)
    return 0


if __name__ == "__main__":
    sys.exit(main())
