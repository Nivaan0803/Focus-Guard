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
import { QUICK } from "../lib/quick.js";

export { TASK_TYPE, TASK_VERSION, DEFAULT_MINUTES, PROBE_OPTIONS, DETECTOR_SIGNALS };

/* The harness plays this before a probe card appears. Without it probes get
 * missed: the study window is not the one being looked at. */
export const ANNOUNCE_PROBES = true;

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

export function createTask({ root, participant, condition, minutes, onBegin }) {
  const options = CATEGORIES
    .map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`)
    .join("");

  root.innerHTML = `
    <div class="ow-intro" id="ow-intro">
      <h2 style="margin-top:0">Work on something of your own</h2>

      <p>For the next ${esc(minutes)} minutes, work on something you actually
         have to get done. Not an exercise we invented &mdash; a real thing off
         your own list. Research for a class, an essay you have been putting
         off, revision, a project, whatever is genuinely waiting.</p>

      <p>Pick something substantial enough to fill the time. If you finish
         early, move on to the next real thing rather than stopping.</p>

      <div class="card" style="background:var(--card);margin:18px 0">
        <p style="margin-top:0"><strong>Please don't try to look focused.</strong></p>
        <p class="small">If you get bored, drift off, pick up your phone, open
           something unrelated, or stop working for a while &mdash; that is
           completely fine. It is not a lapse and nobody is judged on it.</p>
        <p class="small">It is the entire reason this session exists. We are
           trying to find out what ordinary attention actually looks like over
           an hour. A session where you forced yourself to concentrate the
           whole way through would tell us nothing, and an hour of someone
           working the way they really work is worth far more to this research
           than an hour of someone performing.</p>
        <p class="small muted">Nobody sees what you were working on. Your
           webcam video never leaves this device.</p>
      </div>

      <div class="stack" style="max-width:460px">
        <label for="ow-category"><strong>What are you going to work on?</strong></label>
        <select id="ow-category">
          <option value="">Choose&hellip;</option>
          ${options}
        </select>
        <p class="small muted">Just the rough type &mdash; no titles or
           details. This is the only thing recorded about what you did.</p>
      </div>

      <div class="card" style="margin-top:18px">
        <p class="small" style="margin-top:0"><strong>Before you start:</strong>
           leave this window open and visible &mdash; side by side with your
           work, not behind it. The camera only sees you while this page is on
           screen, and the browser slows the page down if it is hidden.</p>
        <p class="small">Every few minutes it will chime, show a desktop
           notification and ask one short question about where your attention
           just was. That chime is a question, never a warning.</p>
        <p class="small"><strong>Need to step away?</strong> Press
           <em>Take a break</em>. The camera and the clock both stop, nothing
           is recorded while you are gone, and the time is not counted
           against you. Use it for anything &mdash; the restroom, a drink,
           someone at the door. You can also press <em>I'm finished</em> at
           any point if you are done early; the session still counts.</p>
        <p class="small"><strong>Please answer it as soon as you notice it.</strong>
           It asks where your attention was <em>just before</em> the question
           appeared, so an answer given several minutes later describes a
           different moment and has to be thrown away. Your browser will ask
           permission to show notifications &mdash; allowing it is what makes
           the question reach you while you are working in another window.</p>
      </div>

      <div class="row" style="margin-top:18px">
        <button class="primary" id="ow-start" disabled>Start working</button>
      </div>
      <p class="small muted" id="ow-hint">Choose what you'll work on first.</p>
    </div>

    <div class="ow-run hidden" id="ow-run">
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

  // Quick link: three lines instead of a page, and one press to start.
  if (QUICK) {
    intro.querySelectorAll(":scope > p, :scope > .card").forEach((el) => el.remove());
    intro.querySelector("h2").insertAdjacentHTML("afterend", `
      <p>Do your own homework or reading for ${esc(minutes)} minutes.
         Keep this page visible beside it.</p>
      <p>When it chimes, answer the question <strong>right away</strong>.</p>
      <p>Don't try to look focused.</p>`);
    category = "other";
    select.value = category;
    startBtn.disabled = false;
    hint.textContent = "";
  }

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
      const chosen = CATEGORIES.find((c) => c.value === category);
      what.textContent = chosen ? chosen.label : "Your own work";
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
