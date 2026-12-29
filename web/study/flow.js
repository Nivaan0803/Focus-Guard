/* Participant session flow.
 *
 *   consent gate  ->  setup  ->  [calibrate]  ->  arithmetic task  ->  rating  ->  upload
 *
 * Ports focus_study.py. The two behavioural measures it exists to produce,
 * `seconds_away` and `times_left`, come from focus_study.py:124-137, where
 * `is_foreground()` compares GetForegroundWindow() against the task window's
 * OWN handle. The browser equivalent of that exact question is
 * `document.hasFocus() && !document.hidden`, polled on the same 250 ms tick.
 *
 * Protocol fidelity: focus_study.py:22 defines the no_alerts condition as
 * "don't run Focus Guard at all", so the camera is NOT started in that
 * condition. Running it silently would put a camera in both arms of a
 * counterbalanced comparison and change what is being compared. That costs us
 * feature rows from half the sessions; the comparison is worth more.
 */

import { gate, consentConfig } from "../lib/consent.js";
import { tipFor } from "../lib/tips.js";
import { QUICK, SHORT_CONSENT, QUICK_MINUTES, QUICK_PROBES } from "../lib/quick.js";
import { PROVENANCE } from "../lib/labels.js";
import { seeded } from "./rng.js";
import { probeSchedule, askProbe } from "./probes.js";
import * as vision from "../lib/vision.js";
import { cameraFeatures, poseFromMatrix, irisPosition } from "../lib/features.js";
import { Calibration } from "../lib/calibrate.js";
import { loadModel, describeModel, DISTRACTED } from "../lib/tree.js";
import { ScoreTracker } from "../lib/score.js";
import { beep, chime } from "../lib/beep.js";
import { holdTimerExemption } from "../lib/keepalive.js";
import { askNotificationPermission, notifyProbe } from "../lib/notify.js";
import { saveResume, clearResume, loadResume, secondsLeft } from "../lib/resume.js";
import { claimSession } from "../lib/singletab.js";
import {
  submit, submitProgress, flush, downloadCSV, featureRowFor, studyRowFor,
  sartRowFor, trialRowsFor, probeRowsFor, probeSummary,
  STUDY_COLUMNS, FEATURE_COLUMNS, SART_COLUMNS, TRIAL_COLUMNS, PROBE_COLUMNS,
} from "../lib/upload.js";

const app = document.getElementById("app");
const camEl = document.getElementById("cam");
const workCanvas = document.getElementById("work");

const DEFAULT_MINUTES = 15;

/* The conditions api/submit.js accepts. Kept beside the <select> that offers
 * them and the ?condition= preset that pre-picks one, so the three cannot
 * drift apart. */
const CONDITIONS = ["alerts", "no_alerts", "label_only"];

/* Tell the server how far this session got.
 *
 * Four participants signed consent and produced no session row at all, and
 * afterwards there was no way to tell whether they had quit at the setup
 * screen, been blocked by their camera, abandoned the task halfway, or
 * finished and failed to upload. All four looked the same from the server:
 * a consent receipt, then nothing.
 *
 * This is best effort and never blocks anything. A stage that fails to send
 * leaves the session exactly as it would have been without this call, which
 * is what the last four taught: the reporting must never be able to cost a
 * session.
 */
async function reportStage(session, stage, detail = null) {
  if (!session || !session.id) return;
  try {
    await submitProgress({
      id: session.id,
      kind: "session",
      phase: "progress",
      stage,
      stage_detail: detail,
      seq_offset: 0,
      participant: session.participant,
      condition: session.condition,
      finished: new Date().toISOString().replace("T", " ").slice(0, 16),
      task_type: session.taskType ?? null,
      study: studyRowFor({
        finished: new Date().toISOString().replace("T", " ").slice(0, 16),
        participant: session.participant,
        condition: session.condition,
        minutes: session.minutes,
        secondsAway: 0,
        timesLeft: 0,
        selfRating: null,
        attempted: undefined,
        correct: undefined,
      }),
      features: [],
      probes: [],
      meta: { source: "web", userAgent: navigator.userAgent },
    });
  } catch {
    /* submitProgress does not throw, but nothing here is worth a session. */
  }
}
const POLL_MS = 250;   // focus_study.py:145

/* A gap between away-polls longer than this means the page was not running.
 *
 * The poll is on a 250 ms timer. A hidden tab is throttled to about 1 s,
 * which is the normal state for an own-work session and must NOT be read as
 * a suspension. lib/keepalive.js keeps the page out of the once-per-minute
 * tier, so nothing in ordinary operation produces a gap near this size:
 * reaching it means the laptop slept, the tab was frozen or discarded, or
 * the browser stopped scheduling the page entirely.
 *
 * The question this threshold answers is not "was the participant asleep",
 * which the page cannot know, but "was the page running". While it was not,
 * no frame was taken and no focus was sampled, so the honest record is a
 * gap - not attention, and not inattention either. */
const SUSPEND_GAP_S = 30;
const TICK_MS = 90;    // main.py:496

/* How often a running session posts what it has so far.
 *
 * Until 2026-12-01 a session uploaded once, at the very end, after the
 * self-rating. Anyone who stopped before that sent nothing: three
 * participants signed consent over four days and produced no session row
 * between them. For a sixty-minute own-work design that is the whole risk -
 * quitting at minute 55 lost all 55 minutes of it.
 *
 * Two minutes is a compromise. Shorter means more requests from a page whose
 * main thread is already running two vision models; longer means more to
 * lose. At the 1 Hz rate a backgrounded window actually samples at, this is
 * about 120 rows a post. */
// Short sessions cannot afford to lose minutes, and a small backlog is what
// lets the closing-page beacon (64 KB at most) carry all of it.
const PROGRESS_MS = 10000;

/* Run the phone detector on every Nth tick instead of all of them.
 *
 * EfficientDet is by far the most expensive thing in the loop, and both it
 * and the face landmarker run synchronously on the main thread. A real
 * session recorded a 440 ms median gap between ticks against this 90 ms
 * target - roughly four fifths of the feature rows simply never happened,
 * and the SART scheduler was late enough that its old throttle check threw
 * away all 52 trials.
 *
 * A phone appears and disappears on a human timescale, so sampling it around
 * 3 Hz and holding the last reading in between loses nothing that matters.
 * Head pose does move fast, so the face landmarker still runs every tick.
 * The cost: phone_present can be up to ~360 ms stale. */
const PHONE_EVERY = 4;

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

const now = () => performance.now() / 1000;

function view(html) {
  app.innerHTML = `<div class="wrap" style="padding-top:28px;padding-bottom:48px">${html}</div>`;
  return (sel) => app.querySelector(sel);
}

/* ---------------------------------------------------------------- setup -- */

function setup(receipt, taskModule) {
  return new Promise((resolve) => {
    const params = new URLSearchParams(location.search);
    const presetCondition = params.get("condition");
    // Each task declares the length it is designed for rather than sharing
    // one global default: the own-work session needs an hour for the
    // novelty to wear off, which is the whole point of it, while a lab
    // drill that long would be cruel and pointless.
    const taskMinutes = taskModule?.DEFAULT_MINUTES || DEFAULT_MINUTES;
    const presetMinutes = Number(params.get("minutes")) || taskMinutes;

    const $ = view(`
      <h1>Session setup</h1>
      <p class="muted">Participant <span class="mono">${esc(receipt.participant)}</span></p>
      <div class="card stack">
        <div>
          <label for="cond">Which session is this?</label>
          <select id="cond">
            <option value="">Choose&hellip;</option>
            <option value="alerts">With FocusGuard alerts</option>
            <option value="no_alerts">Without alerts</option>
            <!-- Camera on, nothing ever interrupts. Not part of the
                 counterbalanced pair: this is the session that produces
                 labelled training data, and labels gathered while the system
                 was beeping at someone are confounded by the very thing the
                 study measures. -->
            <option value="label_only">Recording only (no alerts, no interruptions)</option>
          </select>
          <p class="small muted" style="margin:8px 0 0">
            Counterbalanced, as in the protocol: odd-numbered participants do
            <strong>alerts first</strong>, even-numbered do <strong>no alerts first</strong>.
          </p>
        </div>
        <div>
          <label for="mins">Minutes</label>
          <input id="mins" type="number" min="1" max="120" step="1" value="${esc(presetMinutes)}">
        </div>
      </div>
      <div class="card">
        <p class="small muted" id="note"></p>
        <button class="primary" id="go" disabled>Continue</button>
      </div>
    `);

    const cond = $("#cond"), mins = $("#mins"), go = $("#go"), note = $("#note");
    /* label_only belongs here as much as the other two.
     *
     * It was left out, so a personal link carrying ?condition=label_only
     * silently fell through to "Choose..." and the participant picked from
     * the dropdown themselves. Three of the four sessions collected so far
     * ran as `alerts` for that reason, and kind=training only accepts
     * label_only - so all three produced no trainable rows at all.
     *
     * Validated against the same list the server enforces rather than a
     * second copy of it, so an unknown value still falls through to the
     * dropdown instead of being set blindly. */
    if (CONDITIONS.includes(presetCondition)) {
      cond.value = presetCondition;
    }

    const fixed = CONDITIONS.includes(presetCondition);
    if (fixed) {
      cond.closest(".card").style.display = "none";
      $("h1").textContent = "Ready?";
    }

    function refresh() {
      go.disabled = !cond.value;
      note.textContent = cond.value === "alerts"
        ? "Your webcam will be used for this session. You will calibrate first, then the task begins."
        : cond.value === "no_alerts"
          ? "The webcam stays off for this session. You will go straight to the task."
          : "";
    }
    cond.addEventListener("change", refresh);
    refresh();

    go.addEventListener("click", async () => {
      /* Chrome and Safari both require user activation for this, so it has to
       * happen on the click rather than when the first probe fires - by then
       * there is no gesture to spend. Awaited so the participant deals with
       * the browser's prompt before the task appears instead of having it
       * open over the top of it.
       *
       * The result is deliberately not checked. A denied permission means the
       * session runs on the chime alone; see lib/notify.js for why refusing
       * to continue would cost more data than it saves. */
      /* Belt and braces. askNotificationPermission is written not to throw
       * and to time out on its own, but this is the one click that starts the
       * session: nothing that happens here may be allowed to stop it. */
      if (taskModule?.ANNOUNCE_PROBES) {
        try { await askNotificationPermission(); } catch { /* start anyway */ }
      }
      resolve({
        participant: receipt.participant,
        condition: cond.value,
        /* Minted here, before anything runs, because the progress uploads
         * during the session and the final upload after it have to agree on
         * which session they are. It used to be generated at the end, which
         * was fine when there was only ever one post. */
        id: `${receipt.participant}-${cond.value}-${Date.now()}`,
        // 120, not 30: the own-work session is an hour, and probe pauses
        // push the wall clock past that again.
        minutes: Math.max(1, Math.min(120, Number(mins.value) || taskMinutes)),
      });
    });
  });
}

/* ---------------------------------------------------------- the detector -- */

/* Owns camera, models, calibration and scoring for an "alerts" session.
 * Produces one feature row per tick in the exact desktop column order. */
class Detector {
  /* `signals` lets a task declare a whole signal group meaningless for it -
   * see loadModel in lib/tree.js. `alertsOn` false still computes the verdict
   * and still asks shouldAlert, so a recording-only session captures where
   * the detector WOULD have interrupted; the participant simply never hears
   * it. Throwing that away would lose the counterfactual the comparison
   * depends on. */
  constructor({ signals = null, alertsOn = true } = {}) {
    this.signals = signals;
    this.alertsOn = alertsOn;
    this.stream = null;
    this.face = null;
    this.phone = null;
    this.calibration = new Calibration();
    this.model = null;
    this.score = new ScoreTracker({ grace: 3, realertSeconds: 0 });
    this.rows = [];
    this.lastFeatures = null;
    this.lastReason = "";
    this.running = false;
    this.t0 = 0;
    this.tickCount = 0;
    /* Phone detection state. `lastPhone` is the debounced verdict carried
     * between detector runs (see PHONE_EVERY); `lastPhoneScore` is the raw
     * confidence of the most recent run, which is what gets recorded so any
     * threshold can be reapplied later. */
    this.lastPhone = 0;
    this.lastPhoneScore = null;
    this.phoneDetectorOk = true;
    this.phoneAgreeing = 0;      // consecutive samples disagreeing with lastPhone
    this.phoneRuns = 0;
    this.phoneFailures = 0;

    // Browser substitutes for the desktop's OS-level signals. Named here so
    // the honesty table on the showcase page and this code cannot drift.
    this.lastKey = now();
    this.lastPointer = now();
    this.tabSwitches = [];
    this.currentTabStarted = now();

    this._onKey = () => { this.lastKey = now(); };
    this._onPointer = () => { this.lastPointer = now(); };
    this._onVisibility = () => {
      this.tabSwitches.push(now());
      this.currentTabStarted = now();
    };
  }

  async start() {
    this.stream = await vision.openCamera(camEl);
    camEl.classList.remove("hidden");
    /* The phone detector is settled separately so that it failing cannot
     * take the session with it. In one Promise.all a phone model that would
     * not load rejected the whole thing, main() showed "Camera problem" and
     * returned, and a participant lost their session over one signal of
     * twelve - with a message about a camera that was working fine. */
    const [face, phone, model] = await Promise.all([
      vision.createFaceLandmarker(),
      vision.createPhoneDetector().catch(() => null),
      loadModel(undefined, { signals: this.signals }),
    ]);
    this.face = face;
    this.phone = phone;
    this.model = model;
    if (!this.phone) {
      this.phoneDetectorOk = false;
      console.warn("[focusguard] phone detector unavailable; "
        + "this session records no phone signal.");
    }
    addEventListener("keydown", this._onKey, { passive: true });
    addEventListener("pointermove", this._onPointer, { passive: true });
    addEventListener("visibilitychange", this._onVisibility);
    this.running = true;
  }

  /* Is the camera still delivering?
   *
   * System sleep commonly ends the track: readyState goes to "ended" and it
   * never recovers by itself. Nothing noticed before this existed. The
   * detector carried on ticking and wrote face_visible = 0 for every
   * remaining row, which the heuristic tree reads as "face not visible ->
   * distracted" - so a session could spend its second half reporting
   * confident distraction from a camera that was switched off. */
  cameraLive() {
    const track = this.stream && this.stream.getVideoTracks
      ? this.stream.getVideoTracks()[0]
      : null;
    return Boolean(track && track.readyState === "live");
  }

  /* Reopen the camera without touching anything else.
   *
   * The MediaPipe models and, crucially, the calibration baseline are kept:
   * pose and iris are measured relative to the participant's neutral
   * position, so re-calibrating here would put the rest of the session on a
   * different origin from its first half. Returns whether it worked. */
  async restartCamera() {
    try { vision.closeCamera(this.stream); } catch { /* already gone */ }
    try {
      this.stream = await vision.openCamera(camEl);
      camEl.classList.remove("hidden");
      return this.cameraLive();
    } catch {
      return false;
    }
  }

  stop() {
    this.running = false;
    removeEventListener("keydown", this._onKey);
    removeEventListener("pointermove", this._onPointer);
    removeEventListener("visibilitychange", this._onVisibility);
    vision.closeCamera(this.stream);
    camEl.classList.add("hidden");
    try { this.face?.close(); this.phone?.close(); } catch { /* already gone */ }
  }

  /* One tick. Returns a snapshot for the caller to display. */
  tick(label) {
    const t = now();
    if (!vision.mirrorToCanvas(camEl, workCanvas)) return null;
    const stamp = Math.round(t * 1000);

    this.tickCount += 1;

    let landmarks = null, matrix = null;
    try {
      const fr = this.face.detectForVideo(workCanvas, stamp);
      if (fr && fr.faceLandmarks && fr.faceLandmarks.length) {
        landmarks = fr.faceLandmarks[0];
        const m = fr.facialTransformationMatrixes;
        if (m && m.length) matrix = m[0].data;
      }
    } catch { /* a dropped frame must not kill the session */ }
    if (this.phone && this.tickCount % PHONE_EVERY === 0) {
      this.phoneRuns += 1;
      try {
        const pr = this.phone.detectForVideo(workCanvas, stamp);
        /* Keep the score, not just that a box came back. The detector's own
         * floor is 0.20, so "a detection exists" was answering a much
         * weaker question than "is there a phone here" - and threw away the
         * only number that could tell the two apart. */
        const top = pr && pr.detections && pr.detections.length
          ? pr.detections[0]
          : null;
        const score = top && top.categories && top.categories.length
          ? Number(top.categories[0].score)
          : 0;
        this.lastPhoneScore = Number.isFinite(score) ? score : 0;

        /* Debounce. A single sample over the threshold is not a phone
         * pickup: six of the ten detections in the data so far lasted one
         * or two samples, about a third of a second each. A verdict only
         * changes once enough consecutive samples agree. */
        const wants = this.lastPhoneScore >= vision.PHONE_PRESENT_THRESHOLD ? 1 : 0;
        if (wants === this.lastPhone) {
          this.phoneAgreeing = 0;
        } else {
          this.phoneAgreeing += 1;
          const needed = wants === 1
            ? vision.PHONE_RISE_SAMPLES
            : vision.PHONE_FALL_SAMPLES;
          if (this.phoneAgreeing >= needed) {
            this.lastPhone = wants;
            this.phoneAgreeing = 0;
          }
        }
      } catch {
        /* A detector that throws on every frame used to leave lastPhone at
         * 0 forever, which reads exactly like a participant who never
         * touched their phone. Counted so the session can say so. */
        this.phoneFailures += 1;
        this.lastPhoneScore = null;
      }
    }
    const phonePresent = this.lastPhone;

    // Same order as vision_worker.py:280-307: read the raw pose/iris, let the
    // calibration window consume them, then build the features against the
    // (possibly just-finalised) neutral baseline.
    let cam;
    if (landmarks) {
      this.calibration.advance(poseFromMatrix(matrix), irisPosition(landmarks));
      cam = cameraFeatures({ landmarks, matrix, calibration: this.calibration }).features;
    } else {
      this.calibration.advance(null, null);
      cam = { face_visible: 0, calibrated: this.calibration.calibrated ? 1 : 0,
              head_pitch: 0, head_yaw: 0, iris_delta: 0, eye_openness: 0 };
    }

    // Keep only the last 60 s of switches, matching the desktop's per-minute rate.
    this.tabSwitches = this.tabSwitches.filter((s) => t - s <= 60);
    const onTask = document.hasFocus() && !document.hidden;

    const features = {
      task_tab_active: onTask ? 1 : 0,
      tab_switches_per_min: this.tabSwitches.length,
      time_on_current_tab: t - this.currentTabStarted,
      keyboard_inactivity: t - this.lastKey,
      mouse_inactivity: t - this.lastPointer,
      ...cam,
      phone_present: phonePresent,
      /* Not part of FEATURE_COLUMNS: the training CSV stays byte-compatible
       * with session_logger.py:18. It rides along on the feature row so the
       * threshold and the debounce above can be re-derived from data
       * already collected rather than from another round of sessions. */
      phone_score: this.lastPhoneScore,
    };

    const [state, , reason] = this.model.predict(features);
    this.score.update(state, t, this.t0);
    this.lastFeatures = features;
    this.lastReason = state === DISTRACTED ? reason : "";
    this.rows.push(featureRowFor(t - this.t0, features, label));

    const fired = this.score.shouldAlert(t, reason);
    if (fired && this.alertsOn) beep();

    return {
      state, reason, fired,
      score: this.score.score,
      banner: this.score.bannerState(t, { taskTabActive: onTask }),
      // Face and phone only: in own work, being in another window is the job.
      light: this.score.bannerState(t, { taskTabActive: true }),
      calibrated: this.calibration.calibrated,
    };
  }
}

/* ------------------------------------------------------------ calibrate -- */

/* The small green / yellow / red label above the camera preview. Sessions
 * that show it are marked "+light" in task_version, because seeing a verdict
 * can change how someone behaves. */
const LIGHTS = { good: "Focused", warn: "Drifting", bad: "Distracted" };
function showLight(state) {
  const el = document.getElementById("focuslight");
  const cam = document.getElementById("cam");
  el.hidden = !LIGHTS[state] || !cam.offsetHeight;
  if (el.hidden) return;
  el.className = state;
  el.textContent = LIGHTS[state];
  el.style.bottom = `${cam.offsetHeight + 16}px`;
}

function calibrate(detector) {
  return new Promise((resolve) => {
    const $ = view(`
      <h1>Calibrate</h1>
      <div class="card">
        <p>Sit normally, look at the <strong>screen</strong>, and press Start.
           It takes 10 seconds.</p>
        <p class="banner" id="cal">Press start when you are ready.</p>
        <div class="row" style="margin-top:14px">
          <button class="primary" id="begin">Start calibration</button>
          <button id="skip">Skip</button>
        </div>
      </div>
    `);
    const cal = $("#cal"), begin = $("#begin"), skip = $("#skip");
    skip.style.display = "none"; // skipping leaves the face data unusable

    let timer = null;
    const finish = () => { clearInterval(timer); resolve(); };

    begin.addEventListener("click", () => {
      askNotificationPermission().catch(() => {});
      begin.disabled = true;
      skip.disabled = true;
      detector.calibration.request(10);
      cal.className = "banner warn";
      timer = setInterval(() => {
        detector.tick(PROVENANCE.CALIBRATION);
        const c = detector.calibration;
        if (c.calibrating) {
          cal.textContent = `Calibrating — keep working normally: ${c.remaining.toFixed(1)}s`;
          return;
        }
        if (c.lastEvent === "failed" || !c.calibrated) {
          cal.className = "banner bad";
          cal.textContent = "Could not see your face for long enough. Check your lighting and try again.";
          begin.disabled = false;
          skip.disabled = false;
          begin.textContent = "Try again";
          clearInterval(timer);
          return;
        }
        cal.className = "banner good";
        cal.textContent = "Calibrated. Starting the task…";
        setTimeout(finish, 900);
        clearInterval(timer);
      }, TICK_MS);
    });

    skip.addEventListener("click", finish);
  });
}

/* ----------------------------------------------------------------- task -- */

/* Which task module to run. A URL parameter rather than a constant so a
 * mid-study regression to arithmetic is a link, not a git revert - and so the
 * task_type column can ever hold more than one value. */
const TASKS = {
  sart: () => import("./sart-task.js"),
  arithmetic: () => import("./arithmetic-task.js"),
  // A realistic, self-paced work task: see dataentry.js.
  dataentry: () => import("./dataentry-task.js"),
  // The participant's own real work, for about an hour. The default, because
  // it is the only task where the distraction is genuinely theirs rather than
  // something they are willing to sit through for a short exercise we set
  // them. See ownwork.js.
  ownwork: () => import("./ownwork-task.js"),
};
const DEFAULT_TASK = "ownwork";

function taskName() {
  const want = new URLSearchParams(location.search).get("task");
  return Object.prototype.hasOwnProperty.call(TASKS, want) ? want : DEFAULT_TASK;
}

/* The task harness.
 *
 * Owns the clock, both timers, the away-poll and the detector, and knows
 * nothing about what the participant is actually doing. A task module owns
 * its own stimulus area and its own notion of a correct response (see
 * arithmetic-task.js for the contract).
 *
 * Previously all of this was fused into one function alongside the arithmetic
 * input handling, which is why swapping the task meant rewriting the timers.
 */
function task(session, detector, taskModule, resume = null) {
  return new Promise((resolve) => {
    /* A recording-only session has a camera but must never show a verdict.
     * The banner and meter are the detector telling the participant what it
     * currently thinks of them, and leaving that on screen while asking where
     * their attention was would contaminate the one independent measure the
     * session exists to collect. */
    const showVerdict = Boolean(detector) && session.condition === "alerts";
    const $ = view(`
      <div id="task">
        <p class="banner ${showVerdict ? "" : "hidden"}" id="banner">Focused</p>
        <p class="small hidden" id="tip" aria-live="polite"></p>
        <div id="taskroot"></div>
        <div id="proberoot" hidden></div>
        <div class="meter ${showVerdict ? "" : "hidden"}" style="max-width:320px;margin:18px auto 0">
          <span id="meter"></span>
        </div>
        <p id="clock"></p>
        <div class="row" id="controls" style="justify-content:center;margin-top:18px;display:none">
          <button id="pause">Take a break</button>
          <button id="endnow">I'm finished</button>
        </div>
        <p class="small muted" id="controlnote" style="text-align:center">
          A break stops the recording completely and does not count against you.
        </p>
      </div>
      <div id="breakcard" class="card" hidden style="text-align:center">
        <h2>On a break</h2>
        <p>The camera and the clock are both stopped. Nothing is being
           recorded, and this time is not counted as distraction.</p>
        <p class="small muted" id="breakclock"></p>
        <button class="primary" id="resume">I'm back</button>
      </div>
      <div id="endcard" class="card" hidden style="text-align:center">
        <h2>Finish now?</h2>
        <p id="endnote"></p>
        <div class="row" style="justify-content:center">
          <button class="primary" id="endyes">Yes, finish</button>
          <button id="endno">Keep working</button>
        </div>
      </div>
    `);

    const clockEl = $("#clock");
    const bannerEl = $("#banner"), meterEl = $("#meter");
    const tipEl = $("#tip"), alertTimes = [];
    let tipTimer = null;
    const taskRoot = $("#taskroot"), probeRoot = $("#proberoot");

    let started = null, ends = null, lastPoll = null;
    /* Restored from a reload, or zero. Every counter that feeds a
     * per-session measure has to come back, or the second half of a resumed
     * session reports as if the first half never happened. */
    let timesLeft = resume ? resume.timesLeft : 0;
    let secondsAway = resume ? resume.secondsAway : 0;
    /* How many feature rows the server already holds for this session id.
     * Row numbering continues from here so the two halves do not collide on
     * the unique index - and do not overwrite each other either. */
    const seqBase = resume ? resume.seqBase + 100000 : 0;
    /* Task time already served, subtracted from the clock below. */
    const alreadyDone = resume ? resume.taskElapsed : 0;
    /* Pauses from before a reload are already left out of alreadyDone, so only
     * this run's pauses may be subtracted from this run's clock. */
    const priorProbeSeconds = resume ? resume.probeSeconds || 0 : 0;
    const priorBreakSeconds = resume ? resume.breakSeconds || 0 : 0;
    const priorSuspendedSeconds = resume ? resume.suspendedSeconds || 0 : 0;
    let wasForeground = true;
    /* Breaks. Counted and timed separately from probe pauses, because they
     * mean opposite things: a probe is the study interrupting the
     * participant, a break is the participant stepping away on purpose.
     * Pooling them would make `probe_seconds` untrue. */
    /* Time the page was not running at all, and whether the camera survived
     * it. Separate from a break, which the participant chose; a suspension
     * is something that happened to them. */
    let suspensions = resume ? resume.suspensions : 0;
    let suspendedSeconds = resume ? resume.suspendedSeconds : 0;
    let cameraLost = resume ? Boolean(resume.cameraLost) : false;
    let recovering = false;
    let onBreak = false;
    let breakStartedAt = null;
    let breaksTaken = resume ? resume.breaksTaken : 0;
    let breakSeconds = resume ? resume.breakSeconds : 0;
    let breakTicker = null;
    let endedEarly = false;
    let pollTimer = null, tickTimer = null;
    let active = null;
    let done = false;
    /* Keeps a hidden window's timers in Chrome's once-per-second bucket
     * instead of its once-per-minute one. See lib/keepalive.js - without it
     * an hour of own-work collects ~50 feature rows rather than ~3,000. */
    let keepalive = null;
    /* How many feature rows have been acknowledged by the server. Only ever
     * advanced on a successful post, so rows in a failed one are re-sent
     * rather than silently skipped. */
    let sentSeq = 0;
    let progressTimer = null;
    let posting = false;

    /* Probes. `schedule` holds seconds from task start, measured in TASK
     * time: the clock stops while a card is up, so `minutes` keeps meaning
     * what it says while wall time runs longer. Both figures are reported so
     * the denominator is recoverable in analysis. */
    let schedule = [];
    let nextProbe = resume ? resume.nextProbe : 0;
    let probeSeconds = resume ? resume.probeSeconds : 0;
    let probing = false;
    let tickLabel = PROVENANCE.TASK;
    const probes = resume && Array.isArray(resume.probes) ? [...resume.probes] : [];

    /* Post what the session has accumulated so far.
     *
     * Everything here is best effort. A failure is not surfaced to the
     * participant and not retried on a timer of its own: the rows stay
     * unsent, sentSeq does not move, and the next post two minutes later
     * carries them along with the newer ones. The final upload is still the
     * one that queues to localStorage and retries, so nothing depends on any
     * individual progress post landing.
     *
     * `posting` guards against overlap. A post that takes longer than
     * PROGRESS_MS - plausible on a slow connection with a couple of thousand
     * rows - would otherwise have a second one reading the same sentSeq and
     * sending the same rows again. The unique index would reject the
     * duplicates, but the upload is wasted and the two acknowledgements race
     * to set sentSeq. */
    const sendProgress = async () => {
      if (done || posting || !detector) return;
      const rows = detector.rows;
      if (rows.length <= sentSeq && !probes.length) return;
      posting = true;
      try {
        const offset = sentSeq;
        const { uploaded, seqNext } = await submitProgress({
          id: session.id,
          kind: "session",
          phase: "progress",
          stage: "running",
          seq_offset: seqBase + offset,
          participant: session.participant,
          condition: session.condition,
          finished: new Date().toISOString().replace("T", " ").slice(0, 16),
          task_type: active.summary().task_type,
          task_version: active.summary().task_version,
          work_category: active.summary().work_category ?? null,
          wall_seconds: now() - started,
          probe_seconds: probeSeconds,
          suspensions: suspensions,
          suspended_seconds: suspendedSeconds,
          camera_lost: cameraLost,
          breaks_taken: breaksTaken,
          break_seconds: breakSeconds + (onBreak ? now() - breakStartedAt : 0),
          /* A partial study row. api/submit.js requires `study` to be
           * present, and the columns it cannot know yet - the self-rating
           * above all - go up as empty and are filled in by the final post.
           * seconds_away and times_left are real now and worth keeping even
           * if this session is never finished. */
          study: studyRowFor({
            finished: new Date().toISOString().replace("T", " ").slice(0, 16),
            participant: session.participant,
            condition: session.condition,
            minutes: session.minutes,
            secondsAway, timesLeft,
            selfRating: null,
            attempted: undefined,
            correct: undefined,
          }),
          probe_summary: probeSummary(probes),
          features: rows.slice(offset),
          probes: probeRowsFor(probes),
          meta: { alerts: detector.score.alerts, model: describeModel(detector.model),
                  userAgent: navigator.userAgent, source: "web" },
        });
        // Only move the watermark on a confirmed store, and only forward:
        // a late acknowledgement from an earlier post must not rewind it.
        if (uploaded && seqNext > sentSeq) sentSeq = seqNext - seqBase;
        // Only after the server has agreed: a resume that claimed rows were
        // stored when they were not would skip them in the numbering and
        // leave a hole nothing fills.
        if (uploaded) saveState();
      } catch {
        /* submitProgress does not throw, but a bad `active.summary()` from a
         * task module could. Losing a progress post is survivable; letting it
         * take down the session is not. */
      } finally {
        posting = false;
      }
    };

    /* ---- breaks and finishing early ------------------------------------
     *
     * A break stops EVERYTHING: the task, the clock, the away-poll and the
     * detector tick. No feature rows are written while it lasts.
     *
     * Labelling the rows `break` and keeping the camera running would have
     * been less code and worse. The participant has been told the camera
     * only records while the page is on screen, and "we kept filming your
     * empty chair but promise not to use it" is not the same promise. A gap
     * in the series is also the honest shape of what happened: nothing was
     * observed, rather than something that must be remembered to exclude.
     *
     * The clock is pushed out by exactly the break, the way a probe pause
     * already works, so `minutes` keeps meaning minutes of working. */
    /* One tick, named so that begin() and endBreak() start the same one
     * rather than two copies that can drift. */
    /* Task time: wall time since this run began, less everything that
     * stopped the clock, plus whatever a previous run of this same session
     * already served. One definition, used by the probe schedule, by the
     * resume state and by nothing else. */
    // A break or question still open counts too, or reloading during one would
    // charge the wait as work; so does time the computer was asleep.
    let cardOpenedAt = null;
    const taskElapsed = () =>
      alreadyDone + (started === null ? 0 : now() - started
        - (probeSeconds - priorProbeSeconds) - (breakSeconds - priorBreakSeconds)
        - (suspendedSeconds - priorSuspendedSeconds)
        - (onBreak ? now() - breakStartedAt : 0)
        - (cardOpenedAt === null ? 0 : now() - cardOpenedAt));

    /* Written after every acknowledged upload and whenever the clock stops,
     * so a reload picks up from the last point the server agrees with. */
    const saveState = () => {
      if (done || started === null) return;
      saveResume({
        id: session.id,
        participant: session.participant,
        condition: session.condition,
        minutes: session.minutes,
        task: taskName(),
        workCategory: active.summary().work_category ?? null,
        taskElapsed: taskElapsed(),
        probeSeconds, breakSeconds, breaksTaken,
        suspensions, suspendedSeconds, cameraLost,
        secondsAway, timesLeft,
        nextProbe,
        probes,
        seqBase: seqBase + sentSeq,
        neutralPose: detector ? detector.calibration.neutralPose : null,
        neutralIris: detector ? detector.calibration.neutralIris : null,
      });
    };

    /* Called once after the page starts running again.
     *
     * The camera is the thing most likely not to have survived. Sleep ends
     * the track, and nothing about a dead track is visible in the data
     * except face_visible going to 0 and staying there - which reads as
     * sustained distraction, confidently, from a camera that is off. */
    const afterSuspension = async (gap) => {
      saveState();
      if (!detector || recovering) return;
      if (detector.cameraLive()) return;

      recovering = true;
      const note = $("#controlnote");
      const was = note.textContent;
      note.textContent = "Your camera stopped. Reconnecting…";
      const back = await detector.restartCamera();
      recovering = false;

      if (back) {
        note.textContent = was;
      } else {
        /* Say so rather than carry on writing rows that mean nothing. The
         * session is not abandoned - the computer-side measures and the
         * probe answers are still worth having - but the participant needs
         * to know, and so does whoever reads the data. */
        cameraLost = true;
        note.className = "small banner warn";
        note.textContent =
          "Your camera has stopped and could not be restarted. The rest of "
          + "this session will record without it. You can carry on, or press "
          + "“I'm finished” and tell the researcher.";
      }
      saveState();
      console.warn(`[focusguard] page suspended for ${gap.toFixed(0)}s; `
        + `camera ${back ? "restarted" : "LOST"}`);
    };

    const detectorTick = () => {
      // PROVENANCE.TASK, not session.condition. The condition is already on
      // the session row; writing it here left `label` holding no information
      // and would have had train_model.py learn to predict which arm a
      // session was. See lib/labels.js.
      //
      // tickLabel switches to PROBE while a card is up: the detector keeps
      // running (stopping it would punch a gap into a continuous series that
      // looks like a dropout) but those rows must never be labelled by the
      // probe that was being answered during them. A BREAK is different and
      // does stop the detector - see startBreak.
      const snap = detector.tick(tickLabel);
      if (!snap) return;
      // hidden while a question is up, so it cannot suggest the answer
      showLight(probing ? null : snap.light);
      // showVerdict is true in the "alerts" condition only, and a card that is
      // up must not be talked over.
      if (snap.fired && showVerdict && !probing) {
        alertTimes.push(taskElapsed());
        tipEl.textContent = tipFor(snap.reason, alertTimes);
        tipEl.classList.remove("hidden");
        clearTimeout(tipTimer);
        tipTimer = setTimeout(() => tipEl.classList.add("hidden"), 60000);
      }
      bannerEl.className = `banner ${snap.banner}${showVerdict ? "" : " hidden"}`;
      bannerEl.textContent = snap.reason && snap.banner !== "good"
        ? snap.reason
        : "Focused";
      meterEl.style.width = `${(snap.score * 100).toFixed(0)}%`;
      meterEl.style.background = detector.score.meterColor;
    };

    const taskEl = $("#task"), breakCard = $("#breakcard"), endCard = $("#endcard");
    const pauseBtn = $("#pause"), endBtn = $("#endnow");

    const startBreak = () => {
      if (done || onBreak || probing) return;
      onBreak = true;
      breaksTaken += 1;
      breakStartedAt = now();
      showLight(null);

      clearInterval(pollTimer); pollTimer = null;
      clearInterval(tickTimer); tickTimer = null;
      active.suspend();

      taskEl.hidden = true;
      breakCard.hidden = false;
      const breakClock = $("#breakclock");
      const paint = () => {
        const s = Math.floor(now() - breakStartedAt);
        breakClock.textContent =
          `Away ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      };
      paint();
      breakTicker = setInterval(paint, 1000);
      saveState();
    };

    const endBreak = () => {
      if (!onBreak) return;
      const took = now() - breakStartedAt;
      breakSeconds += took;
      /* Everything that measures elapsed time moves forward by the break, so
       * the participant is charged nothing for it: the finish time, the
       * away-poll's baseline, and the probe schedule's own origin, which is
       * task time and therefore reads through probeSeconds + breakSeconds. */
      ends += took;
      lastPoll = now();
      breakStartedAt = null;
      onBreak = false;

      clearInterval(breakTicker); breakTicker = null;
      breakCard.hidden = true;
      taskEl.hidden = false;

      if (done) return;
      saveState();
      active.resume();
      pollTimer = setInterval(poll, POLL_MS);
      if (detector) tickTimer = setInterval(detectorTick, TICK_MS);
    };

    pauseBtn.addEventListener("click", startBreak);
    $("#resume").addEventListener("click", endBreak);

    /* Finishing early is confirmed in the page rather than with confirm(),
     * which blocks the whole tab - including the detector tick and the
     * away-poll - for as long as the dialog is up. */
    endBtn.addEventListener("click", () => {
      if (done || onBreak || probing) return;
      const left = Math.max(0, Math.round((ends - now()) / 60));
      $("#endnote").textContent = left > 0
        ? `There are about ${left} minute(s) left. Finishing now is completely `
          + "fine - you will still be asked how focused you felt, and "
          + "everything recorded so far is kept."
        : "You will be asked how focused you felt, and then you are done.";
      taskEl.hidden = true;
      endCard.hidden = false;
    });
    $("#endno").addEventListener("click", () => {
      endCard.hidden = true;
      taskEl.hidden = false;
    });
    $("#endyes").addEventListener("click", () => {
      endedEarly = true;
      endCard.hidden = true;
      taskEl.hidden = false;
      finish();
    });

    const finish = () => {
      if (done) return;
      sendProgress(); // so closing the tab on the rating screen loses little
      done = true;
      clearInterval(pollTimer);
      clearInterval(tickTimer);
      clearInterval(progressTimer);
      clearInterval(breakTicker);
      progressTimer = null;
      breakTicker = null;
      /* A session that ends while a break is open - the clock cannot run
       * out there, but a pagehide can - still owes that break its seconds. */
      if (onBreak && breakStartedAt !== null) {
        breakSeconds += now() - breakStartedAt;
        onBreak = false;
        breakStartedAt = null;
      }
      breakCard.hidden = true;
      endCard.hidden = true;
      $("#controls").hidden = true;
      $("#controls").style.display = "none";
      $("#controlnote").hidden = true;
      if (keepalive) { keepalive.release(); keepalive = null; }
      active.stop();
      clockEl.textContent = "";
      resolve({
        // Task-shaped figures (attempted/correct for arithmetic, the SART
        // aggregates for SART) come from the task; everything else is the
        // harness's own.
        ...active.summary(),
        trials: active.trials,
        probes,
        timesLeft, secondsAway,
        breaksTaken, breakSeconds, endedEarly,
        suspensions, suspendedSeconds, cameraLost,
        // Wall time exceeds minutes*60 once probes pause the clock, so both
        // are stored: seconds_away was measured over wallSeconds, not over
        // the nominal session length.
        wallSeconds: now() - started,
        probeSeconds,
        probesShown: nextProbe,
        rows: detector ? detector.rows : [],
        // Where the final upload should start from, so rows already stored
        // by the progress posts are not sent a second time.
        seqSent: sentSeq,
        seqBase,
        alerts: detector ? detector.score.alerts : 0,
        phoneDetectorOk: detector
          ? Boolean(detector.phoneDetectorOk)
            && !(detector.phoneRuns > 10 && detector.phoneFailures === detector.phoneRuns)
          : true,
        modelName: detector ? describeModel(detector.model) : "",
      });
    };

    /* Suspend everything, ask, then give back exactly the time the question
     * cost. The clock stop is what keeps the measures honest: left running,
     * an alt-tab during a probe would increment times_left, and deliberation
     * would be charged against the participant's task time. */
    const fireProbe = async () => {
      probing = true;

      // Hold until the current trial ends so the card never lands over a
      // half-read digit. Bounded by one trial (~1.2 s).
      const wait = active.msToBoundary ? active.msToBoundary() : 0;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (done) return;

      clearInterval(pollTimer);
      pollTimer = null;

      const openedAt = now();
      const elapsed = alreadyDone + openedAt - started - (probeSeconds - priorProbeSeconds)
        - (suspendedSeconds - priorSuspendedSeconds);
      cardOpenedAt = openedAt;
      // a question arriving over "Finish now?" must not end up hidden
      $("#endcard").hidden = true;
      $("#task").hidden = false;
      const trialsBefore = active.trials.length;

      active.suspend();
      tickLabel = PROVENANCE.PROBE;

      // The banner and meter are the detector telling the participant what it
      // thinks of them. Leaving that on screen while asking where their
      // attention was would contaminate the one independent measure in the
      // study, so both are hidden for the duration.
      const bannerWas = bannerEl.style.visibility;
      const meterWas = meterEl.parentElement.style.visibility;
      bannerEl.style.visibility = "hidden";
      tipEl.classList.add("hidden");
      showLight(null);
      meterEl.parentElement.style.visibility = "hidden";

      taskRoot.hidden = true;
      probeRoot.hidden = false;
      /* Announce it. In the own-work session the study window is beside
       * the participant's real work, not the one they are looking at, so a
       * silent probe is simply missed - and a missed probe is a missing
       * label. chime() falls where beep() rises precisely so it does not
       * read as the detector accusing them of drifting. */
      /* The OS draws this over whatever the participant is working in, which
       * is the point: the pilot's chime-only probe went unnoticed for 270 s
       * and the answer could then label nothing. Clicking it brings the study
       * window forward so the card is actually in front of them. */
      const dismiss = taskModule?.ANNOUNCE_PROBES
        ? notifyProbe(() => window.focus())
        : () => {};
      if (taskModule?.ANNOUNCE_PROBES) chime();
      let response, latencyMs;
      try {
        ({ response, latencyMs } = await askProbe(probeRoot, () => performance.now()));
      } finally {
        /* In the finally so a toast can never outlive its card. With
         * requireInteraction the OS keeps it up until something closes it,
         * and a stale one would pull the participant back to the study window
         * later in the hour - disturbing the behaviour being measured. */
        dismiss();
      }

      probes.push({
        probe_index: nextProbe,
        elapsed,
        response,
        latency_ms: latencyMs,
        trials_before: trialsBefore,
      });
      nextProbe += 1;
      saveState();

      probeRoot.hidden = true;
      probeRoot.innerHTML = "";
      taskRoot.hidden = false;
      bannerEl.style.visibility = bannerWas;
      meterEl.parentElement.style.visibility = meterWas;

      cardOpenedAt = null;
      const paused = now() - openedAt;
      probeSeconds += paused;
      ends += paused;
      lastPoll = now();
      wasForeground = document.hasFocus() && !document.hidden;

      tickLabel = PROVENANCE.TASK;
      probing = false;
      if (done) return;
      active.resume();
      pollTimer = setInterval(poll, POLL_MS);
    };

    // focus_study.py:130-137
    const poll = () => {
      const t = now();
      const gap = t - lastPoll;

      /* The page was not running for this stretch, so nothing about it was
       * observed. Charging it to seconds_away would claim a measurement
       * that was never taken, and on a platform where performance.now()
       * runs through system sleep it would hand a twenty-minute nap to the
       * same column as glancing at a phone. The clock is pushed out
       * instead, exactly as for a break: the participant cannot owe working
       * time for a period in which the study was not watching. */
      if (gap > SUSPEND_GAP_S) {
        suspensions += 1;
        suspendedSeconds += gap;
        ends += gap;
        lastPoll = t;
        wasForeground = document.hasFocus() && !document.hidden;
        afterSuspension(gap);
        return;
      }

      const foreground = document.hasFocus() && !document.hidden;
      if (!foreground) {
        secondsAway += gap;
        if (wasForeground) timesLeft += 1;
      }
      wasForeground = foreground;
      lastPoll = t;

      const left = ends - t;
      if (left <= 0) return finish();
      clockEl.textContent = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")} left`;

      // Schedule times are task time, so the paused totals come back out -
      // and a resumed session counts the time it already served, or every
      // probe of the first half would fire again in the second.
      if (!probing && nextProbe < schedule.length
          && taskElapsed() >= schedule[nextProbe]) {
        fireProbe();
      }
    };

    /* The task calls this when the participant has signalled they are ready.
     * The clock starts here and nowhere else, so every task agrees on what
     * t0 means. */
    const begin = () => {
      if (started !== null) return;
      started = now();
      /* Only the time still owed. A resumed session finishes `minutes` of
       * work in total across both halves, not `minutes` in each. */
      ends = started + session.minutes * 60 - alreadyDone;
      lastPoll = started;
      if (detector) {
        detector.t0 = started - alreadyDone - priorProbeSeconds - priorBreakSeconds
          - priorSuspendedSeconds;
      }
      // a session with no camera has no calibration step to ask from
      askNotificationPermission().catch(() => {});

      // Seeded separately from the task's own stream, so probe timing cannot
      // correlate with which digits a participant happened to see.
      schedule = probeSchedule(
        seeded(`${session.participant}-${session.condition}-probes`),
        session.minutes,
        // A task may space its probes differently (dataentry asks less often,
        // so the question does not keep reminding people they are watched).
        QUICK ? QUICK_PROBES : taskModule?.PROBE_OPTIONS || {},
      );

      active.start(started);
      $("#controls").style.display = "";
      saveState(); // so a reload can resume even with no camera or probes yet
      pollTimer = setInterval(poll, POLL_MS);
      // Only worth running when there is a detector; without one there are no
      // feature rows and the final post carries everything there is.
      if (detector) {
        progressTimer = setInterval(sendProgress, PROGRESS_MS);
        document.addEventListener("visibilitychange",
          () => { if (document.hidden) sendProgress(); });
        /* And once right now, so the row says `running` from the first
         * second. Waiting for the first interval would leave anyone who
         * quits inside the first two minutes looking like someone who never
         * started the task at all - the exact confusion this is here to
         * remove. */
        sendProgress();
      } else {
        reportStage(session, "running");
      }

      /* A tab closing is the single most common way a session ends early,
       * and a two-minute timer can be up to two minutes behind when it
       * happens. pagehide fires on close, navigation and (on iOS) the app
       * going to the background, which is as close to "they are leaving" as
       * the browser will say.
       *
       * sendBeacon, not fetch: the page is being torn down and a normal
       * request is cancelled with it. The browser takes the payload and
       * delivers it afterwards. It returns false if the payload is too
       * large, in which case those rows simply wait for the next ordinary
       * post, if there is one. */
      addEventListener("pagehide", () => {
        if (done || !detector) return;
        const rows = detector.rows;
        if (rows.length <= sentSeq) return;
        try {
          navigator.sendBeacon("/api/submit", new Blob([JSON.stringify({
            id: session.id,
            kind: "session",
            phase: "progress",
            stage: "running",
            seq_offset: seqBase + sentSeq,
            participant: session.participant,
            condition: session.condition,
            finished: new Date().toISOString().replace("T", " ").slice(0, 16),
            task_type: active.summary().task_type,
            task_version: active.summary().task_version,
            work_category: active.summary().work_category ?? null,
            wall_seconds: now() - started,
            probe_seconds: probeSeconds,
            suspensions: suspensions,
            suspended_seconds: suspendedSeconds,
            camera_lost: cameraLost,
            breaks_taken: breaksTaken,
            break_seconds: breakSeconds + (onBreak ? now() - breakStartedAt : 0),
            study: studyRowFor({
              finished: new Date().toISOString().replace("T", " ").slice(0, 16),
              participant: session.participant,
              condition: session.condition,
              minutes: session.minutes,
              secondsAway, timesLeft,
              selfRating: null,
              attempted: undefined,
              correct: undefined,
            }),
            probe_summary: probeSummary(probes),
            features: rows.slice(sentSeq),
            probes: probeRowsFor(probes),
            meta: { source: "web-beacon", userAgent: navigator.userAgent },
          })], { type: "application/json" }));
        } catch {
          /* Nothing useful to do while the page is closing. */
        }
        /* The beacon's rows are not acknowledged, so saveState's own base
         * does not move - but the clock, the counters and the probes have,
         * and they are what a resume cannot recompute. */
        saveState();
      });

      /* Not awaited. Negotiation takes a few milliseconds but the task has
       * already started, and holding the first trial behind a peer connection
       * would be the wrong trade. The exemption only has to be in place
       * before the five-minute hidden cliff, which is minutes away. A
       * `finish` that fires first releases it through the closure. */
      holdTimerExemption().then((held) => {
        if (done) { held.release(); return; }
        keepalive = held;
        if (!held.held) {
          // Worth seeing in a pilot's console; not worth showing a
          // participant, who can do nothing about it.
          console.warn(
            `[focusguard] no timer exemption (${held.why}). A hidden window ` +
            "will be sampled about once a minute after five minutes.");
        }
      });

      if (detector) tickTimer = setInterval(detectorTick, TICK_MS);
    };

    // The module is already loaded by main(), so the task is built straight
    // away rather than after a dynamic import resolves.
    active = taskModule.createTask({
      root: taskRoot,
      participant: session.participant,
      condition: session.condition,
      minutes: session.minutes,
      onBegin: begin,
    });
  });
}

/* --------------------------------------------------------------- rating -- */

function rating() {
  return new Promise((resolve) => {
    const buttons = Array.from({ length: 10 }, (_, i) =>
      `<button type="button" data-r="${i + 1}" style="min-width:48px">${i + 1}</button>`).join(" ");
    view(`
      <h1>One quick question</h1>
      <div class="card">
        <p>How focused did you feel during this session?<br>
           <span class="muted small">1 = not at all, 10 = completely focused</span></p>
        <div class="row" style="margin-top:12px">${buttons}</div>
      </div>
    `);
    app.querySelectorAll("[data-r]").forEach((b) => {
      b.addEventListener("click", () => resolve(Number(b.dataset.r)));
    });
  });
}

/* ----------------------------------------------------------------- done -- */

async function done(session, result, selfRating) {
  const finished = new Date().toISOString().replace("T", " ").slice(0, 16);
  const isSart = result.task_type === "sart";

  const shared = {
    finished,
    participant: session.participant,
    condition: session.condition,
    minutes: session.minutes,
    secondsAway: result.secondsAway,
    timesLeft: result.timesLeft,
    selfRating,
  };

  // Always emitted, and still byte-compatible with focus_study.py:45-46. For
  // a SART session the four arithmetic columns come back empty rather than
  // carrying a SART analogue - see studyRowFor for why that matters.
  const studyRow = studyRowFor({
    ...shared,
    attempted: result.attempted,
    correct: result.correct,
  });

  // `result` already carries the task's summary() spread into it, so the SART
  // aggregates are top-level fields.
  const sartRow = isSart
    ? sartRowFor({
        ...shared,
        aggregates: result,
        probes: result.probes,
        wallSeconds: result.wallSeconds,
        probeSeconds: result.probeSeconds,
      })
    : null;

  const trialRows = trialRowsFor(result.trials);
  const probeRows = probeRowsFor(result.probes);

  const payload = {
    // Set when the session was configured; see setup(). The fallback is for
    // the self-test harness, which builds a session object by hand.
    id: session.id || `${session.participant}-${session.condition}-${Date.now()}`,
    kind: "session",
    phase: "final",
    participant: session.participant,
    condition: session.condition,
    finished,
    // The discriminator that keeps arithmetic and SART sessions from ever
    // being pooled by analyze_study.py.
    task_type: result.task_type,
    task_version: result.task_version,
    // Only present for the own-work session; null for every other task.
    work_category: result.work_category ?? null,
    /* Probes belong to the harness, not to the task, so their counts sit at
     * the top level for every task_type.
     *
     * api/submit.js used to read these three columns out of the `sart` object
     * alone, which is null for any other task - so every own-work session
     * stored probes_shown, probes_answered and mw_rate as NULL. The own-work
     * session has no performance measures at all, which makes the probes its
     * ONLY ground truth, so that was the worst possible place to lose them. */
    probe_summary: probeSummary(result.probes),
    /* A break is the participant stepping away on purpose; it is not time
     * off task and must never be averaged in with seconds_away. */
    breaks_taken: result.breaksTaken ?? 0,
    break_seconds: result.breakSeconds ?? 0,
    ended_early: Boolean(result.endedEarly),
    /* Time the page was not running, and whether the camera came back.
     * Neither is the participant's doing, and neither belongs in
     * seconds_away. */
    suspensions: result.suspensions ?? 0,
    suspended_seconds: result.suspendedSeconds ?? 0,
    camera_lost: Boolean(result.cameraLost),
    /* False means this session's phone column is silence, not absence. */
    phone_detector_ok: result.phoneDetectorOk !== false,
    // Wall time runs longer than minutes*60 once probes pause the clock, so
    // the denominator for seconds_away stays recoverable.
    wall_seconds: result.wallSeconds,
    probe_seconds: result.probeSeconds,
    study: studyRow,
    sart: sartRow,
    /* Only the rows the progress posts did not get acknowledged for. Sending
     * all of them again would be safe - the unique index on (session_id, seq)
     * rejects duplicates - but an hour of rows re-uploaded at the moment the
     * participant is waiting on a "thank you" screen is the worst possible
     * time to do it, and on a slow connection it is how the final post fails. */
    seq_offset: (result.seqBase || 0) + (result.seqSent || 0),
    features: (result.rows || []).slice(result.seqSent || 0),
    trials: trialRows,
    probes: probeRows,
    meta: {
      alerts: result.alerts,
      model: result.modelName,
      userAgent: navigator.userAgent,
      source: "web",
    },
  };

  // The consent PDF never leaves the participant's device - only a
  // de-identified receipt is uploaded - but the study records require the
  // original signed form, so ask for it here. Non-fatal if the config will not
  // load: the results still upload, the participant just gets generic wording.
  let cfg = null;
  try {
    cfg = await consentConfig();
  } catch {
    /* the gate already loaded this once; a failure here is not worth blocking on */
  }

  const pdfName = cfg && cfg.version
    ? `consent_${session.participant}_${cfg.version}.pdf`
    : null;
  const contact = (cfg && cfg.contactEmail) || null;
  // encodeURI, not encodeURIComponent: the latter escapes "@" to "%40", which
  // RFC 6068 does not want in a mailto addr-spec and some clients mishandle.
  const mailto = contact
    ? `mailto:${encodeURI(contact)}`
      + `?subject=${encodeURIComponent(`FocusGuard signed consent - ${session.participant}`)}`
    : null;

  // The short-consent link saves no PDF, so there is nothing to ask for.
  const consentReturn = SHORT_CONSENT ? "" : `
    <div class="card">
      <p><strong>Last step:</strong> email your signed form
         ${pdfName ? `(<span class="mono">${esc(pdfName)}</span>, in Downloads)` : "(in Downloads)"}
         to ${mailto
           ? `<a href="${esc(mailto)}">${esc(contact)}</a>`
           : "the researcher"}. Attach the file before sending.</p>
    </div>`;

  // "N correct out of M" is meaningless for a vigilance task, where the whole
  // point is that almost every trial is a correct press.
  const summaryLine = isSart
    ? `<p><strong>${esc(result.sart_trials ?? 0)}</strong> trials completed.</p>`
    : result.task_type === "dataentry"
      ? `<p><strong>${esc(result.attempted)}</strong> orders filed.</p>`
      // The own-work session has no score at all, and inventing one would be
      // worse than saying nothing: the participant worked on their own
      // material in their own application, and the last thing this screen
      // should do is imply they were being marked on it.
      : result.task_type === "ownwork"
        ? `<p>${result.endedEarly ? "Your work" : `<strong>${esc(session.minutes)} minutes</strong> of your own work`}
            was recorded. Nothing was scored.</p>`
        : `<p><strong>${esc(result.correct)}</strong> correct out of
            <strong>${esc(result.attempted)}</strong>.</p>`;

  const $ = view(`
    <h1>Thank you</h1>
    <div class="card">
      ${summaryLine}
      <p id="status" class="muted">Sending&hellip;</p>
      <p>Your code is <strong class="mono">${esc(session.participant)}</strong>. Note it down:
         you need it to have your data removed.</p>
    </div>
    ${consentReturn}
    <details class="card">
      <summary class="small muted">Upload problem? Download your files</summary>
      <div class="row">
        <button id="dlstudy">Download session CSV</button>
        ${isSart ? `<button id="dlsart">Download SART summary CSV</button>` : ""}
        <button id="dlfeat" ${result.rows.length ? "" : "disabled"}>Download detector CSV</button>
        <button id="dltrials" ${trialRows.length ? "" : "disabled"}>Download trials CSV</button>
        <button id="dlprobes" ${probeRows.length ? "" : "disabled"}>Download probes CSV</button>
      </div>
    </details>
    <div class="card">
      <button class="primary" id="again" style="${QUICK ? "display:none" : ""}">Start the other session</button>
    </div>
  `);

  const status = $("#status");
  /* Before the upload, not after. A failed upload is retried from the
   * localStorage queue on the next load, and a resume card offering to
   * carry on with a session that has already been finished and rated would
   * restart a finished session. */
  clearResume();

  const { uploaded } = await submit(payload);
  status.textContent = uploaded
    ? "Sent to the researcher. You can close this tab."
    : "Could not send - saved on this device and will retry next time. "
      + "Please also download your files below.";
  status.className = uploaded ? "muted" : "banner warn";
  if (!uploaded) $("details").open = true;

  const stem = `${session.participant}_${session.condition}`;
  $("#dlstudy").addEventListener("click", () => downloadCSV(
    `results_${stem}.csv`, STUDY_COLUMNS, [studyRow]));
  $("#dlfeat").addEventListener("click", () => downloadCSV(
    `${session.participant.toLowerCase()}_${session.condition}.csv`, FEATURE_COLUMNS, result.rows));
  if (sartRow) {
    $("#dlsart").addEventListener("click", () => downloadCSV(
      `sart_${stem}.csv`, SART_COLUMNS, [sartRow]));
  }
  $("#dltrials").addEventListener("click", () => downloadCSV(
    `trials_${stem}.csv`, TRIAL_COLUMNS, trialRows));
  $("#dlprobes").addEventListener("click", () => downloadCSV(
    `probes_${stem}.csv`, PROBE_COLUMNS, probeRows));
  $("#again").addEventListener("click", () => { location.search = ""; });
}

/* ----------------------------------------------------------------- main -- */

async function main() {
  if (!vision.isSupported()) {
    view(`<div class="card"><h2>This browser will not work</h2>
      <p>The study needs a browser that can use a camera and run WebAssembly.
         Please use an up-to-date Chrome, Edge, Firefox, or Safari on a laptop
         or desktop.</p></div>`);
    return;
  }

  /* One tab only, claimed before anything else happens.
   *
   * Before the camera starts, before consent, before a session id exists:
   * a second tab that got as far as any of those would already have done
   * the damage this prevents. See lib/singletab.js for what two tabs cost.
   *
   * The lock is held for the life of the page and released by the browser
   * if it closes or crashes, so the retry below always works. */
  let claim = await claimSession();
  while (!claim.held) {
    const again = await new Promise((resolveRetry) => {
      const $$ = view(`
        <h1>Already open</h1>
        <div class="card">
          <p>FocusGuard is running in another tab or window. Please switch
             to it and carry on there.</p>
          <p class="small muted">Only one can run at a time: two would use
             two cameras on the same machine, which slows both down enough
             to spoil the recording, and would file your session twice.</p>
          <p class="small muted">If you have already closed the other one,
             press the button.</p>
          <button class="primary" id="retry">I closed it &mdash; let me in</button>
        </div>
      `);
      $$("#retry").addEventListener("click", () => resolveRetry(true));
    });
    if (!again) return;
    claim = await claimSession();
  }

  flush();   // retry anything stranded by an earlier session

  // Loaded before anything else needs it: setup() reads the length the task
  // is designed for, and the Detector needs to know which signal groups the
  // task considers meaningful before it builds its model.
  const taskModule = await TASKS[taskName()]();

  /* A session interrupted by a reload, if there is one.
   *
   * Offered before the consent gate, because someone who has already
   * consented and worked for twenty minutes should not be asked to sign
   * again to get back to it. The stored session carries its own participant
   * code, and loadResume refuses one belonging to anybody else. */
  const linkCode = (new URLSearchParams(location.search).get("participant") || "")
    .trim().toUpperCase() || null;
  const pending = loadResume(linkCode);
  let resume = null;

  if (pending) {
    const left = Math.round(secondsLeft(pending) / 60);
    const doneMin = Math.round(pending.taskElapsed / 60);
    const chose = await new Promise((resolveChoice) => {
      const $$ = view(`
        <h1>Carry on where you left off?</h1>
        <div class="card">
          <p>There is a session in progress for
             <span class="mono">${esc(pending.participant)}</span>.
             About <strong>${esc(doneMin)} minute(s)</strong> are done and
             <strong>${esc(left)} minute(s)</strong> are left.</p>
          <p class="small muted">Carrying on keeps everything already
             recorded and finishes the time you have left. Starting again
             begins a fresh session; what you did before is kept but counts
             separately. <strong>Only carry on if this was you.</strong></p>
          <div class="row">
            <button class="primary" id="goon">Carry on</button>
            <button id="fresh">Start a new session</button>
          </div>
        </div>
      `);
      $$("#goon").addEventListener("click", () => resolveChoice(true));
      $$("#fresh").addEventListener("click", () => resolveChoice(false));
    });
    if (chose) resume = pending;
    else clearResume();
  }

  /* A resumed session skips consent and setup: both were done, and asking
   * again would record a second consent receipt for one sitting. */
  const linkParams = new URLSearchParams(location.search);
  const linkCondition = linkParams.get("condition");
  const linkMinutes = Math.max(1, Math.min(120,
    Number(linkParams.get("minutes")) || taskModule?.DEFAULT_MINUTES || DEFAULT_MINUTES));

  const receipt = resume
    ? { participant: resume.participant }
    : await gate(app);
  const session = resume
    ? { participant: resume.participant, condition: resume.condition,
        minutes: resume.minutes, id: resume.id }
    : QUICK
      // Nothing to choose: recording only, ten minutes.
      ? { participant: receipt.participant, condition: "label_only",
          minutes: QUICK_MINUTES,
          id: `${receipt.participant}-label_only-${Date.now()}` }
      // A link that names the session type has nothing left to ask.
      : CONDITIONS.includes(linkCondition)
        ? { participant: receipt.participant, condition: linkCondition,
            minutes: linkMinutes,
            id: `${receipt.participant}-${linkCondition}-${Date.now()}` }
        : await setup(receipt, taskModule);
  session.taskType = taskModule.TASK_TYPE;

  /* Not awaited. It creates the session row so that a participant who stops
   * here is visible as someone who reached setup, rather than as nothing at
   * all - but making them wait on a request first would be the wrong trade. */
  reportStage(session, "setup");

  /* label_only gets a camera too. It is the session that produces labelled
   * training data, so a run without one collects nothing to label - which is
   * what happened before: the condition was accepted by the server but never
   * built a detector here, so it silently recorded no camera data at all. */
  const usesCamera = session.condition === "alerts" || session.condition === "label_only";

  let detector = null;
  if (usesCamera) {
    detector = new Detector({
      signals: taskModule.DETECTOR_SIGNALS,
      alertsOn: session.condition === "alerts",
    });
    view(`<div class="card"><p class="muted">Starting the camera and loading the
      models&hellip; this can take a few seconds the first time.</p></div>`);
    try {
      await detector.start();
    } catch (err) {
      /* THIS used to return without recording anything anywhere.
       *
       * For a study that depends entirely on a webcam, a blocked camera is
       * the most likely way to lose a participant, and it was the one
       * failure guaranteed to leave no trace: the researcher saw a consent
       * receipt and no session, exactly as if the person had never started.
       *
       * Only the exception's name goes up. err.message names the physical
       * device on some platforms, and a hardware identifier does not belong
       * in a de-identified table. Awaited, unlike the others, because the
       * page stops here - there is no later request to carry it. */
      await reportStage(session, "camera_failed", err && err.name ? err.name : "other");
      view(`<div class="card"><h2>Camera problem</h2>
        <p>${esc(err.message)}</p>
        <p class="small muted">Tell the researcher. You can reload to try again.</p>
        </div>`);
      return;
    }
    /* Restore the baseline rather than measuring a new one.
     *
     * Pose and iris are stored relative to the participant's neutral
     * position, so a fresh calibration after a reload would put the two
     * halves of one session on different origins - in the same session row,
     * and not comparable. */
    if (resume && Array.isArray(resume.neutralPose)) {
      detector.calibration.neutralPose = resume.neutralPose;
      detector.calibration.neutralIris = resume.neutralIris;
      reportStage(session, "running");
    } else {
      reportStage(session, "calibrating");
      await calibrate(detector);
    }
  }

  const result = await task(session, detector, taskModule, resume);
  if (detector) detector.stop();
  showLight(null);
  const selfRating = await rating();
  await done(session, result, selfRating);
}

main();
