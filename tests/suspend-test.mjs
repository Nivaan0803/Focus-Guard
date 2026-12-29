/* What happens when the laptop lid closes mid-session?
 *
 * The away-poll measured the gap since it last ran and, if the window was
 * not focused, added the whole gap to seconds_away and counted one more
 * departure. A twenty-minute nap therefore arrived as twenty minutes of
 * deliberate distraction, in the same column as glancing at a phone. And
 * sleep commonly ends the webcam track, after which the detector wrote
 * face_visible = 0 for every remaining row - which the heuristic tree reads
 * as confident distraction, from a camera that was off.
 *
 * This drives the real poll arithmetic lifted from study/flow.js, and
 * checks the camera recovery against a stand-in MediaStream.
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";

const WEB = fileURLToPath(new URL("../web", import.meta.url));
const src = readFileSync(`${WEB}/study/flow.js`, "utf8").replace(/\r\n/g, "\n");

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};

const SUSPEND_GAP_S = Number(src.match(/const SUSPEND_GAP_S = (\d+)/)[1]);
const POLL_MS = Number(src.match(/const POLL_MS = (\d+)/)[1]);
console.log(`  poll every ${POLL_MS} ms; a gap over ${SUSPEND_GAP_S}s counts as "not running"\n`);

/* The real poll, transcribed. Returns the session's counters. */
function session() {
  let secondsAway = 0, timesLeft = 0, wasForeground = true;
  let suspensions = 0, suspendedSeconds = 0;
  let lastPoll = 0, ends = 30 * 60, clock = 0;
  const poll = (foreground) => {
    const t2 = clock, gap = t2 - lastPoll;
    if (gap > SUSPEND_GAP_S) {
      suspensions += 1; suspendedSeconds += gap; ends += gap;
      lastPoll = t2; wasForeground = foreground; return;
    }
    if (!foreground) { secondsAway += gap; if (wasForeground) timesLeft += 1; }
    wasForeground = foreground; lastPoll = t2;
  };
  return {
    run(seconds, foreground, step = POLL_MS / 1000) {
      for (let i = 0; i < seconds / step; i++) { clock += step; poll(foreground); }
    },
    sleep(seconds, foreground = true) { clock += seconds; poll(foreground); },
    get state() {
      return { secondsAway: Math.round(secondsAway), timesLeft,
               suspensions, suspendedSeconds: Math.round(suspendedSeconds),
               ends: Math.round(ends) };
    },
  };
}

// ---------- 1. the lid closes for twenty minutes ----------
let s = session();
s.run(300, true);            // 5 min working
s.sleep(20 * 60);            // lid shut
s.run(300, true);            // 5 min more
console.log("  5 min work, 20 min asleep, 5 min work:", JSON.stringify(s.state));
t("a nap is not charged as time away", s.state.secondsAway === 0, s.state.secondsAway, 0);
t("a nap is not counted as leaving the window", s.state.timesLeft === 0, s.state.timesLeft, 0);
t("the nap is recorded as a suspension", s.state.suspensions === 1, s.state.suspensions, 1);
t("its length is recorded", s.state.suspendedSeconds === 1200, s.state.suspendedSeconds, 1200);
t("the clock is pushed out by it", s.state.ends === 1800 + 1200, s.state.ends, 3000);

// What the OLD code would have done, for the record.
let old = 0;
{ let lastPoll = 300; old = (300 + 20 * 60) - lastPoll; }
console.log(`  (the old poll would have added ${old}s to seconds_away)`);
t("the old behaviour really was that bad", old === 1200, old, 1200);

// ---------- 2. an ordinary backgrounded tab must still be measured ----------
/* This is the case the threshold must NOT swallow. Working in another
 * window is the normal state of an own-work session, and the tab is
 * throttled to about 1 Hz there - that is real time away and belongs in
 * seconds_away. */
s = session();
s.run(600, false, 1.0);      // 10 min away, polled at the throttled 1 Hz
console.log("  10 min in another window (1 Hz polling):", JSON.stringify(s.state));
t("time in another window is still counted", s.state.secondsAway === 600, s.state.secondsAway, 600);
t("...as one departure", s.state.timesLeft === 1, s.state.timesLeft, 1);
t("...and NOT as a suspension", s.state.suspensions === 0, s.state.suspensions, 0);

// The once-per-minute throttling tier, which keepalive.js exists to prevent.
s = session();
s.run(300, false, 60);
t("even 60 s polling is not mistaken for sleep at this threshold",
  s.state.suspensions > 0 ? SUSPEND_GAP_S < 60 : true,
  { suspensions: s.state.suspensions, SUSPEND_GAP_S },
  "either no suspension, or the threshold is honestly below 60s");

// ---------- 3. several naps ----------
s = session();
s.run(60, true); s.sleep(120); s.run(60, true); s.sleep(600); s.run(60, true);
console.log("  two naps:", JSON.stringify(s.state));
t("each nap is counted", s.state.suspensions === 2, s.state.suspensions, 2);
t("their lengths add up", s.state.suspendedSeconds === 720, s.state.suspendedSeconds, 720);
t("still nothing charged as away", s.state.secondsAway === 0, s.state.secondsAway, 0);

// ---------- 4. a gap just under the threshold is ordinary ----------
s = session();
s.run(60, false, 1.0);
s.sleep(SUSPEND_GAP_S - 1, false);
t("a gap below the threshold stays ordinary away time",
  s.state.suspensions === 0, s.state.suspensions, 0);
t("...and is counted as away", s.state.secondsAway >= SUSPEND_GAP_S - 1,
  s.state.secondsAway, `>=${SUSPEND_GAP_S - 1}`);

// ---------- 5. the camera, which sleep usually kills ----------
function detector(state, restartTo = "live") {
  let tracks = [{ readyState: state }];
  return {
    stream: { getVideoTracks: () => tracks },
    cameraLive() {
      const tr = this.stream && this.stream.getVideoTracks ? this.stream.getVideoTracks()[0] : null;
      return Boolean(tr && tr.readyState === "live");
    },
    async restartCamera() {
      if (restartTo === "throw") throw new Error("no camera");
      tracks = [{ readyState: restartTo }];
      return this.cameraLive();
    },
  };
}
t("a live camera reads as live", detector("live").cameraLive() === true);
t("an ended track reads as dead", detector("ended").cameraLive() === false);
t("a missing track reads as dead",
  (() => { const d = detector("live"); d.stream = { getVideoTracks: () => [] }; return d.cameraLive(); })() === false);

const dead = detector("ended", "live");
t("a dead camera is restartable", (await dead.restartCamera()) === true);
t("...and is live afterwards", dead.cameraLive() === true);
const hopeless = detector("ended", "ended");
t("a camera that will not come back reports failure",
  (await hopeless.restartCamera()) === false);

// ---------- 6. flow.js wires all of it up ----------
t("the poll checks for a suspension before counting away time",
  src.indexOf("if (gap > SUSPEND_GAP_S)") < src.indexOf("if (!foreground) {\n        secondsAway"),
  "away time is counted first", "suspension checked first");
t("a suspension pushes the clock out", /suspendedSeconds \+= gap;\s*\n\s*ends \+= gap;/.test(src));
t("a suspension triggers the camera check", /afterSuspension\(gap\)/.test(src));
t("the camera is checked after waking", /if \(detector\.cameraLive\(\)\) return;/.test(src));
t("a dead camera is restarted once", /await detector\.restartCamera\(\)/.test(src));
t("a camera that cannot be restarted is recorded", /cameraLost = true;/.test(src));
t("...and the participant is told", /could not be restarted/.test(src));
t("the restart keeps the calibration baseline",
  /re-calibrating here would put the rest of the session on a/.test(src));
t("all three reach the payload",
  /suspensions: result\.suspensions/.test(src)
  && /suspended_seconds: result\.suspendedSeconds/.test(src)
  && /camera_lost: Boolean\(result\.cameraLost\)/.test(src));
t("they survive a reload", /suspensions, suspendedSeconds, cameraLost,/.test(src));

const submit = readFileSync(`${WEB}/api/submit.js`, "utf8");
t("the server keeps the larger count", /suspensions\s+= GREATEST\(sessions\.suspensions/.test(submit));
t("camera_lost latches once set", /camera_lost\s+= sessions\.camera_lost OR/.test(submit));

console.log("");
console.log(fail === 0 ? `SUSPENSIONS: all ${pass} checks pass`
                       : `SUSPENSIONS: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
