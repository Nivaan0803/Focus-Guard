/* Turns thought-probe answers into focused/distracted labels for feature rows.
 *
 * THE PROBLEM THIS SOLVES. Until probes existed, the web study wrote the
 * experimental condition into the `label` column (flow.js passed
 * session.condition into Detector.tick), so every task row read "alerts".
 * Handed to train_model.py that trains a classifier for *which condition a
 * session was*, not for whether anyone was distracted. The desktop app had
 * real ground truth - an operator flipping a focused/distracted toggle with
 * F8 (main.py:380-381) - but a remote participant has no operator. A probe is
 * the participant acting as their own annotator.
 *
 * WHY DERIVATION LIVES HERE, NOT IN SQL OR THE CLIENT. The window length and
 * the task_related mapping are research parameters, not facts: you will want
 * to re-cut them after seeing the data. Deriving at export time from raw,
 * untouched probe and feature rows makes retuning a re-download instead of a
 * re-collection. Both api/export.js and selftest.html import THIS file, so the
 * parity checks exercise the production path rather than a copy. Do not add a
 * SQL view or a client-side duplicate of these rules - three implementations
 * of the same rule drift silently, and the drift would be invisible in the
 * data it produces.
 *
 * Pure functions only: no DOM, no fetch, no Date. Safe in a serverless
 * function and in the browser.
 */

export const FOCUSED = "focused";
export const DISTRACTED = "distracted";

/* The four probe answers. `task_related` is deliberately absent from the
 * mapping: see TASK_RELATED below. */
export const PROBE_TO_LABEL = {
  on_task: FOCUSED,
  mind_wandering: DISTRACTED,
  external: DISTRACTED,
};

export const PROBE_RESPONSES = ["on_task", "task_related", "mind_wandering", "external"];

/* "Thinking about the task, but not doing it" is the ambiguous middle of the
 * attention literature - engaged with the material, not performing. Forcing it
 * either way injects label noise into a two-class tree, so the default is to
 * drop those windows. Exposed as a parameter so a sensitivity analysis costs
 * one more export rather than another round of data collection. */
export const TASK_RELATED = { DROP: "drop", FOCUSED, DISTRACTED };

/* How much of the time before a probe its answer is taken to describe.
 *
 * Raised from 15 s to 60 s on 2026-12-01. At 15 s the 2026-12-01 pilot
 * labelled 15 of its 1,313 task rows - 1.1% - because a backgrounded window
 * samples at about 1 Hz, so a 15-second window is fifteen rows. Four times
 * the window is four times the labels from the same probes.
 *
 * It buys them at a cost, and the cost is real: attention can shift inside a
 * minute, so some rows an hour-long window covers will carry the wrong
 * verdict. 60 s is defensible for a retrospective "where was your attention
 * just now" and is not a measured optimum. Because derivation happens at
 * export time, the honest move is to re-export at 15, 30 and 60 and check
 * whether the trained model's F1 on the distracted class actually improves -
 * that is one download each, not another round of collection. */
export const DEFAULT_WINDOW_SECONDS = 60;

/* Discard a probe the participant took too long to answer.
 *
 * The probe asks "where was your attention just now?", and the window it
 * labels is the WINDOW_SECONDS before the card appeared. That only holds if
 * the participant saw the card when it appeared.
 *
 * In an own-work session they often do not. The 2026-11-29 pilot fired one
 * probe at 296 s and received the answer at 566 s: the participant was
 * working in another window and did not notice for four and a half minutes.
 * The answer - "mind-wandering" - was an honest report of their attention at
 * 566 s, but it was being applied to 281-296 s. Four minutes of unrelated
 * behaviour would have been labelled from it, and nothing anywhere said so.
 *
 * Raised from 60 s to 180 s on 2026-12-01. With desktop notifications the
 * 2026-12-01 pilot answered one probe in 5 s and the other in 144 s, and at
 * a 60 s cutoff the 144 s one was discarded - which happened to be the only
 * mind_wandering answer in the session, leaving training.csv with a single
 * class and nothing to train on.
 *
 * Be clear about what this trades. A probe asks about the window before it
 * appeared; an answer given 144 s later is a report on a moment 144 s after
 * that window. Raising the cutoff does not make such an answer correct, it
 * accepts a known-wrong label in exchange for having any label at all. That
 * is a reasonable trade while the dataset is tiny and a bad one once it is
 * not.
 *
 * It is a parameter for exactly that reason, like windowSeconds, and
 * probe_responses.latency_ms keeps the raw number for every probe, so
 * re-deriving at a stricter cutoff is one download rather than another
 * round of collection. Set it to Infinity to keep every answered probe.
 */
export const DEFAULT_MAX_LATENCY_SECONDS = 180;

/* Provenance values written into feature_rows.label by the study flow. Only
 * TASK rows describe a participant doing the task, so only they can carry a
 * verdict. */
export const PROVENANCE = { TASK: "task", PROBE: "probe", CALIBRATION: "calibration" };

export function mapProbe(response, taskRelated = TASK_RELATED.DROP) {
  if (response === "task_related") {
    return taskRelated === TASK_RELATED.DROP ? null : taskRelated;
  }
  return PROBE_TO_LABEL[response] ?? null;
}

const num = (v) => (typeof v === "number" ? v : Number(v));

/* The probe a row belongs to is the first ANSWERED probe at or after it: a
 * probe asks about the window that just elapsed, so rows look forward.
 *
 * Note it does NOT fall through to a later probe when the nearest one maps to
 * null. A dropped `task_related` window means "we do not know what this window
 * was", and attributing a later probe's verdict to it would be inventing data.
 */
export function probeForRow(rowElapsed, sortedProbes, windowSeconds) {
  for (const probe of sortedProbes) {
    const at = num(probe.elapsed);
    if (at < rowElapsed) continue;
    return at - rowElapsed <= windowSeconds ? probe : null;
  }
  return null;
}

/* TWO CLOCKS. A probe's `elapsed` is task time, which stops while a card is
 * up. A feature row's `elapsed` is time on the detector's clock, which does not.
 * They drift apart by every second any earlier card waited: in one session a
 * card left for 529 s put every later answer about 9 minutes too early.
 *
 * The rows themselves say when each card was up (label "probe"), so that is
 * what places a probe. */
const CARD_GAP_S = 30;        // cards are minutes apart; their rows about 1 s
const CARD_TOLERANCE_S = 5;   // background tabs sample at about 1 Hz

export function cardSpans(rows) {
  const spans = [];
  for (const row of rows) {
    if (row.label !== PROVENANCE.PROBE) continue;
    const at = num(row.elapsed);
    const last = spans[spans.length - 1];
    if (last && at - last.end <= CARD_GAP_S) last.end = at;
    else spans.push({ start: at, end: at });
  }
  return spans;
}

/* Move each answered probe onto the row clock. A card is matched in order and
 * only if it stayed up about as long as the answer took; a probe with no
 * matching card is dropped rather than guessed. With no probe rows at all
 * there is nothing to match against, and `elapsed` is used as it stands. */
export function placeProbes(answered, spans) {
  if (!spans.length) return answered;
  const ordered = [...answered].sort(
    (a, b) => num(a.probe_index ?? a.elapsed) - num(b.probe_index ?? b.elapsed));
  const placed = [];
  let next = 0;
  for (const probe of ordered) {
    const latency = num(probe.latency_ms) / 1000;
    for (let i = next; i < spans.length; i += 1) {
      const { start, end } = spans[i];
      // Never before the task clock says it could have been.
      if (start < num(probe.elapsed) - CARD_TOLERANCE_S) continue;
      if (Number.isFinite(latency) && Math.abs(end - start - latency) > CARD_TOLERANCE_S) continue;
      placed.push({ ...probe, elapsed: start });
      next = i + 1;
      break;
    }
  }
  return placed;
}

/* rows:   feature rows, each { elapsed, label, ...the 12 features }
 * probes: [{ probe_index, elapsed, response }], unanswered -> response null
 *
 * Returns { rows, counts }. `rows` are shallow copies with `label` replaced by
 * the derived verdict, already filtered to only the labelled ones - exactly
 * what /api/export?kind=training emits, in the same 14 columns
 * session_logger.py:18 writes. `counts` is for diagnostics; never put it in
 * the CSV, or the byte-compatibility with the desktop writer dies.
 */
export function deriveLabels(rows, probes, options = {}) {
  const windowSeconds = options.windowSeconds ?? DEFAULT_WINDOW_SECONDS;
  const taskRelated = options.taskRelated ?? TASK_RELATED.DROP;
  const maxLatency = options.maxLatencySeconds ?? DEFAULT_MAX_LATENCY_SECONDS;

  let staleProbes = 0;
  const spans = cardSpans(rows);
  const withAnswer = (probes || [])
    .filter((p) => p && p.response)
    .map((p) => ({ ...p, elapsed: num(p.elapsed) }));
  const answered = placeProbes(withAnswer, spans)
    /* A probe noticed late describes a different moment from the one it
     * labels - see DEFAULT_MAX_LATENCY_SECONDS. Dropping it here rather than
     * in probeForRow matters: probeForRow does not fall through to a later
     * probe, so a stale probe left in the list would block every row behind
     * it from reaching the next good one. Removing it first lets those rows
     * find a probe that can actually speak for them.
     *
     * A missing latency_ms (an older export) is kept rather than guessed at. */
    .filter((p) => {
      const ms = num(p.latency_ms);
      if (!Number.isFinite(ms)) return true;
      if (ms / 1000 <= maxLatency) return true;
      staleProbes += 1;
      return false;
    })
    .sort((a, b) => a.elapsed - b.elapsed);

  const counts = {
    total: rows.length,
    labelled: 0,
    focused: 0,
    distracted: 0,
    skipped_not_task: 0,
    skipped_no_probe: 0,
    skipped_ambiguous: 0,
    // Probes thrown away for being answered too late, and the rows that
    // consequently have nothing to label them. Worth reading: a session where
    // this is most of the probes collected no usable labels at all.
    stale_probes: staleProbes,
  };

  const out = [];
  for (const row of rows) {
    // A second ticker can write "task" rows while a card is still up.
    const at = num(row.elapsed);
    if (row.label !== PROVENANCE.TASK
        || spans.some((s) => at >= s.start && at <= s.end)) {
      counts.skipped_not_task += 1;
      continue;
    }

    const probe = probeForRow(num(row.elapsed), answered, windowSeconds);
    if (!probe) {
      counts.skipped_no_probe += 1;
      continue;
    }

    const verdict = mapProbe(probe.response, taskRelated);
    if (!verdict) {
      counts.skipped_ambiguous += 1;
      continue;
    }

    counts.labelled += 1;
    counts[verdict] += 1;
    out.push({ ...row, label: verdict });
  }

  return { rows: out, counts };
}
