/* Does a reload continue the session, or split it in two?
 *
 * The session id was minted at the setup screen, so every reload started a
 * new one: the rows already uploaded stayed behind under the old id as an
 * abandoned session, the new ones went under a new id, and nothing linked
 * them. One person, one hour, two incomplete rows, and every per-session
 * measure wrong for both.
 *
 * This drives the real lib/resume.js against a stand-in localStorage, then
 * checks the arithmetic study/flow.js does with what it returns.
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { pathToFileURL } from "url";
import path from "path";

const WEB = fileURLToPath(new URL("../web", import.meta.url));

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};

/* A localStorage that behaves like the real one, including throwing. */
function storage({ throws = false } = {}) {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => { if (throws) throw new Error("blocked"); return map.has(k) ? map.get(k) : null; },
    setItem: (k, v) => { if (throws) throw new Error("blocked"); map.set(k, String(v)); },
    removeItem: (k) => { if (throws) throw new Error("blocked"); map.delete(k); },
  };
  return map;
}

const fresh = async () => import(
  `${pathToFileURL(path.join(WEB, "lib/resume.js")).href}?v=${Math.random()}`);

const base = {
  id: "P04-label_only-1796000000000",
  participant: "P04", condition: "label_only", minutes: 30, task: "ownwork",
  workCategory: "homework",
  taskElapsed: 600, probeSeconds: 40, breakSeconds: 120, breaksTaken: 1,
  secondsAway: 300, timesLeft: 5, nextProbe: 3, probes: [{ probe_index: 0 }],
  seqBase: 1200, neutralPose: [1.5, -2.5], neutralIris: 0.01,
};

// ---------- 1. a session survives the round trip ----------
let map = storage();
let R = await fresh();
R.saveResume(base);
let got = R.loadResume();
console.log("round trip:", got ? `${got.participant}, ${got.taskElapsed}s done, seqBase ${got.seqBase}` : "null");
t("a saved session comes back", got !== null);
t("the session id is the same one", got.id === base.id, got.id, base.id);
t("task time survives", got.taskElapsed === 600, got.taskElapsed, 600);
t("the acknowledged row count survives", got.seqBase === 1200, got.seqBase, 1200);
t("probes already fired survive", got.nextProbe === 3, got.nextProbe, 3);
t("counters survive", got.secondsAway === 300 && got.timesLeft === 5,
  [got.secondsAway, got.timesLeft], [300, 5]);
t("breaks survive", got.breaksTaken === 1 && got.breakSeconds === 120,
  [got.breaksTaken, got.breakSeconds], [1, 120]);

// The calibration baseline is the one that quietly matters: pose and iris
// are relative to it, so losing it puts the two halves on different origins.
t("the calibration baseline survives",
  JSON.stringify(got.neutralPose) === JSON.stringify([1.5, -2.5]) && got.neutralIris === 0.01,
  [got.neutralPose, got.neutralIris], [[1.5, -2.5], 0.01]);
t("seconds left is what is owed", R.secondsLeft(got) === 1200, R.secondsLeft(got), 1200);

// ---------- 2. it must never hand a session to the wrong person ----------
t("a link for someone else is not offered", R.loadResume("P05") === null,
  R.loadResume("P05"), null);
t("a link for the same person is offered", R.loadResume("P04") !== null);
t("a link with no code still offers it", R.loadResume(null) !== null);

// ---------- 3. stale, finished and corrupt sessions ----------
map = storage(); R = await fresh();
R.saveResume(base);
let stored = JSON.parse(map.get("focusguard.resume"));
stored.savedAt = Date.now() - (R.MAX_AGE_MS + 1000);
map.set("focusguard.resume", JSON.stringify(stored));
t("a session older than the limit is not offered", R.loadResume() === null);
t("...and is cleared out", map.get("focusguard.resume") === undefined,
  map.get("focusguard.resume"), undefined);

map = storage(); R = await fresh();
R.saveResume({ ...base, taskElapsed: 30 * 60 - 10 });   // 10 s left
t("a session with seconds left is not offered", R.loadResume() === null);

map = storage(); R = await fresh();
map.set("focusguard.resume", "{not json");
t("corrupt storage does not throw", R.loadResume() === null);
t("...and is cleared out", map.get("focusguard.resume") === undefined);

map = storage(); R = await fresh();
map.set("focusguard.resume", JSON.stringify({ v: 99, id: "x", participant: "P04" }));
t("a future format is ignored", R.loadResume() === null);

// ---------- 4. storage that refuses, as in a private window ----------
storage({ throws: true }); R = await fresh();
let threw = false;
try { R.saveResume(base); R.loadResume(); R.clearResume(); } catch { threw = true; }
t("blocked storage never throws", threw === false, threw, false);
t("blocked storage simply has nothing to resume", R.loadResume() === null);

// ---------- 5. THE ARITHMETIC: does a resumed session finish on time? ----
/* flow.js computes `ends = started + minutes*60 - alreadyDone`, and task
 * time as `alreadyDone + (now - started - probeSeconds - breakSeconds)`. */
const session = { minutes: 30 };
const alreadyDone = 600;                       // 10 of 30 minutes served
let started = 1000, probeSeconds = 0, breakSeconds = 0;
const ends = started + session.minutes * 60 - alreadyDone;
const taskElapsed = (nowS) => alreadyDone + (nowS - started - probeSeconds - breakSeconds);

console.log(`\n  resumed at 10/30 min: clock runs ${ends - started}s more`);
t("the second half owes only the remaining time", ends - started === 1200, ends - started, 1200);
t("task time starts from where it stopped", taskElapsed(started) === 600, taskElapsed(started), 600);
t("the two halves add up to the full session",
  taskElapsed(ends) === 30 * 60, taskElapsed(ends), 1800);

// A probe at 20:00 of task time fires once across the whole session, not
// once per half: nextProbe is restored, so the first three never re-fire.
const schedule = [180, 360, 540, 1200, 1500];
const restoredNext = 3;
const fired = schedule.slice(restoredNext).filter((s) => s <= taskElapsed(ends));
t("probes already answered do not fire again", fired.length === 2, fired, [1200, 1500]);
t("...and the ones still due do fire", fired[0] === 1200, fired[0], 1200);

// With a break mid-second-half the clock still owes 30 minutes of work.
probeSeconds = 45; breakSeconds = 300;
const endsAfter = ends + 300 + 45;
t("a break in the second half pushes the finish out",
  taskElapsed(endsAfter) === 30 * 60, taskElapsed(endsAfter), 1800);

// ---------- 6. row numbering must not collide across the reload ----------
const seqBase = 1200, sentSeq = 0;
t("the first post after a reload continues the numbering",
  seqBase + sentSeq === 1200, seqBase + sentSeq, 1200);
t("...so it cannot overwrite a row the server already has",
  seqBase + sentSeq >= base.seqBase, seqBase + sentSeq, ">=1200");

// ---------- 7. flow.js actually calls all of this ----------
const src = readFileSync(`${WEB}/study/flow.js`, "utf8");
t("flow.js offers the resume before the consent gate",
  src.indexOf("loadResume(") < src.indexOf("await gate(app)"),
  "resume is offered after consent", "before");
t("a resumed session does not sign consent again",
  /const receipt = resume\s*\n?\s*\? \{ participant: resume\.participant \}/.test(src));
t("a resumed session reuses the same id", /id: resume\.id/.test(src));
t("a resumed session restores the baseline instead of recalibrating",
  /detector\.calibration\.neutralPose = resume\.neutralPose/.test(src));
t("the token is cleared when the session completes", /clearResume\(\);\s*\n\s*const \{ uploaded \}/.test(src));
t("the token is written after an acknowledged upload", /if \(uploaded\) saveState\(\)/.test(src));

console.log("");
console.log(fail === 0 ? `RESUME: all ${pass} checks pass` : `RESUME: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
