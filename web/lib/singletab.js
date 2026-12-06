/* Only one tab may run a session at a time.
 *
 * WHY THIS EXISTS
 * ---------------
 * Nothing stopped a participant opening the study twice. Two tabs meant:
 *
 *   Two cameras and two copies of MediaPipe on one machine. The tick rate
 *   has already been lost once to a saturated main thread - a session
 *   recorded at 440 ms against a 90 ms target, and every one of its 52 SART
 *   trials discarded as a result. Two full pipelines is a much larger
 *   version of the same problem, and it degrades the data silently.
 *
 *   Two session ids for one person, each with its own partial row, neither
 *   complete, and no way afterwards to tell they were the same sitting.
 *
 *   Two writers to one resume token. The key is a single localStorage slot,
 *   so the second tab's state overwrites the first's a few seconds later,
 *   and a reload then resumes into whichever tab happened to save last -
 *   with the other tab's session id, elapsed time and row count.
 *
 *   Two probe schedules, asking the same participant the same question
 *   twice at slightly different moments, producing two labels for one
 *   stretch of behaviour.
 *
 * HOW
 * ---
 * The Web Locks API, which exists for exactly this and has the property
 * that makes it worth preferring: the lock is released by the browser when
 * the tab closes or crashes. A lock held in localStorage has to guess
 * whether the holder is dead, and guesses wrong in both directions - a
 * participant locked out by a crashed tab, or two tabs running because the
 * stale window was too short.
 *
 * Where Web Locks is missing the fallback does use localStorage, with a
 * heartbeat, because being approximately right there is better than not
 * checking at all.
 */

const LOCK_NAME = "focusguard-session";
const FALLBACK_KEY = "focusguard.tab";

/* Fallback only. How often the holding tab says it is alive, and how long
 * its claim survives without a heartbeat.
 *
 * STALE_MS is four beats rather than two: a backgrounded tab's timers are
 * throttled to roughly 1 Hz, and a participant working in another window is
 * the normal state for this study, not an exception. Too short a window and
 * the study locks itself out of its own session. */
const BEAT_MS = 3000;
const STALE_MS = 12000;

const nothing = { held: false, release: () => {} };

/* Resolves to { held, release }. `held: false` means another tab has it.
 * Never throws: a browser that cannot lock runs the session rather than
 * refusing to run one. */
export async function claimSession() {
  if (typeof navigator !== "undefined" && navigator.locks
      && typeof navigator.locks.request === "function") {
    return claimWithWebLocks();
  }
  return claimWithStorage();
}

function claimWithWebLocks() {
  return new Promise((resolve) => {
    let release = () => {};
    /* The callback holds the lock for as long as the promise it returns is
     * pending, so it returns one that only `release` settles. Resolving
     * `claimSession` from inside the callback is what lets the caller carry
     * on while the lock stays held. */
    navigator.locks
      .request(LOCK_NAME, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(nothing);
          return undefined;
        }
        return new Promise((done) => {
          release = done;
          resolve({ held: true, release: () => done() });
        });
      })
      .catch(() => resolve({ held: true, release: () => {} }));
    //                        ^ a lock manager that errors must not stop the
    //                          session; running is the old behaviour.
  });
}

function claimWithStorage() {
  const read = () => {
    try {
      const raw = localStorage.getItem(FALLBACK_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  const write = (v) => {
    try { localStorage.setItem(FALLBACK_KEY, JSON.stringify(v)); } catch { /* ignore */ }
  };

  const current = read();
  if (current && Number.isFinite(current.at) && Date.now() - current.at < STALE_MS) {
    return Promise.resolve(nothing);
  }

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  write({ id, at: Date.now() });

  const beat = setInterval(() => {
    const held = read();
    // Another tab took it while this one was throttled; stop claiming it.
    if (held && held.id !== id) { clearInterval(beat); return; }
    write({ id, at: Date.now() });
  }, BEAT_MS);

  const release = () => {
    clearInterval(beat);
    const held = read();
    if (held && held.id === id) {
      try { localStorage.removeItem(FALLBACK_KEY); } catch { /* ignore */ }
    }
  };
  // A close that skips our own release still leaves a claim that goes stale
  // in STALE_MS, but releasing properly makes the other tab usable at once.
  try { addEventListener("pagehide", release); } catch { /* ignore */ }

  return Promise.resolve({ held: true, release });
}
