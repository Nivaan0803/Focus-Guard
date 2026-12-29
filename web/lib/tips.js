/* What to suggest after an alert, chosen by why it fired.
 *
 * Only ever shown in the "alerts" condition: a tip changes behaviour, so the
 * silent conditions must not see one. Nothing here has been tested for whether
 * it helps. */
const BY_REASON = {
  "phone in view": "Put your phone out of reach, face down.",
  "looking away from screen": "What is the next small step? Write it down, then do it.",
  "face not visible": "Welcome back. Pick up where you left off.",
  "non-task window active": "Close what you do not need and go back to your task.",
  "rapid tab switching": "Pick one window and stay with it for five minutes.",
};
const FALLBACK = "Take one breath, then do the next small step.";
const REPEATED = "That is several alerts close together. Try a 5-minute break, "
  + "then 15 minutes on one thing.";

export const REPEAT_WINDOW_S = 300;
export const REPEAT_COUNT = 3;

/* alertTimes: seconds at which alerts have fired, including this one. */
export function tipFor(reason, alertTimes) {
  const now = alertTimes[alertTimes.length - 1];
  const recent = alertTimes.filter((t) => now - t <= REPEAT_WINDOW_S);
  if (recent.length >= REPEAT_COUNT) return REPEATED;
  return BY_REASON[reason] || FALLBACK;
}
