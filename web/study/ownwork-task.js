/* Own-work session, the DOM half. The reasoning lives in ownwork.js.
 *
 * This task has almost no interface on purpose. The participant's attention
 * belongs on their own work in another window; anything moving or interesting
 * here would be the most engaging thing on screen, which is the opposite of
 * what the session is for. What is left is the minimum: what they said they
 * would work on, and a reminder to leave the window where the camera can see
 * them.
 */

import {
  CATEGORIES, isCategory, summarize,
  TASK_TYPE, TASK_VERSION, DEFAULT_MINUTES, PROBE_OPTIONS, DETECTOR_SIGNALS,
} from "./ownwork.js";

export { TASK_TYPE, TASK_VERSION, DEFAULT_MINUTES, PROBE_OPTIONS, DETECTOR_SIGNALS };

/* The harness plays this before a probe card appears. Without it probes get
 * missed: the study window is not the one being looked at. */
export const ANNOUNCE_PROBES = true;

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

/* Shown before and during the session: a missed question is a missing answer. */
const ALERT_BOX = `
  <p role="note" style="background:#ffe566;color:#111;border:3px solid #d97706;border-radius:10px;
     padding:14px 16px;font-size:19px;font-weight:700;text-align:center;margin:16px 0">
    &#128276; You will hear a chime and get a notification.<br>
    Come back to this tab and answer the question.
  </p>`;

export function createTask({ root, participant, condition, minutes, onBegin }) {
  const options = CATEGORIES
    .map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`)
    .join("");

  root.innerHTML = `
    <div class="ow-intro" id="ow-intro">
      <h2 style="margin-top:0">Work on something of your own</h2>

      <ol>
        <li>Do your own work for ${esc(minutes)} minutes.</li>
        <li>Keep this page <strong>visible beside it</strong>.</li>
      </ol>
      ${ALERT_BOX}
      <p>Don't try to look focused. Drifting off is fine.</p>
      <p class="small">Need to step away? Press <em>Take a break</em>; it is not counted
         against you.</p>

      <div class="stack" style="max-width:460px">
        <label for="ow-category"><strong>What are you going to work on?</strong></label>
        <select id="ow-category">
          <option value="">Choose&hellip;</option>
          ${options}
        </select>
      </div>

      <div class="row" style="margin-top:18px">
        <button class="primary" id="ow-start" disabled>Start working</button>
      </div>
      <p class="small muted" id="ow-hint">Choose what you'll work on first.</p>
    </div>

    <div class="ow-run hidden" id="ow-run">
      ${ALERT_BOX}
      <p class="ow-label" id="ow-what"></p>
      <p class="ow-note">Carry on with your own work in another window.<br>
         Just leave this one visible beside it.</p>
      <p class="ow-reassure muted small">Drifting off, stopping, or picking up
         your phone is all fine &mdash; it is what we are here to see.</p>
    </div>
  `;

  const intro = root.querySelector("#ow-intro");
  const run = root.querySelector("#ow-run");
  const select = root.querySelector("#ow-category");
  const startBtn = root.querySelector("#ow-start");
  const hint = root.querySelector("#ow-hint");
  const what = root.querySelector("#ow-what");

  let category = "";
  let begun = false;

  // Nothing to choose: one press starts. The dropdown's own CSS would beat
  // the hidden attribute, so its box is removed from layout directly.
  category = "other";
  select.value = category;
  select.closest(".stack").style.display = "none";
  startBtn.disabled = false;
  hint.textContent = "";

  select.addEventListener("change", () => {
    category = select.value;
    startBtn.disabled = !isCategory(category);
    hint.textContent = startBtn.disabled ? "Choose what you'll work on first." : "";
  });

  startBtn.addEventListener("click", () => {
    if (begun || !isCategory(category)) return;
    begun = true;
    onBegin();
  });

  return {
    trials: [],              // nothing happens in this page to time
    msToBoundary() { return 0; },

    start() {
      what.textContent = "Keep working";
      intro.classList.add("hidden");
      run.classList.remove("hidden");
    },

    // A probe replaces this view, so there is nothing to pause - but the
    // contract requires both, and a later task may need them.
    suspend() {},
    resume() {},

    stop() {
      run.innerHTML = `
        <p class="ow-label">Time's up</p>
        <p class="ow-note">Thanks &mdash; you can stop working now.</p>`;
    },

    summary() {
      return summarize(category);
    },
  };
}
