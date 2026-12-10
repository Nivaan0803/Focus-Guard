/* Camera + MediaPipe Tasks for Web setup.
 *
 * Pinned to @mediapipe/tasks-vision 0.10.21 — the same MediaPipe version as
 * `mediapipe==0.10.21` in requirements.txt, so the browser runs the same
 * Face Mesh and EfficientDet graphs as the desktop app.
 *
 * Both model files are self-hosted under models/ (the .tflite is a byte copy of
 * the repo's own models/efficientdet_lite0.tflite) so a flaky CDN cannot take
 * a participant session down mid-study.
 */

const MP_VERSION = "0.10.21";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;

/* What the detector itself will report.
 *
 * Deliberately low, and deliberately NOT the threshold that decides
 * `phone_present`. The detector's own floor filters before the score is
 * visible, so a high floor here would discard the very candidates needed to
 * choose a sensible threshold later. Keeping it at 0.20 means every
 * borderline detection is recorded with its score and can be re-judged
 * against data already collected. Matches vision_worker.py:91. */
export const PHONE_SCORE_THRESHOLD = 0.20;

/* What counts as a phone being present.
 *
 * 0.20 was used for both jobs, and the recorded data shows what that cost:
 * of ten detections across two own-work sessions, six lasted 0.26-0.63 s -
 * one or two detector samples - which is a dark rectangle catching a low
 * threshold, not somebody checking their phone.
 *
 * 0.45 is a judgement, not a measured optimum, and it is applied in code
 * rather than in the detector so that `phone_score` keeps the evidence for
 * choosing a different one. Re-derive before quoting any phone figure. */
export const PHONE_PRESENT_THRESHOLD = 0.45;

/* How many consecutive detector samples must agree before the answer
 * changes, in each direction.
 *
 * Rising is stricter than falling for the same reason the alert score's
 * smoothing is asymmetric, but pointed the other way: a single frame that
 * happens to find a phone should not create one, while a phone genuinely in
 * frame should not flicker out because one frame missed it.
 *
 * At roughly 0.36 s a sample, three samples is about 1.1 s. That follows
 * from the argument against the old behaviour rather than sitting next to
 * it: if a sub-second detection is not someone checking their phone, then
 * the threshold has to be over a second. Of the ten detections recorded so
 * far, four lasted one sample and three lasted two; only three were
 * sustained, at 3 s each. This keeps those three.
 *
 * TUNED ON TEN OBSERVATIONS FROM TWO SESSIONS, which is not enough to call
 * it right. It is defensible, not measured. Because phone_score is now
 * stored per row, any other value can be reapplied to data already
 * collected - do that before quoting a phone figure in results. */
export const PHONE_RISE_SAMPLES = 3;
export const PHONE_FALL_SAMPLES = 3;

let _mp = null;
async function mediapipe() {
  if (!_mp) _mp = await import(/* @vite-ignore */ `${MP_BASE}/vision_bundle.mjs`);
  return _mp;
}

export function isSupported() {
  return Boolean(
    navigator.mediaDevices &&
    navigator.mediaDevices.getUserMedia &&
    typeof WebAssembly === "object"
  );
}

/* Wraps getUserMedia with the error cases that actually happen with a real
 * participant, so the caller can show a sentence instead of a stack trace. */
export async function openCamera(video, { width = 1280, height = 720 } = {}) {
  if (!isSupported()) {
    throw new Error("This browser cannot use a camera. Try desktop Chrome, Edge, or Safari.");
  }
  if (!window.isSecureContext) {
    throw new Error("The camera needs a secure connection (https:// or localhost).");
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: width }, height: { ideal: height }, facingMode: "user" },
      audio: false,
    });
  } catch (err) {
    const name = err && err.name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new Error("Camera permission was blocked. Allow camera access in your browser's address bar, then reload.");
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      throw new Error("No camera was found on this device.");
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      throw new Error("The camera is in use by another app. Close it (Zoom, Teams, Meet) and reload.");
    }
    throw new Error(`Could not start the camera: ${name || err}`);
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  // Metadata can lag play() on Safari; videoWidth stays 0 until it lands.
  if (!video.videoWidth) {
    await new Promise((resolve) => {
      const done = () => resolve();
      video.addEventListener("loadedmetadata", done, { once: true });
      setTimeout(done, 3000);
    });
  }
  return stream;
}

export function closeCamera(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try { track.stop(); } catch { /* already gone */ }
  }
}

export async function createFaceLandmarker() {
  const { FaceLandmarker, FilesetResolver } = await mediapipe();
  const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: "models/face_landmarker.task" },
    runningMode: "VIDEO",
    numFaces: 1,
    // The 478-point topology with iris landmarks 468/473, matching the Python
    // side's refine_landmarks. features.js depends on these indices.
    outputFaceBlendshapes: false,
    // Supplies the 4x4 we read pitch/yaw from in features.js:poseFromMatrix.
    outputFacialTransformationMatrixes: true,
  });
}

export async function createPhoneDetector() {
  const { ObjectDetector, FilesetResolver } = await mediapipe();
  const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  // Same options as vision_worker.py:91
  return ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: "models/efficientdet_lite0.tflite" },
    runningMode: "VIDEO",
    scoreThreshold: PHONE_SCORE_THRESHOLD,
    categoryAllowlist: ["cell phone"],
    maxResults: 1,
  });
}

/* Mirror the frame into a canvas before inference.
 *
 * vision_worker.py:271 does `cv2.flip(frame, 1)` first, so every landmark the
 * Python model sees is mirrored. Doing the same here keeps iris_delta's sign
 * and the head-yaw direction consistent between the two implementations —
 * which matters if a tree trained on desktop logs is ever run in the browser.
 */
export function mirrorToCanvas(video, canvas) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return null;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.save();
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, w, h);
  ctx.restore();
  return ctx;
}
