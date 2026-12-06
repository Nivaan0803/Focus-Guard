/* A probe answered minutes late must not label the window it fired over.
 *
 * The 2026-11-29 pilot fired a probe at 296 s and got the answer at 566 s -
 * the participant was working elsewhere and never saw the card. The answer
 * described their attention at 566 s; the code applied it to 281-296 s.
 * These runs drive the real deriveLabels over that exact shape. */
import { fileURLToPath } from "url";
import { pathToFileURL } from "url";
import path from "path";

const WEB = fileURLToPath(new URL("../web", import.meta.url));
const L = await import(pathToFileURL(path.join(WEB, "lib/labels.js")).href);

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};

// One row per second of a 600 s session, all task provenance.
const rows = Array.from({ length: 600 }, (_, i) => ({
  elapsed: i, label: "task", head_yaw: i,
}));

// --- 1. the pilot, exactly as recorded ---
const pilot = [{ probe_index: 0, elapsed: 296.06, response: "mind_wandering",
                 latency_ms: 270048 }];
/* windowSeconds is pinned in every call below. The DEFAULT moved from 15 s
 * to 60 s on 2026-12-01 and these assertions are about the staleness rule,
 * not about what the default happens to be - that is checked on its own at
 * the end, where a change to it is supposed to fail. */
const W = { windowSeconds: 15 };
let r = L.deriveLabels(rows, pilot, W);
console.log("the pilot's single probe (answered 270 s late):");
console.log("  ", JSON.stringify(r.counts));
t("pilot: nothing is labelled from it", r.rows.length === 0, r.rows.length, 0);
t("pilot: counted as stale", r.counts.stale_probes === 1, r.counts.stale_probes, 1);

// ...and what the old behaviour did, reproduced by lifting the cap.
const before = L.deriveLabels(rows, pilot, { ...W, maxLatencySeconds: Infinity });
t("pilot: the old rule DID label the window from it",
  before.rows.length === 15, before.rows.length, 15);
t("pilot: and labelled them distracted",
  before.rows.every((x) => x.label === "distracted"), "mixed", "all distracted");
t("pilot: those rows were 282-296 s, not the 566 s being reported on",
  Math.min(...before.rows.map((x) => x.elapsed)) === 282
  && Math.max(...before.rows.map((x) => x.elapsed)) === 296,
  [Math.min(...before.rows.map((x) => x.elapsed)),
   Math.max(...before.rows.map((x) => x.elapsed))], [282, 296]);

// --- 2. a prompt answer is untouched ---
r = L.deriveLabels(rows, [{ probe_index: 0, elapsed: 300, response: "on_task",
                            latency_ms: 2400 }], W);
t("prompt answer: labels its window", r.rows.length === 16, r.rows.length, 16);
t("prompt answer: focused", r.counts.focused === 16, r.counts.focused, 16);
t("prompt answer: not stale", r.counts.stale_probes === 0, r.counts.stale_probes, 0);

// --- 3. THE ONE THAT MATTERS: a stale probe must not block a good later one.
// probeForRow deliberately does not fall through, so a stale probe left in
// the list would starve every row behind it. ---
const mixed = [
  { probe_index: 0, elapsed: 300, response: "mind_wandering", latency_ms: 300000 },
  { probe_index: 1, elapsed: 500, response: "on_task", latency_ms: 3000 },
];
r = L.deriveLabels(rows, mixed, W);
t("mixed: the good probe still labels its window", r.counts.labelled === 16,
  r.counts.labelled, 16);
t("mixed: those rows are the later probe's, 485-500 s",
  Math.min(...r.rows.map((x) => x.elapsed)) === 485
  && Math.max(...r.rows.map((x) => x.elapsed)) === 500,
  [Math.min(...r.rows.map((x) => x.elapsed)),
   Math.max(...r.rows.map((x) => x.elapsed))], [485, 500]);
t("mixed: one stale", r.counts.stale_probes === 1, r.counts.stale_probes, 1);
t("mixed: nothing labelled around the stale probe",
  r.rows.every((x) => x.elapsed > 400), "a row near 300s survived", "all > 400");

// --- 4. right on the boundary ---
const CAP = L.DEFAULT_MAX_LATENCY_SECONDS * 1000;
const atCap = L.deriveLabels(rows, [{ probe_index: 0, elapsed: 300,
  response: "on_task", latency_ms: CAP }], W);
t("a latency exactly at the cutoff is kept", atCap.counts.stale_probes === 0 && atCap.counts.labelled > 0,
  atCap.counts, "kept");
const overCap = L.deriveLabels(rows, [{ probe_index: 0, elapsed: 300,
  response: "on_task", latency_ms: CAP + 100 }], W);
t("a latency just over the cutoff is dropped", overCap.counts.stale_probes === 1 && overCap.counts.labelled === 0,
  overCap.counts, "dropped");

// --- 5. an older export with no latency column must not lose its labels ---
r = L.deriveLabels(rows, [{ probe_index: 0, elapsed: 300, response: "on_task" }], W);
t("no latency_ms: kept rather than guessed at", r.counts.labelled === 16,
  r.counts.labelled, 16);
t("no latency_ms: not counted stale", r.counts.stale_probes === 0,
  r.counts.stale_probes, 0);

// --- 6. an unanswered probe is still not stale, it is just unanswered ---
r = L.deriveLabels(rows, [{ probe_index: 0, elapsed: 300, response: null,
                            latency_ms: 9999999 }], W);
t("unanswered: no labels", r.counts.labelled === 0, r.counts.labelled, 0);
t("unanswered: not blamed on latency", r.counts.stale_probes === 0,
  r.counts.stale_probes, 0);

// --- 7. the defaults themselves. Both were widened on 2026-12-01 to raise
// the label yield, which was 1.1% of rows. Both trade accuracy for volume,
// so a silent drift in either is exactly what should be caught here. ---
console.log(`
defaults: window ${L.DEFAULT_WINDOW_SECONDS}s, `
          + `stale cutoff ${L.DEFAULT_MAX_LATENCY_SECONDS}s`);
t("default window is 60 s", L.DEFAULT_WINDOW_SECONDS === 60,
  L.DEFAULT_WINDOW_SECONDS, 60);
t("default stale cutoff is 180 s", L.DEFAULT_MAX_LATENCY_SECONDS === 180,
  L.DEFAULT_MAX_LATENCY_SECONDS, 180);

// With the shipped defaults, the pilot's 144 s probe now survives and its
// 270 s probe still does not.
const shipped = L.deriveLabels(rows,
  [{ probe_index: 0, elapsed: 300, response: "mind_wandering", latency_ms: 144103 }]);
t("the 144 s pilot probe now yields labels", shipped.counts.labelled === 61,
  shipped.counts.labelled, 61);
t("and it is 4x what the old 15 s window gave", shipped.counts.labelled > 4 * 15,
  shipped.counts.labelled, ">60");
const stillStale = L.deriveLabels(rows,
  [{ probe_index: 0, elapsed: 300, response: "mind_wandering", latency_ms: 270048 }]);
t("the 270 s probe is still discarded", stillStale.counts.stale_probes === 1,
  stillStale.counts.stale_probes, 1);

console.log("");
console.log(fail === 0 ? `STALE PROBES: all ${pass} checks pass`
                       : `STALE PROBES: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
