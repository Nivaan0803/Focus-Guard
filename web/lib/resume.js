/* Lets a session survive a reload instead of splitting into two.
 *
 * WHY THIS EXISTS
 * ---------------
 * The session id is minted when the participant finishes the setup screen.
 * Every reload therefore started a brand new session: the rows already
 * uploaded stayed behind under the old id as an abandoned session, the new
 * ones went under a new id, and nothing linked them. One person, one hour,
 * two incomplete rows, and a per-session measure - seconds_away, mw_rate,
 * the self-rating - that is wrong for both.
 *
 * A refresh is not an exotic failure. People reload when a page looks stuck,
 * when a notification prompt confuses them, when a laptop wakes up, or by
 * reflex. For a sixty-minute session the odds of at least one reload are not
 * small, and the participant has no idea they have just halved their own
 * contribution.
 *
 * WHAT IS KEPT, AND WHAT IS NOT
 * -----------------------------
 * Only what cannot be recovered from the server: the session id, how much
 * task time has been used, the counters, which probes have already fired,
 * and the calibration baseline. The feature rows themselves are NOT kept -
 * they are already uploaded, and `seqBase` records how many the server has
 * acknowledged so the numbering continues rather than colliding.
 *
 * The calibration baseline matters more than it looks. Head pose and iris
 * offset are stored relative to the participant's neutral position, so
 * re-calibrating after a reload would measure the second half of a session
 * against a different origin from the first. The two halves would be in the
 * same session row and not comparable. Restoring the baseline keeps one
 * origin for the whole session.
 *
 * WHAT IS DELIBERATELY NOT RESTORED
 * ---------------------------------
 * The unsent tail of feature rows - at most the ~2 minutes since the last
 * progress post. Keeping them would mean writing every row to localStorage
 * as it is produced, which is thousands of writes an hour for the sake of a
 * gap that the session row already makes visible.
 */

const KEY = "focusguard.resume";

/* After this long a stored session is not offered any more.
 *
 * Three hours covers the longest session the study allows (120 minutes) plus
 * a generous interruption. Past that, "resume" would mean stitching this
 * morning onto this afternoon and calling it one sitting, which is not what
 * a session is. */
export const MAX_AGE_MS = 3 * 60 * 60 * 1000;

export function saveResume(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...state, v: 1, savedAt: Date.now() }));
  } catch {
    /* Private window, blocked storage, quota. A session that cannot be
     * resumed is the behaviour we already had; it must not be an error. */
  }
}

export function clearResume() {
  try { localStorage.removeItem(KEY); } catch { /* as above */ }
}

/* Returns the stored session, or null.
 *
 * `participant` is the code the current link names, if any. A stored session
 * belonging to someone else is never offered: on a shared machine, resuming
 * into the previous person's session would file one participant's work under
 * another's code, which is worse than losing it.
 */
export function loadResume(participant = null) {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch { return null; }
  if (!raw) return null;

  let s;
  try { s = JSON.parse(raw); } catch { clearResume(); return null; }

  if (!s || s.v !== 1 || !s.id || !s.participant) { clearResume(); return null; }
  if (!Number.isFinite(s.savedAt) || Date.now() - s.savedAt > MAX_AGE_MS) {
    clearResume();
    return null;
  }
  if (participant && s.participant !== participant) return null;

  // A session with no time left is finished as far as the clock goes, and
  // resuming into zero seconds would hand the participant the rating screen
  // for a session the server never saw complete.
  const total = Number(s.minutes) * 60;
  if (!Number.isFinite(total) || !Number.isFinite(s.taskElapsed)) {
    clearResume();
    return null;
  }
  if (total - s.taskElapsed < 30) { clearResume(); return null; }

  return s;
}

/* Seconds of work still owed, for the "resume?" card and for the clock. */
export function secondsLeft(s) {
  return Math.max(0, Number(s.minutes) * 60 - Number(s.taskElapsed));
}
