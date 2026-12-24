"""Every table and figure the collected data supports, in one command.

    python analyze_all.py

Reads study/*.csv (run fetch_study_data.py first) and writes PNGs into
docs/figures/. Prints the tables to the terminal.

WHAT THIS WILL AND WILL NOT DRAW
--------------------------------
Only what the data supports. There are three probe answers in the whole
dataset, from one participant, so nothing here draws a confusion matrix, a
ROC curve or an accuracy figure: those need labelled windows from several
people and would be decoration, not evidence.

What it does draw is the instrument: how fast it samples, how reliably it
sees a face, how often it would have alerted, and how long participants
took to answer a probe. Those are measured, reproducible, and enough to
fill the results panel of a board on their own.
"""
from __future__ import annotations

import csv
import statistics
import sys
from collections import defaultdict
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parent
STUDY = ROOT / "study"
FIGS = ROOT / "docs" / "figures"

# One palette, used everywhere, legible in print and when photocopied.
INK = "#1b1f23"
MUTED = "#6a737d"
BLUE = "#2f6f9f"
AMBER = "#c8841a"
RED = "#b4423a"
GREEN = "#3f7d4e"
GRID = "#dfe3e8"

plt.rcParams.update({
    "figure.dpi": 150,
    "savefig.dpi": 150,
    "font.size": 9,
    "axes.edgecolor": MUTED,
    "axes.labelcolor": INK,
    "axes.titlesize": 10,
    "axes.titleweight": "bold",
    "text.color": INK,
    "xtick.color": MUTED,
    "ytick.color": MUTED,
    "axes.spines.top": False,
    "axes.spines.right": False,
})


def load(name):
    path = STUDY / name
    if not path.is_file():
        sys.exit(f"Missing {path}. Run: python fetch_study_data.py")
    with path.open(encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def num(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def style(ax, title, xlabel=None, ylabel=None):
    ax.set_title(title, loc="left", pad=10)
    if xlabel:
        ax.set_xlabel(xlabel)
    if ylabel:
        ax.set_ylabel(ylabel)
    ax.grid(axis="y", color=GRID, linewidth=0.7)
    ax.set_axisbelow(True)


def save(fig, name):
    FIGS.mkdir(parents=True, exist_ok=True)
    out = FIGS / name
    fig.savefig(out, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print(f"    wrote {out.relative_to(ROOT)}")
    return out


def table(headers, rows, widths=None):
    widths = widths or [max(len(str(h)), *(len(str(r[i])) for r in rows)) + 2
                        for i, h in enumerate(headers)]
    line = "".join(str(h).ljust(w) for h, w in zip(headers, widths))
    print("  " + line)
    print("  " + "-" * (sum(widths) - 2))
    for r in rows:
        print("  " + "".join(str(c).ljust(w) for c, w in zip(r, widths)))


# --------------------------------------------------------------- sessions --
def sessions_by_id(own, sart):
    out = {}
    for r in own + sart:
        out[(r["participant"], r.get("finished"))] = r
    return out


def main():
    feats = load("all_features.csv")
    own = load("results_ownwork.csv")
    probes = load("probe_responses.csv")
    train = load("training.csv")

    by_session = defaultdict(list)
    for r in feats:
        by_session[r["session_id"]].append(r)
    for rows in by_session.values():
        rows.sort(key=lambda r: num(r["elapsed"]))

    # A short readable name per session, used in every figure.
    meta = {}
    for sid, rows in by_session.items():
        who = rows[0]["participant"]
        live = [r for r in rows if r["label"] != "calibration"]
        span = num(live[-1]["elapsed"]) - num(live[0]["elapsed"]) if live else 0
        meta[sid] = {
            "who": who,
            "label": f"{who} ({span/60:.0f} min)" if span >= 60 else f"{who} (<1 min)",
            "rows": rows,
            "live": live,
            "span": span,
        }
    order = sorted(meta, key=lambda s: -meta[s]["span"])

    print("\n" + "=" * 72)
    print("  FOCUSGUARD - every table and figure the data supports")
    print("=" * 72)

    # ---------------------------------------------------------- 1. sessions
    print("\n\n1. SESSIONS\n")
    rows = []
    for r in own:
        rows.append([r["finished"][:10], r["participant"], r["condition"],
                     r["minutes"], r["work_category"] or "-",
                     "yes" if r["completed"] == "1" else "NO",
                     r["probes_answered"] or "0", r["self_rating"] or "-"])
    table(["Date", "Who", "Condition", "Min", "Category", "Done", "Probes", "Rating"], rows)

    # ------------------------------------------------- 2. sampling interval
    print("\n\n2. SAMPLING INTERVAL\n")
    vis, hid = [], []
    for sid in order:
        live = meta[sid]["live"]
        for a, b in zip(live, live[1:]):
            gap = (num(b["elapsed"]) - num(a["elapsed"])) * 1000
            if gap <= 0:
                continue
            (vis if a["task_tab_active"] == "1.0000" else hid).append(gap)

    rows = []
    for name, g in (("window in front", vis), ("working elsewhere", hid)):
        if not g:
            continue
        s = sorted(g)
        rows.append([name, len(s), f"{statistics.median(s):.0f}",
                     f"{s[int(.9*(len(s)-1))]:.0f}", f"{max(s):.0f}"])
    table(["State", "Intervals", "Median ms", "p90 ms", "Max ms"], rows)
    print("\n  90 ms is the design target. 1,000 ms is the browser throttling a")
    print("  backgrounded page, not a fault in the software.")

    fig, ax = plt.subplots(figsize=(6.4, 3.2))
    bins = [0, 50, 75, 100, 150, 200, 300, 500, 750, 1100, 1500]
    ax.hist([vis, hid], bins=bins, color=[BLUE, AMBER], rwidth=0.9,
            label=["window in front", "working elsewhere"])
    ax.set_xscale("log")
    ax.set_xticks([50, 100, 200, 500, 1000])
    ax.set_xticklabels(["50", "100", "200", "500", "1000"])
    ax.legend(frameon=False, loc="upper center")
    style(ax, "How often the camera is sampled",
          "milliseconds between samples (log scale)", "samples")
    save(fig, "fig_sampling.png")

    # ---------------------------------------------------- 3. signal quality
    print("\n\n3. SIGNAL QUALITY (task rows only)\n")
    rows, names, face_pct = [], [], []
    for sid in order:
        task = [r for r in meta[sid]["rows"] if r["label"] == "task"]
        if not task:
            continue
        n = len(task)
        pct = lambda c: sum(1 for r in task if r[c] == "1.0000") / n
        rows.append([meta[sid]["label"], n, f"{pct('calibrated'):.0%}",
                     f"{pct('face_visible'):.0%}", f"{pct('phone_present'):.1%}"])
        names.append(meta[sid]["label"])
        face_pct.append(pct("face_visible") * 100)
    table(["Session", "Rows", "Calibrated", "Face seen", "Phone"], rows)

    fig, ax = plt.subplots(figsize=(6.4, 3.0))
    bars = ax.barh(names[::-1], face_pct[::-1], color=BLUE, height=0.55)
    ax.axvline(90, color=RED, linewidth=1.2, linestyle="--")
    ax.text(90.6, -0.45, "90% floor", color=RED, fontsize=8)
    ax.set_xlim(0, 100)
    for b, v in zip(bars, face_pct[::-1]):
        ax.text(v - 3, b.get_y() + b.get_height() / 2, f"{v:.0f}%",
                va="center", ha="right", color="white", fontsize=8, weight="bold")
    style(ax, "Frames in which a face was found", "percent of task rows")
    ax.grid(axis="x", color=GRID, linewidth=0.7)
    ax.grid(axis="y", visible=False)
    save(fig, "fig_face_detection.png")

    # ------------------------------------------------------ 4. probe timing
    print("\n\n4. PROBE RESPONSE LATENCY\n")
    prows, lat, cols, plabels = [], [], [], []
    for p in probes:
        secs = num(p["latency_ms"]) / 1000
        # The notification was added on 2026-11-29; T1's probe predates it.
        cue = "chime only" if p["participant"] == "T1" else "notification"
        used = "yes" if secs <= 180 else "NO - stale"
        prows.append([p["participant"], cue, f"{num(p['elapsed']):.0f}s",
                      p["response"], f"{secs:.1f}s", used])
        lat.append(secs)
        cols.append(AMBER if cue == "chime only" else GREEN)
        plabels.append(f"{p['participant']}\n{cue}")
    table(["Who", "Cue", "Fired at", "Answer", "Latency", "Usable"], prows)
    print("\n  Three answers is the entire ground truth of the project.")

    fig, ax = plt.subplots(figsize=(6.4, 3.0))
    ax.bar(range(len(lat)), lat, color=cols, width=0.5)
    ax.axhline(180, color=RED, linewidth=1.2, linestyle="--")
    ax.text(len(lat) - 0.4, 190, "staleness cutoff (180 s)", color=RED,
            fontsize=8, ha="right")
    for i, v in enumerate(lat):
        ax.text(i, v + 8, f"{v:.1f}s", ha="center", fontsize=8, weight="bold")
    ax.set_xticks(range(len(lat)))
    ax.set_xticklabels(plabels, fontsize=8)
    ax.set_ylim(0, max(lat) * 1.2)
    style(ax, "How long each probe took to answer", None, "seconds")
    save(fig, "fig_probe_latency.png")

    # -------------------------------------------------------- 5. alert rate
    print("\n\n5. HOW OFTEN THE DETECTOR WOULD ALERT\n")
    arows, anames, rates = [], [], []
    for r in own:
        wall = num(r["wall_seconds"])
        alerts = num(r["alerts"])
        if wall <= 120:
            continue
        per_hour = alerts / (wall / 3600)
        arows.append([r["participant"], r["condition"], f"{wall/60:.1f}",
                      f"{alerts:.0f}", f"{per_hour:.0f}"])
        anames.append(f"{r['participant']} ({wall/60:.0f} min)")
        rates.append(per_hour)
    if arows:
        table(["Who", "Condition", "Minutes", "Alerts", "Per hour"], arows)
        print("\n  Roughly one interruption a minute. A focus tool that interrupts")
        print("  this often gets switched off, which is a usability result in its")
        print("  own right.")

        fig, ax = plt.subplots(figsize=(6.4, 3.0))
        bars = ax.bar(anames, rates, color=RED, width=0.45)
        for b, v in zip(bars, rates):
            ax.text(b.get_x() + b.get_width() / 2, v + 1.5, f"{v:.0f}/hr",
                    ha="center", fontsize=9, weight="bold")
        ax.set_ylim(0, max(rates) * 1.3)
        style(ax, "Alerts the detector would raise, per hour", None, "alerts per hour")
        save(fig, "fig_alert_rate.png")

    # ---------------------------------------------- 6. labelled data so far
    print("\n\n6. LABELLED DATA\n")
    labs = defaultdict(int)
    for r in train:
        labs[r["label"]] += 1
    total_task = sum(1 for r in feats if r["label"] == "task")
    table(["Label", "Rows", "Share of task rows"],
          [[k, v, f"{v/total_task:.1%}"] for k, v in sorted(labs.items())])
    windows = len({(p["session_id"], p["probe_index"]) for p in probes
                   if num(p["latency_ms"]) / 1000 <= 180})
    print(f"\n  {sum(labs.values())} rows, but they come from {windows} labelled")
    print("  window(s) in 1 session. Rows inside a window are near-copies, so")
    print("  this is 2 observations wearing a disguise - not 120.")
    print("  No accuracy figure is drawn here for that reason.")

    # ------------------------------------------------------- 7. the timeline
    print("\n\n7. SESSION TIMELINE\n")
    long_sids = [s for s in order if meta[s]["span"] > 300]
    if long_sids:
        fig, axes = plt.subplots(len(long_sids), 1,
                                 figsize=(7.2, 1.5 * len(long_sids) + 0.6),
                                 squeeze=False)
        probe_by_sid = defaultdict(list)
        for p in probes:
            probe_by_sid[p["session_id"]].append(p)
        for ax, sid in zip(axes[:, 0], long_sids):
            live = meta[sid]["live"]
            t = [num(r["elapsed"]) / 60 for r in live]
            away = [0 if r["task_tab_active"] == "1.0000" else 1 for r in live]
            ax.fill_between(t, 0, away, step="mid", color=BLUE, alpha=.25,
                            linewidth=0, label="working elsewhere")
            face = [0 if r["face_visible"] == "1.0000" else 1 for r in live]
            ax.fill_between(t, 0, face, step="mid", color=RED, alpha=.5,
                            linewidth=0, label="no face found")
            for p in probe_by_sid.get(sid, []):
                x = num(p["elapsed"]) / 60
                ax.axvline(x, color=GREEN, linewidth=1.6)
                ax.text(x, 1.12, p["response"].replace("_", " "), fontsize=7,
                        color=GREEN, ha="center")
            ax.set_ylim(0, 1.35)
            ax.set_yticks([])
            ax.set_xlim(0, max(t))
            ax.set_ylabel(meta[sid]["label"], rotation=0, ha="right",
                          va="center", fontsize=8)
            ax.grid(axis="x", color=GRID, linewidth=0.7)
            ax.set_axisbelow(True)
        axes[0, 0].set_title("What happened during each session", loc="left", pad=14)
        axes[0, 0].legend(frameon=False, fontsize=8, ncol=2,
                          loc="lower left", bbox_to_anchor=(0, 1.15))
        axes[-1, 0].set_xlabel("minutes into the session")
        save(fig, "fig_timeline.png")
        print("  Green lines are thought probes. Blue is time working in another")
        print("  window; red is frames with no face found.")

    print("\n" + "=" * 72)
    print(f"  Figures in {FIGS.relative_to(ROOT)}/")
    print("=" * 72 + "\n")


if __name__ == "__main__":
    main()
