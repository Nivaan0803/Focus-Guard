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

import argparse
import csv
import statistics
import sys
from collections import defaultdict
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages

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

# 150 dpi is right for reading on screen and in a PDF. A figure printed
# eight inches wide on a board needs 300: at 150 the text goes soft enough
# for a judge standing two feet away to notice. --poster switches both the
# resolution and the type size, since a poster is read further away.
POSTER = "--poster" in sys.argv
DPI = 300 if POSTER else 150

# --pdf collects every figure and every table into one document, so the
# whole result set is a single file to print, email or hand to a sponsor.
MAKE_PDF = "--pdf" in sys.argv
PDF_OUT = ROOT / "docs" / "focusguard-data.pdf"
_pdf = None
_captured = []

plt.rcParams.update({
    "figure.dpi": DPI,
    "savefig.dpi": DPI,
    "font.size": 12 if POSTER else 9,
    "axes.edgecolor": MUTED,
    "axes.labelcolor": INK,
    "axes.titlesize": 14 if POSTER else 10,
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
    """Poster renders go to docs/figures/poster/ so the screen-resolution
    originals are never overwritten by a print run, or the other way round."""
    out_dir = FIGS / "poster" if POSTER else FIGS
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / name
    fig.savefig(out, bbox_inches="tight", facecolor="white")
    if MAKE_PDF and _pdf is not None:
        _pdf.savefig(fig, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print(f"    wrote {out.relative_to(ROOT)}")
    return out


def table(headers, rows, widths=None):
    widths = widths or [max(len(str(h)), *(len(str(r[i])) for r in rows)) + 2
                        for i, h in enumerate(headers)]
    line = "".join(str(h).ljust(w) for h, w in zip(headers, widths))
    out = ["  " + line, "  " + "-" * (sum(widths) - 2)]
    for r in rows:
        out.append("  " + "".join(str(c).ljust(w) for c, w in zip(r, widths)))
    for ln in out:
        print(ln)
    if MAKE_PDF:
        _captured.append(("table", "\n".join(out)))


def heading(text):
    print(text)
    if MAKE_PDF:
        _captured.append(("heading", text.strip()))


def note(text):
    print(text)
    if MAKE_PDF:
        _captured.append(("note", text.strip()))


# --------------------------------------------------------------- sessions --
def sessions_by_id(own, sart):
    out = {}
    for r in own + sart:
        out[(r["participant"], r.get("finished"))] = r
    return out


def main():
    argparse.ArgumentParser(description=__doc__).add_argument(
        "--poster", action="store_true",
        help="render at 300 dpi with larger type, into docs/figures/poster/")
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

    global _pdf
    if MAKE_PDF:
        PDF_OUT.parent.mkdir(parents=True, exist_ok=True)
        _pdf = PdfPages(PDF_OUT)
        cover(_pdf, own, probes, feats)

    print("\n" + "=" * 72)
    print("  FOCUSGUARD - every table and figure the data supports")
    print("=" * 72)

    # ---------------------------------------------------------- 1. sessions
    heading("\n\n1. SESSIONS\n")
    rows = []
    for r in own:
        rows.append([r["finished"][:10], r["participant"], r["condition"],
                     r["minutes"], r["work_category"] or "-",
                     "yes" if r["completed"] == "1" else "NO",
                     r["probes_answered"] or "0", r["self_rating"] or "-"])
    table(["Date", "Who", "Condition", "Min", "Category", "Done", "Probes", "Rating"], rows)

    # ------------------------------------------------- 2. sampling interval
    heading("\n\n2. SAMPLING INTERVAL\n")
    vis, hid = [], []
    for sid in order:
        live = meta[sid]["live"]
        for a, b in zip(live, live[1:]):
            gap = (num(b["elapsed"]) - num(a["elapsed"])) * 1000
            if gap <= 0:
                continue
            (vis if a["task_tab_active"] == "1.0000" else hid).append(gap)

    rows = []
    for name, g in (("focused", vis), ("not focused", hid)):
        if not g:
            continue
        s = sorted(g)
        rows.append([name, len(s), f"{statistics.median(s):.0f}",
                     f"{s[int(.9*(len(s)-1))]:.0f}", f"{max(s):.0f}"])
    table(["State", "Intervals", "Median ms", "p90 ms", "Max ms"], rows)
    note("\n  90 ms is the design target. The second peak at 1,000 ms is the\n"
         "  browser throttling a BACKGROUNDED page, not a fault. Note that\n"
         "  'not focused' is not the same as hidden: a window sitting beside\n"
         "  the participant's work is unfocused but visible, and still samples\n"
         "  at full rate - which is why that row's median is near 90 ms and\n"
         "  its p90 is near 1,000.")

    # Counted into log-spaced bins by hand and drawn as grouped bars.
    # ax.hist with a log x-axis and a bin starting at 0 draws that first bin
    # from log(0), which is minus infinity: it came out as a bar running off
    # the left edge of the plot.
    fig, ax = plt.subplots(figsize=(6.8, 3.4))
    edges = [30, 55, 78, 110, 155, 220, 310, 440, 620, 880, 1250]
    def counts(g):
        out = [0] * (len(edges) - 1)
        for v in g:
            for i in range(len(edges) - 1):
                if edges[i] <= v < edges[i + 1]:
                    out[i] += 1
                    break
        return out
    cv, ch = counts(vis), counts(hid)
    xs = list(range(len(cv)))
    ax.bar([x - 0.2 for x in xs], cv, width=0.38, color=BLUE,
           label="study window focused")
    ax.bar([x + 0.2 for x in xs], ch, width=0.38, color=AMBER,
           label="not focused")
    ax.set_xticks(xs)
    ax.set_xticklabels([f"{edges[i]}" for i in xs], fontsize=8)
    ax.legend(frameon=False, loc="upper left", bbox_to_anchor=(0, 1.02))
    # Arrows point at the actual bar tops. Pointing at a fraction of the
    # tallest bar put the second one in empty space above a shorter one.
    peak_v = max(range(len(cv)), key=lambda i: cv[i])
    peak_h = len(ch) - 1
    ax.annotate("design target\n90 ms", xy=(peak_v - 0.2, cv[peak_v]),
                xytext=(peak_v + 1.0, cv[peak_v] * 1.9), fontsize=8, color=BLUE,
                ha="left", arrowprops=dict(arrowstyle="->", color=BLUE, lw=1))
    ax.annotate("browser throttles a\nbackgrounded page",
                xy=(peak_h + 0.2, ch[peak_h]),
                xytext=(peak_h - 1.1, ch[peak_h] * 1.28), fontsize=8, color=AMBER,
                ha="right", arrowprops=dict(arrowstyle="->", color=AMBER, lw=1))
    style(ax, "How often the camera is sampled",
          "milliseconds between samples (bin lower edge)", "samples")
    save(fig, "fig_sampling.png")

    # ---------------------------------------------------- 3. signal quality
    heading("\n\n3. SIGNAL QUALITY (task rows only)\n")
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
    heading("\n\n4. PROBE RESPONSE LATENCY\n")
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
    note("\n  Three answers is the entire ground truth of the project. The\n"
         "  chime-only probe went unnoticed for 270 s; a late answer reports a\n"
         "  different moment from the one it labels, so it is discarded.")

    fig, ax = plt.subplots(figsize=(6.4, 3.0))
    ax.bar(range(len(lat)), lat, color=cols, width=0.5)
    ax.axhline(180, color=RED, linewidth=1.2, linestyle="--")
    ax.text(-0.42, 188, "staleness cutoff (180 s)", color=RED,
            fontsize=8, ha="left")
    for i, v in enumerate(lat):
        ax.text(i, v + 8, f"{v:.1f}s", ha="center", fontsize=8, weight="bold")
    ax.set_xticks(range(len(lat)))
    ax.set_xticklabels(plabels, fontsize=8)
    ax.set_ylim(0, max(lat) * 1.2)
    style(ax, "How long each probe took to answer", None, "seconds")
    save(fig, "fig_probe_latency.png")

    # -------------------------------------------------------- 5. alert rate
    heading("\n\n5. HOW OFTEN THE DETECTOR WOULD ALERT\n")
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
        note("\n  Roughly one interruption a minute. A focus tool that\n"
              "  interrupts this often gets switched off, which is a usability\n"
              "  result in its own right.")

        fig, ax = plt.subplots(figsize=(6.4, 3.0))
        bars = ax.bar(anames, rates, color=RED, width=0.45)
        for b, v in zip(bars, rates):
            ax.text(b.get_x() + b.get_width() / 2, v + 1.5, f"{v:.0f}/hr",
                    ha="center", fontsize=9, weight="bold")
        ax.axhline(60, color=INK, linewidth=1, linestyle=":")
        # Anchored to the left edge: at poster type sizes a right-anchored
        # label ran off the axis.
        ax.text(-0.42, 62, "one every minute", fontsize=8, color=INK, ha="left")
        ax.set_ylim(0, max(rates) * 1.35)
        style(ax, "Alerts the detector would raise, per hour", None, "alerts per hour")
        save(fig, "fig_alert_rate.png")

    # ---------------------------------------------- 6. labelled data so far
    heading("\n\n6. LABELLED DATA\n")
    labs = defaultdict(int)
    for r in train:
        labs[r["label"]] += 1
    total_task = sum(1 for r in feats if r["label"] == "task")
    table(["Label", "Rows", "Share of task rows"],
          [[k, v, f"{v/total_task:.1%}"] for k, v in sorted(labs.items())])
    windows = len({(p["session_id"], p["probe_index"]) for p in probes
                   if num(p["latency_ms"]) / 1000 <= 180})
    note(f"\n  {sum(labs.values())} rows, but they come from {windows} labelled\n"
         "  window(s) in 1 session. Rows inside a window are near-copies, so\n"
         "  this is 2 observations wearing a disguise, not 120. No accuracy\n"
         "  figure is drawn anywhere in this document for that reason.")

    # ------------------------------------------------------- 7. the timeline
    heading("\n\n7. SESSION TIMELINE\n")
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
                            linewidth=0, label="study window not focused")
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
        fig.suptitle("What happened during each session", x=0.125, ha="left",
                     fontsize=10, fontweight="bold", y=1.04)
        axes[0, 0].legend(frameon=False, fontsize=8, ncol=2,
                          loc="lower left", bbox_to_anchor=(0, 1.16))
        axes[-1, 0].set_xlabel("minutes into the session")
        save(fig, "fig_timeline.png")
        note("  Green lines are thought probes. Blue is time working in\n"
             "  another window; red is frames with no face found.")

    if MAKE_PDF and _pdf is not None:
        # Tables last, so the document opens on the pictures.
        text_pages(_pdf)
        _pdf.close()

    print("\n" + "=" * 72)
    print(f"  Figures in {FIGS.relative_to(ROOT)}/")
    if MAKE_PDF:
        print(f"  PDF      {PDF_OUT.relative_to(ROOT)}")
    print("=" * 72 + "\n")


def text_pages(pdf):
    """Render the captured tables as pages, so the PDF holds the numbers and
    not only the pictures. Monospace, because the tables are aligned by
    spaces and a proportional font turns them into porridge."""
    page, lines = [], 0
    blocks = list(_captured)
    while blocks:
        kind, body = blocks.pop(0)
        height = body.count("\n") + (3 if kind == "heading" else 2)
        if lines + height > 62 and page:
            flush_page(pdf, page)
            page, lines = [], 0
        page.append((kind, body))
        lines += height
    if page:
        flush_page(pdf, page)


def flush_page(pdf, blocks):
    fig = plt.figure(figsize=(8.27, 11.69))          # A4 portrait
    y = 0.95
    for kind, body in blocks:
        if kind == "heading":
            y -= 0.018
            fig.text(0.08, y, body.strip(), fontsize=11, weight="bold",
                     family="DejaVu Sans", color=INK, va="top")
            y -= 0.030
        elif kind == "table":
            fig.text(0.08, y, body, fontsize=7.5, family="DejaVu Sans Mono",
                     color=INK, va="top", linespacing=1.5)
            y -= 0.0175 * (body.count("\n") + 2)
        else:
            fig.text(0.08, y, body, fontsize=8, family="DejaVu Sans",
                     color=MUTED, va="top", linespacing=1.6)
            y -= 0.0165 * (body.count("\n") + 2)
    pdf.savefig(fig, facecolor="white")
    plt.close(fig)


def cover(pdf, sessions, probes, feats):
    fig = plt.figure(figsize=(8.27, 11.69))
    fig.text(0.08, 0.90, "FocusGuard", fontsize=30, weight="bold", color=INK)
    fig.text(0.08, 0.862, "Every table and figure the collected data supports",
             fontsize=13, color=MUTED)
    fig.text(0.08, 0.80, f"Generated {__import__('datetime').date.today()}",
             fontsize=9, color=MUTED)
    rows = [
        ("feature rows recorded", f"{len(feats):,}"),
        ("own-work sessions", f"{len(sessions)}"),
        ("completed sessions", f"{sum(1 for s in sessions if s['completed'] == '1')}"),
        ("probe answers", f"{len(probes)}"),
    ]
    y = 0.72
    for label, value in rows:
        fig.text(0.08, y, label, fontsize=11, color=MUTED)
        fig.text(0.56, y, value, fontsize=11, weight="bold", color=INK)
        y -= 0.038
    fig.text(0.08, 0.50,
             "Three probe answers, from one participant, are the whole of the\n"
             "ground truth so far. Nothing here reports a detection accuracy,\n"
             "a confusion matrix or an ROC curve: those need labelled windows\n"
             "from several people, and drawing them now would be decoration\n"
             "rather than evidence.\n\n"
             "What is here is the instrument. How fast it samples, how\n"
             "reliably it finds a face, how often it would interrupt, and how\n"
             "long a participant took to answer a probe. All of it is\n"
             "measured and reproducible with:\n\n"
             "    python analyze_all.py --pdf",
             fontsize=10, color=INK, va="top", linespacing=1.7)
    pdf.savefig(fig, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    main()
