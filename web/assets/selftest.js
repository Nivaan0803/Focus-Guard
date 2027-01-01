/* Self-test: the researcher acts the cues in a chosen condition.
 *
 * Nothing is uploaded or stored; the measurements download as a CSV that
 * selftest.py scores. It saves what the decision tree needs (lighting and where
 * the phone is), which the cued test does not. */
import * as vision from "../lib/vision.js";
import { cameraFeatures, poseFromMatrix, irisPosition } from "../lib/features.js";
import { Calibration } from "../lib/calibrate.js";
import { measureLight } from "../lib/decisiontree.js";
import { beep, unlock } from "../lib/beep.js";

const TRIAL_S = 15, READY_S = 6, REPEATS = 4, TICK_MS = 90;
const CUES = [
  { id: "read", expected: "focused", title: "Read the screen", how: "Read the words below." },
  { id: "notes", expected: "focused", title: "Write notes", how: "Write anything on your paper." },
  { id: "phone", expected: "distracted", title: "Use your phone", how: "Pick it up. Use it like normal." },
  { id: "talk", expected: "distracted", title: "Pretend to chat", how: "Turn to your side and talk, as if someone is there." },
  { id: "leave", expected: "distracted", title: "Leave your seat", how: "Step out of view. Come back at the beep." },
];
const FIELDS = ["condition", "trial", "cue", "expected", "elapsed", "time", "calibrated",
  "face_visible", "head_pitch", "head_yaw", "iris_delta", "eye_openness", "phone_present",
  "phone_score", "phone_y", "light_mean", "light_white"];

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now() / 1000;
const rows = [];
const calibration = new Calibration();
let face, phone, stream, timer, current = null, frame = 0, stopped = false, fileName = "";
let phonePresent = 0, phoneScore = 0, phoneY = 1, agreeing = 0, interrupted = false;

const thumb = document.createElement("canvas");
thumb.width = 32;
thumb.height = 18;
const thumbContext = thumb.getContext("2d", { willReadFrequently: true });

/* Four rounds of all five cues, shuffled, never the same cue twice running. */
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

/* phone_present uses the study's threshold and debounce; score and height are raw. */
function readPhone(work, stamp) {
  try {
    const top = phone.detectForVideo(work, stamp)?.detections?.[0];
    phoneScore = Number(top?.categories?.[0]?.score) || 0;
    const box = top?.boundingBox;
    phoneY = box && phoneScore >= vision.PHONE_PRESENT_THRESHOLD
      ? (box.originY + box.height / 2) / work.height : 1;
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
  const time = now();
  const stamp = Math.round(time * 1000);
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
  if (!current) return;
  thumbContext.drawImage(work, 0, 0, thumb.width, thumb.height);
  const light = measureLight(thumbContext.getImageData(0, 0, thumb.width, thumb.height).data);
  rows.push({ ...current.info, elapsed: (time - current.start).toFixed(2), time: time.toFixed(2),
              ...cam, phone_present: phonePresent, phone_score: phoneScore.toFixed(2),
              phone_y: phoneY.toFixed(2), light_mean: light.mean.toFixed(1),
              light_white: light.white.toFixed(3) });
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
  $("how").textContent = "Reload the page and do this run again.";
  $("bar").classList.add("hidden");
  $("count").textContent = "";
  $("step").textContent = "";
  $("read").classList.add("hidden");
}

function download() {
  const lines = [FIELDS.join(","), ...rows.map((r) => FIELDS.map((f) => r[f]).join(","))];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = fileName;
  a.click();
}

async function run(condition) {
  $("cue").textContent = "Look at the middle of the screen";
  $("how").textContent = "Sit comfortably. Setting up.";
  do {
    calibration.request(10);
    await countdown(11);
    if (!calibration.calibrated) {
      $("how").textContent = "Can't see your face. Add a little light. Trying again.";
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
    current = { start: now(), info: { condition, trial: i + 1, cue: cue.id, expected: cue.expected } };
    await countdown(TRIAL_S);
    current = null;
    beep();
    if (interrupted) {            // a hidden page samples too slowly: do it again
      rows.length = before;
      $("how").textContent = "Keep this page open. Let's redo that one.";
      await countdown(3);
      i--;
    }
  }
  clearInterval(timer);
  vision.closeCamera(stream);
  removeEventListener("beforeunload", warn);
  $("bar").value = trials.length;
  $("step").textContent = "";
  $("read").classList.add("hidden");
  $("count").textContent = "";
  $("cue").textContent = "Run finished.";
  $("how").textContent = `Saved to your Downloads folder: ${fileName}`;
  $("save").classList.remove("hidden");
  $("again").classList.remove("hidden");
  download();
}

const warn = (e) => e.preventDefault();   // leaving loses the run
addEventListener("visibilitychange", () => { if (document.hidden) interrupted = true; });
$("save").addEventListener("click", download);
$("again").addEventListener("click", () => location.reload());

$("start").addEventListener("click", async () => {
  const condition = $("condition").value;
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
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  fileName = `selftest_${condition}_${stamp}.csv`;
  $("intro").classList.add("hidden");
  $("live").classList.remove("hidden");
  timer = setInterval(tick, TICK_MS);
  addEventListener("beforeunload", warn);
  run(condition);
});
