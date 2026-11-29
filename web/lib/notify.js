/* Raises a desktop notification when a thought probe needs answering.
 *
 * WHY THIS EXISTS
 * ---------------
 * The own-work session asks the participant to spend an hour on their own real
 * work in another window. The probe card therefore opens in a window they are
 * not looking at, and a chime from a background window is easy to miss.
 *
 * The 2026-11-29 pilot measured the cost exactly: the probe opened at 296 s
 * and was answered at 566 s. The answer was honest about where the
 * participant's attention was when they finally read it, four and a half
 * minutes after the question was asked about a different moment. A probe
 * answered that late cannot label anything (lib/labels.js now discards it),
 * so that session produced one scheduled probe and zero usable labels.
 *
 * A desktop notification is drawn by the operating system on top of whatever
 * the participant is working in, so the question arrives when it is asked.
 * That is the whole intent: it is not a reminder or a nag, it is the only way
 * the retrospective question's "just now" can mean what it says.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 * --------------------------------
 * It carries no participant code, no condition, no work category and no
 * measurements. A desktop notification can be read by anyone looking at the
 * screen, including over a shoulder or in a shared room, and may be retained
 * in an OS notification centre after the session ends. The text is the same
 * for every participant.
 *
 * It never gates the session. No permission, a denied permission, a browser
 * without the API, a platform that silently drops non-persistent
 * notifications: every path returns and the session carries on with the chime
 * alone, which is what the pilot already had. Asking the participant to fix
 * their notification settings mid-session would cost more data than the
 * notification saves.
 */

/* Generic on purpose - see the note above about who can read a toast. */
const TITLE = "Quick question";
const BODY = "Click here to answer where your attention was just now.";

export function notificationsAvailable() {
  return typeof Notification === "function";
}

/* Must be called from a user gesture: Chrome rejects
 * Notification.requestPermission() without user activation, and Safari
 * requires it. The study's setup button is that gesture.
 *
 * Resolves to the resulting permission string, or "unsupported". Never
 * rejects, and never throws - a browser that treats the legacy callback form
 * as mandatory returns a promise-less value, which the Promise.resolve
 * absorbs.
 */
export async function askNotificationPermission() {
  if (!notificationsAvailable()) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    return (await Promise.resolve(Notification.requestPermission())) || "default";
  } catch {
    return "default";
  }
}

/* Shows the notification and returns a dismiss function.
 *
 * `onActivate` fires when the participant clicks the notification, which is
 * the caller's cue to focus the window so the card is actually on screen.
 *
 * ALWAYS call the returned dismiss function once the probe is answered,
 * whatever answered it. requireInteraction keeps the toast up until something
 * removes it, so a card answered with the keyboard would otherwise leave a
 * question hanging on screen for the rest of the hour - and the participant
 * would eventually click it, focusing the study window for no reason and
 * disturbing the very behaviour being measured.
 */
export function notifyProbe(onActivate) {
  if (!notificationsAvailable() || Notification.permission !== "granted") {
    return () => {};
  }

  let n = null;
  try {
    n = new Notification(TITLE, {
      body: BODY,
      // Collapses onto the previous one instead of stacking a tenth toast
      // over an hour-long session.
      tag: "focusguard-probe",
      // Re-alert even when the tag replaces an existing toast.
      renotify: true,
      // The participant is working elsewhere; a toast that fades after a few
      // seconds is the problem this module exists to solve.
      requireInteraction: true,
      silent: false,
    });
  } catch {
    // Some platforms throw for non-persistent notifications (notably where a
    // service worker is required). Chime only.
    return () => {};
  }

  n.addEventListener("click", () => {
    try { onActivate && onActivate(); } catch { /* caller's problem, not ours */ }
    try { n.close(); } catch { /* already gone */ }
  });

  return () => {
    try { n.close(); } catch { /* already gone */ }
  };
}
