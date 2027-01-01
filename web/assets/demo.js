/* Booth demo: the live detector, read-only.
 *
 * Records nothing. There is deliberately no logging, no upload, and no storage
 * here, so a visitor trying the demo is not a research participant and needs no
 * consent form. If you ever add recording, this page must go behind the gate.
 */

import * as vision from "../lib/vision.js";
import { cameraFeatures, poseFromMatrix, irisPosition } from "../lib/features.js";
import { Calibration } from "../lib/calibrate.js";
import { DecisionTree, measureLight } from "../lib/decisiontree.js";
import { beep, unlock } from "../lib/beep.js";
import { createRecovery } from "../lib/recovery.js";
import { createRecap } from "../lib/recap.js";
import { createRefocus } from "../lib/refocus.js";

const $ = (id) => document.getElementById(id);
const TICK_MS = 90;

const camEl = $("cam");
const workCanvas = $("work");
const overlay = $("overlay");

/* What happens after a distraction. All of it lives in memory only. */
const BACK_SECONDS = 2;           // focused this long counts as "back"
const recap = createRecap($("recap"));
const recovery = createRecovery($("recovery"), {
  onFeedback: (agreed) => recap.feedback(agreed),
});
const refocus = createRefocus($("refocus"), {
  onStart: () => { state.episode = null; recovery.hide(); },
  onEnd: () => { state.tree.reset(); },
});
let episodes = 0;

/* One episode runs from the first "distracted" until focus has held again. */
function follow(t, banner, reason, since) {
  if (banner === "bad") {
    state.episode ??= { start: since, reason };
    state.episode.backSince = null;
    return;
  }
  const ep = state.episode;
  if (!ep) return;
  if (banner !== "good") { ep.backSince = null; return; }
  ep.backSince ??= t;
  if (t - ep.backSince < BACK_SECONDS) return;
  const done = { reason: ep.reason, seconds: Math.round(ep.backSince - ep.start) };
  state.episode = null;
  recap.addEpisode(done);
  recovery.show({ ...done, count: ++episodes });
  refocus.offer();
}

const state = {
  episode: null,
  stream: null, face: null, phone: null,
  calibration: new Calibration(),
  tree: new DecisionTree(),
  wasDistracted: false,
  timer: null,
  phoneBox: null,
};

const now = () => performance.now() / 1000;

/* A thumbnail is enough to judge brightness, and cheap to read every frame. */
const thumb = document.createElement("canvas");
thumb.width = 32;
thumb.height = 18;
const thumbContext = thumb.getContext("2d", { willReadFrequently: true });
function frameLight() {
  thumbContext.drawImage(workCanvas, 0, 0, thumb.width, thumb.height);
  return measureLight(thumbContext.getImageData(0, 0, thumb.width, thumb.height).data);
}

function drawOverlay(landmarks, box) {
  const w = workCanvas.width, h = workCanvas.height;
  if (!w || !h) return;
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = w;
    overlay.height = h;
  }
  const ctx = overlay.getContext("2d");
  ctx.clearRect(0, 0, w, h);

  if (landmarks) {
    // Every 12th point, matching the desktop preview's density.
    ctx.fillStyle = "rgba(114, 221, 145, .85)";
    for (let i = 0; i < landmarks.length; i += 12) {
      ctx.fillRect(landmarks[i].x * w - 1, landmarks[i].y * h - 1, 2.5, 2.5);
    }
  }
  if (box) {
    ctx.strokeStyle = "#e0574a";
    ctx.lineWidth = Math.max(2, w / 300);
    ctx.strokeRect(box.originX, box.originY, box.width, box.height);
    ctx.fillStyle = "#e0574a";
    ctx.font = `${Math.max(14, w / 40)}px system-ui, sans-serif`;
    ctx.fillText("PHONE DETECTED", box.originX, Math.max(18, box.originY - 6));
  }
}

function tick() {
  if (refocus.active) return;          // the reset is a pause, not a lapse
  if (!vision.mirrorToCanvas(camEl, workCanvas)) return;
  const t = now();
  const stamp = Math.round(t * 1000);

  let landmarks = null, matrix = null, box = null, phoneScore = 0;
  try {
    const fr = state.face.detectForVideo(workCanvas, stamp);
    if (fr && fr.faceLandmarks && fr.faceLandmarks.length) {
      landmarks = fr.faceLandmarks[0];
      const m = fr.facialTransformationMatrixes;
      if (m && m.length) matrix = m[0].data;
    }
  } catch { /* a dropped frame must not stop the demo */ }
  try {
    const pr = state.phone.detectForVideo(workCanvas, stamp);
    if (pr && pr.detections && pr.detections.length) {
      phoneScore = pr.detections[0].categories?.[0]?.score ?? 0;
      if (phoneScore >= state.tree.limits.phoneScore) box = pr.detections[0].boundingBox;
    }
  } catch { /* ditto */ }

  let cam;
  if (landmarks) {
    state.calibration.advance(poseFromMatrix(matrix), irisPosition(landmarks));
    cam = cameraFeatures({ landmarks, matrix, calibration: state.calibration }).features;
  } else {
    state.calibration.advance(null, null);
    cam = { face_visible: 0, calibrated: state.calibration.calibrated ? 1 : 0,
            head_pitch: 0, head_yaw: 0, iris_delta: 0, eye_openness: 0 };
  }

  drawOverlay(landmarks, box);

  const cal = state.calibration;
  const result = state.tree.update({
    calibrated: cal.calibrated,
    light: frameLight(),
    face: Boolean(cam.face_visible),
    pitch: cam.head_pitch, yaw: cam.head_yaw, iris: cam.iris_delta,
    phoneScore,
    phoneY: box ? (box.originY + box.height / 2) / workCanvas.height : 1,
  }, t);
  showTree(result.steps);

  const banner = $("verdict");
  if (cal.calibrating) {
    state.tree.reset();
    banner.className = "banner warn";
    banner.textContent = `CALIBRATING — look at your screen: ${cal.remaining.toFixed(1)}s`;
    $("why").textContent = "";
  } else {
    const [level, title] = LOOK[result.outcome];
    banner.className = `banner ${level}`;
    banner.textContent = title;
    $("why").textContent = `Because: ${result.reason}.`;
    const distracted = result.outcome === "distracted";
    if (distracted && !state.wasDistracted) beep();
    state.wasDistracted = distracted;
    if (result.outcome !== "unsure") {
      recap.tick(t, distracted ? "bad" : "good");
      follow(t, level, result.reason, result.since);
    }
  }

  $("s-pitch").textContent = `${Math.abs(cam.head_pitch).toFixed(0)}° ${cam.head_pitch < 0 ? "down" : "up"}`;
  $("s-yaw").textContent = `${Math.abs(cam.head_yaw).toFixed(0)}°`;
  $("s-iris").textContent = cam.iris_delta.toFixed(2);
  $("s-open").textContent = cam.eye_openness.toFixed(2);
  $("s-face").textContent = cam.face_visible ? "visible" : "not visible";
  $("s-phone").textContent = box ? "detected" : "none";
  $("s-tab").textContent = document.hidden ? "hidden" : "open";
}

const LOOK = {
  focused: ["good", "FOCUSED"],
  checking: ["warn", "CHECKING"],
  distracted: ["bad", "DISTRACTED"],
  unsure: ["warn", "CAN’T TELL"],
};
const TAGS = { pass: "PASS", wait: "CHECKING", fail: "FLAG", skip: "SKIPPED" };

/* The rows are made once and then only their text changes. */
function showTree(steps) {
  const list = $("tree");
  while (list.children.length < steps.length) {
    const li = document.createElement("li");
    li.innerHTML = '<span class="tag"></span><span><span></span><small></small></span>';
    list.append(li);
  }
  steps.forEach((step, i) => {
    const li = list.children[i];
    li.className = step.state;
    li.firstChild.textContent = TAGS[step.state];
    li.lastChild.firstChild.textContent = `${i + 1}. ${step.question}`;
    li.lastChild.lastChild.textContent = step.answer;
  });
}

async function start() {
  const err = $("err");
  err.textContent = "";
  if (!vision.isSupported()) {
    err.textContent = "This browser cannot run the demo. Try an up-to-date Chrome, Edge, Firefox, or Safari.";
    return;
  }
  $("start").disabled = true;
  $("start").textContent = "Loading models…";
  unlock();   // must be inside the click, or the first alert is silent
  recap.reset();
  episodes = 0;

  try {
    state.stream = await vision.openCamera(camEl);
    [state.face, state.phone] = await Promise.all([
      vision.createFaceLandmarker(),
      vision.createPhoneDetector(),
    ]);
  } catch (e) {
    err.textContent = e.message;
    $("start").disabled = false;
    $("start").textContent = "Try again";
    return;
  }

  $("intro").classList.add("hidden");
  $("live").classList.remove("hidden");
  state.tree.reset();
  state.wasDistracted = false;
  state.calibration.request(10);
  state.timer = setInterval(tick, TICK_MS);
}

function stop() {
  clearInterval(state.timer);
  state.timer = null;
  state.episode = null;
  recovery.hide();
  refocus.close();
  vision.closeCamera(state.stream);
  try { state.face?.close(); state.phone?.close(); } catch { /* already gone */ }
  $("live").classList.add("hidden");
  $("intro").classList.remove("hidden");
  $("start").disabled = false;
  $("start").textContent = "Start the demo";
}

$("start").addEventListener("click", start);
$("stop").addEventListener("click", stop);
$("recal").addEventListener("click", () => state.calibration.request(10));
addEventListener("pagehide", () => vision.closeCamera(state.stream));
