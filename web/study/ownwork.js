/* Own-work session: the pure half (no DOM), so it can be checked without a
 * browser. The DOM half is ownwork-task.js.
 *
 * WHY THIS TASK EXISTS. Order entry (dataentry.js) is already a long way from
 * a lab task - self-paced, tedious, the sort of thing people really do beside
 * their phone. But it is still something we handed the participant, inside the
 * tab they were told is watching them, and the clock is short enough to grit
 * through. This goes the rest of the way: the participant works on something
 * of their own that genuinely has to get done, for about an hour.
 *
 * Nothing else produces the distraction this detector is built to catch. You
 * do not abandon a five-minute drill to check a message; you abandon the essay
 * you have been avoiding. An hour is long enough for the novelty to wear off
 * and for the real reasons people drift - boredom, difficulty, a dull patch -
 * to show up on their own.
 *
 * TWO CONSEQUENCES THAT CHANGE THE SOFTWARE, not just the instructions.
 *
 * 1. The participant works in ANOTHER window. So `task_tab_active` is false
 *    almost the entire session, and false means "working" here rather than
 *    "distracted" - the exact inverse of every other task. The tab rules in
 *    distraction_model.py would fire continuously and mean nothing, which is
 *    why DETECTOR_SIGNALS drops that group. The features are still recorded;
 *    they are just not allowed to drive a verdict.
 *
 * 2. A probe has to be heard, not just displayed, because the study window is
 *    not the one being looked at. ownwork-task.js announces probes with a
 *    sound that is deliberately not the distraction alert.
 */

export const TASK_TYPE = "ownwork";
export const TASK_VERSION = "ownwork-1.0";

/* An hour. Short sessions are exactly what this task exists to avoid. */
export const DEFAULT_MINUTES = 60;

/* Roughly every four to seven minutes: about ten or eleven probes in an hour.
 * The lab tasks ask every minute or so, which is fine when the question is
 * part of the exercise. Here it would be the opposite of the point - a
 * participant interrupted every minute is being reminded they are observed,
 * and that is the behaviour this task is designed to stop provoking. */
/* Raised from every 4-7 minutes to every 2-3.5 on 2026-12-01.
 *
 * The 2026-12-01 pilot scheduled two probes in fifteen minutes and one
 * survived the staleness cutoff, which is one label per quarter hour. The
 * wider spacing was chosen so the question would not keep reminding people
 * they were watched; that reasoning still holds, and this is a deliberate
 * step back from it, because a session that does not interrupt anyone and
 * produces no labels has nothing to show for the hour.
 *
 * tailGuard drops with it: at 120 s a fifteen-minute session lost its last
 * two minutes to the guard for no reason, and the guard only exists to stop
 * a probe landing with almost no window behind it. */
export const PROBE_OPTIONS = { minGap: 120, maxGap: 210, tailGuard: 60 };

/* Camera and phone only. See consequence 1 above: the window-focus signals
 * are structurally inverted for this task, so they must not reach the tree. */
export const DETECTOR_SIGNALS = ["phone", "camera"];

/* What the participant is working on. A fixed list rather than a free-text
 * box on purpose: free text is uploaded, and someone would eventually type an
 * assignment title, a teacher's name or a class period into it. None of that
 * belongs in a de-identified dataset. */
export const CATEGORIES = [
  { value: "homework", label: "Homework or an assignment" },
  { value: "studying", label: "Studying or revising for a test" },
  { value: "reading", label: "Reading I need to get through" },
  { value: "writing", label: "Writing - an essay, report or application" },
  { value: "project", label: "A project - coding, design, building something" },
  { value: "admin", label: "Admin - emails, forms, sorting things out" },
  { value: "other", label: "Something else I need to get done" },
];

const VALUES = new Set(CATEGORIES.map((c) => c.value));

export function isCategory(value) {
  return VALUES.has(value);
}

/* There is no score. The participant is doing their own work in their own
 * application, so nothing here can or should measure how well it went - and
 * inventing a proxy would hand analyze_study.py a column that looks like
 * performance and is not.
 *
 * What the session yields is the probe answers, and the behavioural measures
 * the harness collects regardless: seconds_away, times_left, self_rating.
 */
export function summarize(category) {
  return {
    task_type: TASK_TYPE,
    task_version: `${TASK_VERSION}+light`,
    work_category: isCategory(category) ? category : null,
  };
}
