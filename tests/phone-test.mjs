/* Does the phone signal mean anything?
 *
 * phone_present was written as 1 whenever the EfficientDet detector returned
 * any box at all, at a score threshold of 0.20. The data shows what that
 * cost: across two own-work sessions, ten detections, of which six lasted
 * 0.26-0.63 s - one or two detector samples, about a third of a second
 * each. A phone in frame for a quarter of a second is a dark rectangle
 * catching a low threshold, not somebody checking their phone. And the
 * heuristic tree treats a phone as its STRONGEST evidence, rule 1 at
 * confidence 0.90, higher than any other.
 *
 * This drives the real debounce transcribed from study/flow.js, over both
 * the shapes the collected data actually contains.
 */
import { readFileSync } from "fs";
import { fileURLToPath, pathToFileURL } from "url";
import path from "path";

const WEB = fileURLToPath(new URL("../web", import.meta.url));
const src = readFileSync(`${WEB}/study/flow.js`, "utf8");
const V = await import(pathToFileURL(path.join(WEB, "lib/vision.js")).href);

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};

console.log(`  detector floor ${V.PHONE_SCORE_THRESHOLD}, presence needs `
  + `${V.PHONE_PRESENT_THRESHOLD} for ${V.PHONE_RISE_SAMPLES} samples `
  + `(clears after ${V.PHONE_FALL_SAMPLES})\n`);

t("the detector floor is below the presence threshold",
  V.PHONE_SCORE_THRESHOLD < V.PHONE_PRESENT_THRESHOLD,
  [V.PHONE_SCORE_THRESHOLD, V.PHONE_PRESENT_THRESHOLD], "floor < presence");
t("rising is stricter than nothing", V.PHONE_RISE_SAMPLES >= 2, V.PHONE_RISE_SAMPLES, ">=2");
t("falling is not stricter than rising",
  V.PHONE_FALL_SAMPLES >= V.PHONE_RISE_SAMPLES,
  [V.PHONE_RISE_SAMPLES, V.PHONE_FALL_SAMPLES], "fall >= rise");

/* The debounce, transcribed from the Detector's tick. */
function run(scores) {
  let lastPhone = 0, agreeing = 0;
  const out = [];
  for (const s of scores) {
    const wants = s >= V.PHONE_PRESENT_THRESHOLD ? 1 : 0;
    if (wants === lastPhone) agreeing = 0;
    else {
      agreeing += 1;
      const needed = wants === 1 ? V.PHONE_RISE_SAMPLES : V.PHONE_FALL_SAMPLES;
      if (agreeing >= needed) { lastPhone = wants; agreeing = 0; }
    }
    out.push(lastPhone);
  }
  return out;
}
const SAMPLE_S = 0.36;   // PHONE_EVERY=4 at TICK_MS=90

// ---------- 1. the flickers actually recorded ----------
/* One sample over the line, then gone. Six of the ten detections in the
 * data had exactly this shape. */
let r = run([0.0, 0.0, 0.62, 0.0, 0.0, 0.0]);
console.log("  one high sample (a 0.36 s flicker):", JSON.stringify(r));
t("a single sample does not create a phone", r.every((x) => x === 0), r, "all 0");

r = run([0.0, 0.52, 0.0, 0.55, 0.0, 0.51, 0.0]);
console.log("  alternating high/low (noise):     ", JSON.stringify(r));
t("alternating noise does not create a phone", r.every((x) => x === 0), r, "all 0");

// ---------- 2. a phone that is really there ----------
r = run([0.0, 0.0, 0.7, 0.8, 0.75, 0.9, 0.0, 0.0, 0.0, 0.0]);
console.log("  four sustained samples:           ", JSON.stringify(r));
t("a sustained phone IS detected", r.includes(1), r, "contains 1");
t("...after the rise delay, not instantly",
  r.indexOf(1) === 2 + V.PHONE_RISE_SAMPLES - 1, r.indexOf(1), 2 + V.PHONE_RISE_SAMPLES - 1);
t("...and clears once it is gone", r[r.length - 1] === 0, r[r.length - 1], 0);

// A single missed frame mid-pickup must not drop the verdict.
r = run([0.8, 0.8, 0.8, 0.1, 0.8, 0.8, 0.8]);
console.log("  one missed frame mid-pickup:      ", JSON.stringify(r));
t("one bad frame does not end a real detection",
  r[4] === 1 && r[3] === 1, [r[3], r[4]], [1, 1]);

// ---------- 3. the threshold does its job ----------
r = run([0.3, 0.3, 0.3, 0.3, 0.3, 0.3]);
t("scores under the presence threshold never count",
  r.every((x) => x === 0), r, "all 0");
t("...even though the detector reported them",
  0.3 > V.PHONE_SCORE_THRESHOLD, 0.3, `> ${V.PHONE_SCORE_THRESHOLD}`);

// ---------- 4. the recorded data, replayed ----------
/* What the six short detections would produce now. Each was one or two
 * samples; the longest was 3.0 s, about eight samples. */
const observed = [
  { label: "0.26 s burst", samples: 1 },
  { label: "0.28 s burst", samples: 1 },
  { label: "0.62 s burst", samples: 2 },
  { label: "0.63 s burst", samples: 2 },
  { label: "3.0 s burst", samples: 8 },
];
console.log("");
for (const o of observed) {
  const scores = [0, 0, ...Array(o.samples).fill(0.6), 0, 0, 0, 0];
  const got = run(scores);
  const kept = got.some((x) => x === 1);
  console.log(`  ${o.label.padEnd(14)} ${o.samples} sample(s)  -> ${kept ? "KEPT" : "filtered out"}`);
  if (o.samples <= 1) {
    t(`${o.label} is filtered out`, !kept, kept, false);
  } else if (o.samples >= 8) {
    t(`${o.label} is kept`, kept, kept, true);
  } else {
    // Two samples is about 0.7 s, which the rise threshold deliberately
    // excludes: see PHONE_RISE_SAMPLES.
    t(`${o.label} is filtered out`, !kept, kept, false);
  }
}

// ---------- 5. the score is recorded, not just the verdict ----------
t("the raw score is kept on the feature row", /phone_score: this\.lastPhoneScore/.test(src));
t("the score comes from the detection, not the box count",
  /top\.categories\[0\]\.score/.test(src));
t("the old any-detection-counts rule is gone",
  !/detections\.length \? 1 : 0/.test(src),
  "detections.length ? 1 : 0 still present", "removed");
t("no detection records 0, not null", /\? Number\(top\.categories\[0\]\.score\)\s*\n?\s*: 0;/.test(src));

const exp = readFileSync(`${WEB}/api/export.js`, "utf8");
t("the raw export carries the score", /const RAW_COLUMNS = \[[^\]]*\.\.\.FEATURE_COLUMNS, "phone_score"\]/.test(exp));
/* The training CSV must keep exactly the 14 columns session_logger.py:18
 * writes, or train_model.py can no longer read desktop and browser data
 * alike. Checked on the send() that emits it, not by where RAW_COLUMNS
 * happens to appear in the file - the first version of this assertion did
 * the latter and passed for the wrong reason. */
t("the training export keeps the byte-compatible 14 columns",
  /send\(res, "training\.csv", csv\(FEATURE_COLUMNS, out\)\)/.test(exp),
  (exp.match(/send\(res, "training\.csv"[^)]*\)[^;]*/) || ["not found"])[0],
  'csv(FEATURE_COLUMNS, out)');
t("a missing score exports blank, not zero",
  /phone_score = r\.phone_score === null \|\| r\.phone_score === undefined/.test(exp));

// ---------- 6. a dead detector is visible ----------
t("a phone model that will not load does not kill the session",
  /vision\.createPhoneDetector\(\)\.catch\(\(\) => null\)/.test(src));
t("...and is recorded", /this\.phoneDetectorOk = false/.test(src));
t("a detector that throws every frame is counted", /this\.phoneFailures \+= 1/.test(src));
t("...and judged at the end",
  /phoneRuns > 10 && detector\.phoneFailures === detector\.phoneRuns/.test(src));
t("the tick skips the detector when it is absent", /if \(this\.phone && this\.tickCount % PHONE_EVERY/.test(src));

const submit = readFileSync(`${WEB}/api/submit.js`, "utf8");
t("the server stores the score", /const ROW_NUMBERS = \[[^\]]*"phone_score"/.test(readFileSync(`${WEB}/api/submit.js`, "utf8")));
t("phone_detector_ok latches false", /phone_detector_ok = sessions\.phone_detector_ok AND/.test(submit));

console.log("");
console.log(fail === 0 ? `PHONE DETECTION: all ${pass} checks pass`
                       : `PHONE DETECTION: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
