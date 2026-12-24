# Next steps, and a plan for the board

Written 2026-12-23. Data on hand: 7,653 feature rows, 3 completed own-work
sessions, **3 probe answers**, 1 participant with labelled data.

---

## The critical path

Everything that matters runs through one bottleneck, and it is not code.

```
consent approved  ->  recruit 6-8 people  ->  labelled windows  ->  results  ->  board
      (you)              (you)                  (automatic)        (one day)   (one week)
```

Three weeks have passed with no new sessions. That is the whole problem.
Nothing else on this page matters as much as the first two boxes.

### 1. Consent approval — this week, blocking everything

`docs/isef-informed-consent-v8-2026-12-10-DRAFT.pdf` is stamped NOT FOR USE
WITH PARTICIPANTS on every page. Until the sponsor and SRC sign it, data
collected from other people may be unusable, and re-collecting is not
possible if the fair is close.

The title is final and the wording has been through several rounds, so this
version should not need changing again. Send it.

### 2. Recruit — start the day it is approved

**Target: 6 to 8 completed `label_only` sessions, 30 minutes, different
people.** At the current probe spacing that is roughly 10 probes each, so
60-80 labelled windows across 6-8 people.

That number is not arbitrary. It is the minimum that supports
leave-one-session-out evaluation, which is the only honest way to report
accuracy on data this autocorrelated. Below about six sessions, every
accuracy figure is a description of one or two afternoons.

Links and the invitation email are in `docs/participant-email.md`. Codes
P02, P03, P04 and P05 are ready.

**Recruiting is the project right now.** Ask in person rather than by
email, sit with them while they start, and check the data arrived the same
day.

### 3. Stress tests — do these while waiting

No SRC issue: this tests the instrument, not people. Two minutes each, and
each one fills a row in a table a judge will ask about.

| Variable | Conditions | What it answers |
| --- | --- | --- |
| Lighting | bright front, dim room, side glare, backlit | where does landmark detection fall below 90%? |
| Eyewear | none, normal glasses, anti-glare | does lens reflection break iris tracking? |
| Head pose | straight, resting on hand, extreme angle | at what angle is the face lost? |
| Looking down | writing on paper vs checking a phone | **can the system tell these apart at all?** |

The last row matters most. If the system cannot distinguish looking down to
work from looking down to text, that is a genuine limitation, and finding
it yourself is far better than a judge finding it for you.

---

## The board

A judge gives a board about two minutes before deciding whether to ask a
question. It has to answer "what did you do, and what did you find" from
two metres away.

### Layout, left to right

```
+---------------------+  +-------------------------+  +---------------------+
|  LEFT PANEL         |  |  CENTRE                 |  |  RIGHT PANEL        |
|                     |  |                         |  |                     |
|  The question       |  |  TITLE                  |  |  Results            |
|                     |  |  (largest text on       |  |  - validation table |
|  Why lab studies    |  |   the board)            |  |  - alert-rate chart |
|  don't answer it    |  |                         |  |  - accuracy, split  |
|                     |  |  System diagram         |  |    by session       |
|  [figure: acted vs  |  |  frame -> 12 features   |  |                     |
|   real distraction] |  |  -> rules -> score      |  |  What it means      |
|                     |  |  probe -> label         |  |                     |
|  What FocusGuard    |  |                         |  |  Limitations        |
|  does differently   |  |  [heuristic_tree.png]   |  |  (own panel, not    |
|                     |  |                         |  |   small print)      |
|  Privacy: no video  |  |  Three session types    |  |                     |
|  ever stored        |  |  alerts / silent / none |  |  Next steps         |
+---------------------+  +-------------------------+  +---------------------+
```

### What goes in each, specifically

**Left — the argument.** This is your strongest idea and it deserves a
third of the board. One sentence: *systems like this are validated on acted
distraction in labs, which proves nothing about real drift.* Then what you
did instead. A judge who reads only this panel should already want to ask
you a question.

**Centre — the system.** `docs/figures/heuristic_tree.png` already exists
and is exactly the right figure: it shows the decision list as a flowchart,
so a judge can see how the thing decides without reading code. Around it,
the pipeline in one line, and the three session types with what each
isolates.

**Right — results.** Three blocks:

1. *Instrument validation* — a table, not prose. Sampling 90 ms median,
   landmarks 92-94%, probe latency 270 s to 5.2 s with notifications.
2. *Detection* — accuracy, precision, recall and a confusion matrix, **and
   the words "leave-one-session-out" next to them.** This block is empty
   until participants run.
3. *Alert rate* — 54-65 alerts per hour in pilot sessions, against
   self-reported mind-wandering on a fraction of probes. A focus tool that
   interrupts once a minute gets uninstalled. This is a real finding you
   already have.

**Limitations gets its own panel, not a footnote.** Judges reward it and
punish its absence. Yours: small number of labelled windows, labels from
self-report which people are imperfect at, lighting and eyewear
sensitivity, and the fact that mind-wandering can happen while looking
straight at the screen.

### Figures you already have

| File | Use it for |
| --- | --- |
| `docs/figures/heuristic_tree.png` | centre panel, the system |
| `docs/figures/heuristic_pose_box.png` | right panel, if the stiller-head pattern holds up |

Both regenerate with `python analyze_heuristic.py study/training.csv`.

### The one finding worth leading with

In the pilot, the head was **stiller and more centred** during self-reported
mind-wandering than during on-task work (median box score 0.24 against
0.47). If that holds with more participants, it says something genuinely
interesting: rules built on *looking away* detect disengagement from the
screen, not disengagement of attention. That is a result, not a
measurement, and it is the kind of thing a judge remembers.

It rests on two labelled windows from one person. Do not put it on the
board until more data either supports it or kills it.

---

## What not to spend time on

More code. The instrument works, it is tested, and the defects that were
destroying data are fixed. Every hour spent on another feature is an hour
not spent recruiting, and recruitment is the only thing standing between
this project and a complete set of results.
