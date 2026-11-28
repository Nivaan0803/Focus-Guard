/* Keeps the sampling loop running at ~1 Hz while the study window is hidden.
 *
 * WHY THIS EXISTS
 * ---------------
 * The own-work session asks the participant to work in ANOTHER window for an
 * hour. The study page is therefore hidden for almost the whole session, and
 * hidden is the state we most need to sample: it is when the real work, and
 * the real distraction, happens.
 *
 * Chrome puts a hidden page's timers in one of two buckets:
 *
 *   checked once per SECOND   while the page has been hidden under 5 minutes,
 *                             or WebRTC is in use
 *   checked once per MINUTE   otherwise
 *
 * The pilot of 2026-11-28 measured the first bucket exactly: every gap taken
 * while the window was hidden was 1000 ms, against 90 ms while visible. That
 * session only ran a minute, so it never reached the five-minute cliff.
 *
 * A real hour-long session would. At one tick per minute, fifty minutes of
 * work would yield about fifty feature rows instead of three thousand - an
 * hour of a participant's time for almost no data, and no error anywhere to
 * say so.
 *
 * Chrome's documented escape is WebRTC: "there's an RTCPeerConnection with an
 * 'open' RTCDataChannel or a 'live' MediaStreamTrack". The session already
 * holds a live camera track, so it may already qualify - but the published
 * wording attaches that track to a peer connection, and whether a bare
 * getUserMedia track counts is not stated anywhere I could verify. Rather
 * than bet an hour of collected data on reading an ambiguous sentence
 * generously, this takes the unambiguous branch: two local peer connections
 * wired to each other with one open data channel. Nothing is sent over it and
 * it never leaves the machine - no STUN or TURN server is configured, so
 * negotiation completes on host candidates alone.
 *
 * WHAT THIS DOES NOT DO. It does not beat 1 Hz. Nothing timer-based can: the
 * once-per-second bucket is the best a hidden page gets. Lifting the hidden
 * rate to the 90 ms used while visible would mean reading camera frames in a
 * worker through MediaStreamTrackProcessor and running the models there, which
 * is a different architecture. 1 Hz across an hour is ~3,000 rows of genuine
 * working behaviour, which is ample for this study; 1/min is not.
 *
 * FAILING SOFT IS THE POINT. Every failure path here returns a no-op release
 * function and leaves the session running. A browser without RTCPeerConnection
 * collects at the throttled rate, which is worse data - losing the session
 * outright would be worse still.
 */

const OPEN_TIMEOUT_MS = 3000;

/* Resolves to a release function. Always call it when the session ends:
 * holding peer connections open after that keeps the page out of throttling
 * for no reason and costs the participant battery. */
export async function holdTimerExemption() {
  if (typeof RTCPeerConnection !== "function") {
    return { release: () => {}, held: false, why: "no RTCPeerConnection" };
  }

  let a = null;
  let b = null;
  const release = () => {
    // close() is idempotent, and either may be null if setup threw partway.
    try { a && a.close(); } catch { /* already gone */ }
    try { b && b.close(); } catch { /* already gone */ }
    a = null;
    b = null;
  };

  try {
    a = new RTCPeerConnection();
    b = new RTCPeerConnection();
    // No ICE servers, so these are host candidates on the loopback interface.
    a.addEventListener("icecandidate", (e) => {
      if (e.candidate && b) b.addIceCandidate(e.candidate).catch(() => {});
    });
    b.addEventListener("icecandidate", (e) => {
      if (e.candidate && a) a.addIceCandidate(e.candidate).catch(() => {});
    });

    const channel = a.createDataChannel("focusguard-keepalive");

    const opened = new Promise((resolve) => {
      channel.addEventListener("open", () => resolve(true), { once: true });
      // A browser that never opens the channel must not hang the session
      // start behind this - the exemption is an optimisation, not a
      // precondition for collecting anything.
      setTimeout(() => resolve(false), OPEN_TIMEOUT_MS);
    });

    const offer = await a.createOffer();
    await a.setLocalDescription(offer);
    await b.setRemoteDescription(offer);
    const answer = await b.createAnswer();
    await b.setLocalDescription(answer);
    await a.setRemoteDescription(answer);

    const held = await opened;
    if (!held) {
      release();
      return { release: () => {}, held: false, why: "data channel never opened" };
    }
    return { release, held: true, why: "" };
  } catch (err) {
    release();
    return {
      release: () => {},
      held: false,
      why: (err && err.message) || "negotiation failed",
    };
  }
}
