/* Cued test: the participant is told what to do, so the right answer is known.
 *
 * Acted behaviour, so it says what a camera can SEE, not how well it detects
 * real lapses. Never mix these rows with the thought-probe data. The name and
 * measurements are uploaded at the end; if that fails, a CSV can be downloaded. */
import * as vision from "../lib/vision.js";
import { cameraFeatures, poseFromMatrix, irisPosition } from "../lib/features.js";
import { Calibration } from "../lib/calibrate.js";
import { beep, unlock } from "../lib/beep.js";

const TRIAL_S = 15, READY_S = 6, REPEATS = 2, TICK_MS = 90;
const CUES = [
  { id: "read", expected: "focused", title: "Read the screen", how: "Read the words below." },
  { id: "notes", expected: "focused", title: "Write notes", how: "Write anything on your paper." },
  { id: "phone", expected: "distracted", title: "Use your phone", how: "Pick it up. Use it like normal." },
  { id: "talk", expected: "distracted", title: "Talk to someone", how: "Turn and chat with your friend." },
  { id: "leave", expected: "distracted", title: "Leave your seat", how: "Step out of view. Come back at the beep." },
];
const FIELDS = ["participant", "trial", "cue", "expected", "elapsed", "calibrated",
  "face_visible", "head_pitch", "head_yaw", "iris_delta", "eye_openness", "phone_present", "phone_score"];

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now() / 1000;
const rows = [];
let consent = null;          // how this sitting was agreed to
const calibration = new Calibration();
let face, phone, stream, timer, current = null, frame = 0, stopped = false;
let phonePresent = 0, phoneScore = 0, agreeing = 0, interrupted = false;

/* Two rounds of all five cues, shuffled, never the same cue twice running. */
function order() {
  const out = [];
  for (let r = 0; r < REPEATS; r++) {
    let round;
    do {
      round = [...CUES];
      for (let i = round.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [round[i], round[j]] = [round[j], round[i]];
      }
    } while (out.length && round[0] === out[out.length - 1]);
    out.push(...round);
  }
  return out;
}

/* The same threshold and debounce as the study (web/study/flow.js). */
function readPhone(work, stamp) {
  try {
    const top = phone.detectForVideo(work, stamp)?.detections?.[0];
    phoneScore = Number(top?.categories?.[0]?.score) || 0;
  } catch { return; /* a dropped frame */ }
  const wants = phoneScore >= vision.PHONE_PRESENT_THRESHOLD ? 1 : 0;
  if (wants === phonePresent) { agreeing = 0; return; }
  if (++agreeing >= (wants ? vision.PHONE_RISE_SAMPLES : vision.PHONE_FALL_SAMPLES)) {
    phonePresent = wants;
    agreeing = 0;
  }
}

function tick() {
  if (stream.getVideoTracks()[0]?.readyState !== "live") { cameraLost(); return; }
  const work = $("work");
  if (!vision.mirrorToCanvas($("cam"), work)) return;
  const stamp = Math.round(now() * 1000);
  let landmarks = null, matrix = null;
  try {
    const found = face.detectForVideo(work, stamp);
    landmarks = found?.faceLandmarks?.[0] ?? null;
    matrix = found?.facialTransformationMatrixes?.[0]?.data ?? null;
  } catch { /* a dropped frame */ }
  if (frame++ % 4 === 0) readPhone(work, stamp);
  let cam = { face_visible: 0, calibrated: calibration.calibrated ? 1 : 0,
              head_pitch: 0, head_yaw: 0, iris_delta: 0, eye_openness: 0 };
  if (landmarks) {
    calibration.advance(poseFromMatrix(matrix), irisPosition(landmarks));
    cam = cameraFeatures({ landmarks, matrix, calibration }).features;
  } else {
    calibration.advance(null, null);
  }
  if (current) {
    rows.push({ ...current.info, elapsed: (now() - current.start).toFixed(2), ...cam,
                phone_present: phonePresent, phone_score: phoneScore.toFixed(2) });
  }
}

async function countdown(seconds) {
  const end = now() + seconds;
  while (now() < end) {
    if (stopped) await new Promise(() => {});   // nothing more happens
    $("count").textContent = Math.ceil(end - now());
    await wait(200);
  }
}

function cameraLost() {
  clearInterval(timer);
  stopped = true;
  current = null;
  $("cue").textContent = "The camera stopped";
  $("how").textContent = "This session cannot be used. Reload the page and start again.";
  $("bar").classList.add("hidden");
  $("count").textContent = "";
  $("step").textContent = "";
  $("read").classList.add("hidden");
}

const unsentId = `UNSENT${Math.floor(Math.random() * 100000)}`;   // two such files never clash
function download() {
  const lines = [FIELDS.join(","),
    ...rows.map((r) => FIELDS.map((f) => (f === "participant" ? unsentId : r[f])).join(","))];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `cued_${unsentId}.csv`;
  a.click();
}

const payload = (name, session) => JSON.stringify({ name, session, consent,
  rows: rows.map((r) => Object.fromEntries(FIELDS.slice(1).map((f) =>
    [f, f === "cue" || f === "expected" ? r[f] : Number(r[f])]))) });

const post = (body) => fetch("/api/cued", {
  method: "POST", headers: { "Content-Type": "application/json" }, body,
  signal: AbortSignal.timeout(30000),
});

async function upload(name, session) {
  $("retry").classList.add("hidden");
  $("save").classList.add("hidden");
  $("cue").textContent = "Sending…";
  $("how").textContent = "Keep this page open.";
  try {
    const res = await post(payload(name, session));
    const { code } = res.ok ? await res.json() : {};
    if (!code) throw new Error("upload failed");
    removeEventListener("beforeunload", warn);
    $("cue").textContent = "All done.";
    $("how").textContent = `You are ${code}. Nothing to send — your results went to Nivaan.`;
  } catch {
    $("cue").textContent = "Could not send";
    $("how").textContent =
      "Try again. If it still fails, download the file and email this file to nivaandebnath@gmail.com";
    $("retry").classList.remove("hidden");
    $("save").classList.remove("hidden");
  }
}

async function run(name) {
  const session = crypto.randomUUID();   // one per sitting
  $("cue").textContent = "Look at the middle of the screen";
  $("how").textContent = "Sit comfortably. Setting up.";
  do {
    calibration.request(10);
    await countdown(11);
    if (!calibration.calibrated) {
      $("how").textContent = "Can't see your face. Find some light. Trying again.";
    }
  } while (!calibration.calibrated);

  const trials = order();
  for (let i = 0; i < trials.length; i++) {
    const cue = trials[i];
    $("bar").value = i;
    $("step").textContent = `${i + 1} of ${trials.length}. Get ready`;
    $("cue").textContent = `Next: ${cue.title}`;
    $("how").textContent = cue.how;
    $("read").classList.add("hidden");
    await countdown(READY_S);
    beep();
    interrupted = document.hidden;
    const before = rows.length;
    $("cue").textContent = cue.title;
    $("step").textContent = `${i + 1} of ${trials.length}. Go!`;
    $("read").classList.toggle("hidden", cue.id !== "read");
    current = { start: now(), info: { trial: i + 1, cue: cue.id, expected: cue.expected } };
    await countdown(TRIAL_S);
    current = null;
    beep();
    if (interrupted) {            // a hidden page samples too slowly: do it again
      rows.length = before;
      $("how").textContent = "Keep this page open. Let's redo that one.";
      await countdown(3);
      i--;
    } else {
      // saved as we go, so someone who stops early still counts
      post(payload(name, session)).catch(() => {});
    }
  }
  clearInterval(timer);
  $("bar").value = trials.length;
  $("step").textContent = "";
  $("read").classList.add("hidden");
  $("count").textContent = "";
  vision.closeCamera(stream);
  $("retry").onclick = () => upload(name, session);
  $("save").onclick = download;
  upload(name, session);
}

const warn = (e) => e.preventDefault();   // leaving loses the whole session
addEventListener("visibilitychange", () => { if (document.hidden) interrupted = true; });

const picked = (group) => document.querySelector(`input[name=${group}]:checked`)?.value;

/* Returns what to record, or null after saying what is missing. */
function readConsent(name) {
  const no = (text) => { $("err").textContent = text; return null; };
  if (!picked("paper")) return no("Answer: did you already sign the paper form?");
  if (picked("paper") === "yes") return { paper: true };
  if (!picked("age")) return no("Choose your age group.");
  if (!$("agree").checked) return no("Tick the box to agree.");
  if (picked("age") === "adult") return { paper: false, adult: true };
  const parent = $("parent").value.trim().replace(/\s+/g, " ");
  if (!parent.includes(" ") || parent.toLowerCase() === name.toLowerCase()) {
    return no("A parent needs to type their own first and last name.");
  }
  if (!$("parent-ok").checked) return no("A parent needs to tick their box.");
  return { paper: false, adult: false, parent };
}

addEventListener("change", () => {
  $("sign").classList.toggle("hidden", picked("paper") !== "no");
  $("parent-box").classList.toggle("hidden", picked("age") !== "minor");
});

$("start").addEventListener("click", async () => {
  const name = $("name").value.trim().replace(/\s+/g, " ");
  if (!name.includes(" ")) { $("err").textContent = "Enter your first and last name."; return; }
  consent = readConsent(name);
  if (!consent) return;
  unlock();
  $("start").disabled = true;
  $("err").textContent = "Loading…";
  try {
    stream = await vision.openCamera($("cam"));
    [face, phone] = await Promise.all([vision.createFaceLandmarker(), vision.createPhoneDetector()]);
  } catch (e) {
    $("err").textContent = e.message;
    $("start").disabled = false;
    return;
  }
  $("intro").classList.add("hidden");
  $("live").classList.remove("hidden");
  timer = setInterval(tick, TICK_MS);
  addEventListener("beforeunload", warn);
  run(name);
});
