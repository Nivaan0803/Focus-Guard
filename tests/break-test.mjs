/* Does a break actually cost the participant nothing?
 *
 * The promise made to them, in the intro and in the consent form, is that
 * pressing "Take a break" stops the camera and the clock together, records
 * nothing, and is not counted against them. Each of those is a separate
 * claim and each can break on its own, so each is checked here against the
 * real markup and the real break arithmetic lifted from study/flow.js. */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";

const WEB = fileURLToPath(new URL("../web", import.meta.url));
const src = readFileSync(`${WEB}/study/flow.js`, "utf8");

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};
const has = (re) => re.test(src);

// ---------- 1. the controls exist and are reachable ----------
t("a break button is on the task screen", has(/id="pause"/));
t("a finish-early button is on the task screen", has(/id="endnow"/));
t("a resume button is on the break card", has(/id="resume"/));
t("break button is wired", has(/pauseBtn\.addEventListener\("click", startBreak\)/));
t("resume button is wired", has(/\$\("#resume"\)\.addEventListener\("click", endBreak\)/));

// ---------- 2. a break really stops everything ----------
const startBreak = src.slice(src.indexOf("const startBreak"), src.indexOf("const endBreak"));
t("break stops the away-poll", /clearInterval\(pollTimer\)/.test(startBreak));
t("break stops the detector tick", /clearInterval\(tickTimer\)/.test(startBreak));
t("break suspends the task", /active\.suspend\(\)/.test(startBreak));
t("break counts itself", /breaksTaken \+= 1/.test(startBreak));
t("break cannot start during a probe", /if \(done \|\| onBreak \|\| probing\) return/.test(startBreak));

// A stopped tick means no rows at all - that is the promise, not a label.
t("no feature rows are written during a break",
  !/tickLabel = PROVENANCE\.BREAK/.test(src) && /clearInterval\(tickTimer\)/.test(startBreak),
  "a BREAK provenance would mean rows were still recorded", "tick stopped");

// ---------- 3. the arithmetic, driven for real ----------
/* These are the four lines endBreak() runs, lifted verbatim so the test
 * fails if any of them is edited. */
/* Slice a function by matching its own braces, rather than guessing at what
 * text follows it. The first version of this test sliced to a landmark that
 * appears earlier in the file, so it silently tested the empty string. */
const body = (name) => {
  /* From startBreak onward: calibrate() declares its own `finish` earlier in
   * the file, and an unscoped indexOf finds that one instead. */
  const from = src.indexOf("const startBreak");
  const start = src.indexOf("const " + name + " = () => {", from);
  if (start < 0) return "";
  let depth = 0;
  for (let j = src.indexOf("{", start); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && --depth === 0) return src.slice(start, j + 1);
  }
  return "";
};
const endBreak = body("endBreak");
t("endBreak was found in the source", endBreak.length > 0, endBreak.length, ">0");
t("endBreak adds the break to breakSeconds", /breakSeconds \+= took/.test(endBreak));
t("endBreak pushes the finish time out by it", /ends \+= took/.test(endBreak));
t("endBreak rebases the away-poll", /lastPoll = now\(\)/.test(endBreak));
t("endBreak restarts the poll", /pollTimer = setInterval\(poll, POLL_MS\)/.test(endBreak));
t("endBreak restarts the detector", /tickTimer = setInterval\(detectorTick, TICK_MS\)/.test(endBreak));

// Simulate a 30-minute session with an 8-minute break in the middle.
let clock = 0;
const now = () => clock;
let ends = 30 * 60, lastPoll = 0, secondsAway = 0, timesLeft = 0;
let breakSeconds = 0, breaksTaken = 0, breakStartedAt = null, wasForeground = true;
const poll = (foreground) => {                     // the real poll's body
  const n = now();
  if (!foreground) { secondsAway += n - lastPoll; if (wasForeground) timesLeft += 1; }
  wasForeground = foreground; lastPoll = n;
};

for (clock = 1; clock <= 600; clock++) poll(true);          // 10 min working
breaksTaken += 1; breakStartedAt = now();                   // -> break
clock += 8 * 60;                                            // 8 min away
const took = now() - breakStartedAt;
breakSeconds += took; ends += took; lastPoll = now();       // <- back
for (let i = 0; i < 600; i++) { clock++; poll(true); }      // 10 min more

console.log(`\n  30-min session, 10 min work, 8 min break, 10 min work:`);
console.log(`    break_seconds ${breakSeconds}   breaks_taken ${breaksTaken}`);
console.log(`    seconds_away  ${secondsAway}   times_left ${timesLeft}`);
console.log(`    finish moved to ${ends}s (was 1800s)`);
t("the break is not counted as time away", secondsAway === 0, secondsAway, 0);
t("the break is not counted as leaving the window", timesLeft === 0, timesLeft, 0);
t("the break is recorded for what it is", breakSeconds === 480, breakSeconds, 480);
t("the clock is pushed out by exactly the break", ends === 1800 + 480, ends, 2280);
t("the participant still owes 30 minutes of work",
  ends - breakSeconds === 1800, ends - breakSeconds, 1800);

// A real absence, with no break pressed, must still be counted.
secondsAway = 0; timesLeft = 0; wasForeground = true; lastPoll = clock;
for (let i = 0; i < 120; i++) { clock++; poll(false); }
console.log(`    after 120 s away WITHOUT pressing break: seconds_away ${secondsAway}, times_left ${timesLeft}`);
t("walking off without the button is still counted", secondsAway === 120, secondsAway, 120);
t("...and counted as one departure", timesLeft === 1, timesLeft, 1);

// ---------- 4. finishing early ----------
t("finishing early is confirmed in the page", /id="endcard"/.test(src));
// Strip comments first: the word "confirmed" appears in one explaining
// exactly why confirm() is not used here.
const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");

t("finishing early does not use confirm()",
  !/(^|[^.\w])confirm\s*\(/.test(code),
  "confirm() blocks the tick and the poll for as long as it is open", "no confirm()");
t("finishing early is recorded", /ended_early: Boolean\(result\.endedEarly\)/.test(src));
t("finishing early still reaches finish()", /endedEarly = true;[\s\S]{0,120}finish\(\)/.test(src));

// ---------- 5. a session that ends mid-break still owes the time ----------
const finishBody = body("finish");
t("finish() was found in the source", finishBody.length > 0, finishBody.length, ">0");
t("finish() closes an open break", /if \(onBreak && breakStartedAt !== null\)/.test(finishBody));
t("finish() stops the break ticker", /clearInterval\(breakTicker\)/.test(finishBody));
t("finish() hides the controls", /\$\("#controls"\)\.hidden = true/.test(finishBody));

// ---------- 6. the participant is told ----------
const intro = readFileSync(`${WEB}/study/ownwork-task.js`, "utf8");
t("the intro mentions the break", /Take a break/.test(intro));
t("the intro says it is not counted", /not counted\s+against you/.test(intro.replace(/\s+/g, " ")));
const consent = JSON.parse(readFileSync(`${WEB}/consent/consent.json`, "utf8"));
const text = consent.summary.join(" ");
t("consent mentions the break", /take a break whenever you need one/i.test(text));
t("consent says nothing is recorded while away", /nothing is recorded while you are away/i.test(text));
t("consent mentions finishing early", /finish early/i.test(text));

console.log("");
console.log(fail === 0 ? `BREAKS: all ${pass} checks pass` : `BREAKS: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
