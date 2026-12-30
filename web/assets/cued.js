/* Cued test: the participant is told what to do, so the right answer is known.
 *
 * Acted behaviour, so it says what a camera can SEE, not how well it detects
 * real lapses. Never mix these rows with the thought-probe data. Nothing is
 * uploaded: one CSV downloads to this computer. */
import * as vision from "../lib/vision.js";
import { cameraFeatures, poseFromMatrix, irisPosition } from "../lib/features.js";
import { Calibration } from "../lib/calibrate.js";
import { beep, unlock } from "../lib/beep.js";

const TRIAL_S = 20, READY_S = 4, REPEATS = 3, TICK_MS = 90;
const CUES = [
  { id: "read", expected: "focused", title: "Read the screen", how: "Read the text below." },
  { id: "notes", expected: "focused", title: "Write notes", how: "Copy a few sentences onto paper." },
  { id: "phone", expected: "distracted", title: "Use your phone", how: "Pick it up and use it as you normally would." },
  { id: "talk", expected: "distracted", title: "Talk to someone", how: "Turn to the person beside you and chat." },
  { id: "leave", expected: "distracted", title: "Leave your seat", how: "Get up and step out of view. Come back at the beep." },
];
const FIELDS = ["participant", "trial", "cue", "expected", "elapsed", "calibrated",
  "face_visible", "head_pitch", "head_yaw", "iris_delta", "eye_openness", "phone_present"];

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now() / 1000;
const rows = [];
const calibration = new Calibration();
let face, phone, stream, current = null, frame = 0, phonePresent = 0;

/* Three rounds of all five cues, shuffled, never the same cue twice running. */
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

function tick() {
  const work = $("work");
  if (!vision.mirrorToCanvas($("cam"), work)) return;
  const stamp = Math.round(now() * 1000);
  let landmarks = null, matrix = null;
  try {
    const found = face.detectForVideo(work, stamp);
    landmarks = found?.faceLandmarks?.[0] ?? null;
    matrix = found?.facialTransformationMatrixes?.[0]?.data ?? null;
  } catch { /* a dropped frame */ }
  if (frame++ % 4 === 0) {
    try { phonePresent = phone.detectForVideo(work, stamp)?.detections?.length ? 1 : 0; }
    catch { /* a dropped frame */ }
  }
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
                phone_present: phonePresent });
  }
}

async function countdown(seconds) {
  const end = now() + seconds;
  while (now() < end) {
    $("count").textContent = Math.ceil(end - now());
    await wait(200);
  }
}

function download(code) {
  const lines = [FIELDS.join(","), ...rows.map((r) => FIELDS.map((f) => r[f]).join(","))];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `cued_${code}.csv`;
  a.click();
}

async function run(code) {
  $("cue").textContent = "Look at the middle of the screen";
  $("how").textContent = "Sit as you normally would. Setting up.";
  do {
    calibration.request(10);
    await countdown(11);
  } while (!calibration.calibrated);

  const trials = order();
  for (let i = 0; i < trials.length; i++) {
    const cue = trials[i];
    $("step").textContent = `${i + 1} of ${trials.length}`;
    $("cue").textContent = `Next: ${cue.title}`;
    $("how").textContent = cue.how;
    $("read").classList.add("hidden");
    await countdown(READY_S);
    beep();
    $("cue").textContent = cue.title;
    $("read").classList.toggle("hidden", cue.id !== "read");
    current = { start: now(), info: { participant: code, trial: i + 1, cue: cue.id, expected: cue.expected } };
    await countdown(TRIAL_S);
    current = null;
    beep();
  }
  $("cue").textContent = "All done. Thank you.";
  $("how").textContent = `cued_${code}.csv has downloaded.`;
  $("read").classList.add("hidden");
  $("count").textContent = "";
  vision.closeCamera(stream);
  download(code);
  $("save").classList.remove("hidden");
  $("save").onclick = () => download(code);
}

$("start").addEventListener("click", async () => {
  const code = $("code").value.trim().toUpperCase();
  if (!/^[A-Z]{1,3}[0-9]{1,4}$/.test(code)) { $("err").textContent = "Enter a code such as C01."; return; }
  if (!$("ok").checked) { $("err").textContent = "Sign the consent form first, then tick the box."; return; }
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
  setInterval(tick, TICK_MS);
  run(code);
});
