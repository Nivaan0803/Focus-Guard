/* Can the study be opened twice at once?
 *
 * It could. Two tabs meant two cameras and two copies of MediaPipe on one
 * machine - the tick rate has already been lost once to a saturated main
 * thread, at 440 ms against a 90 ms target, taking all 52 of that session's
 * SART trials with it. It also meant two session ids for one sitting, two
 * probe schedules asking the same question twice, and two writers to the
 * single resume token, so a reload resumed into whichever tab saved last.
 *
 * This drives the real lib/singletab.js against stand-ins for both the Web
 * Locks API and localStorage, including the paths where each is missing or
 * broken - because a browser that cannot lock must still run the session.
 */
import { readFileSync } from "fs";
import { fileURLToPath, pathToFileURL } from "url";
import path from "path";

const WEB = fileURLToPath(new URL("../web", import.meta.url));
const MOD = pathToFileURL(path.join(WEB, "lib/singletab.js")).href;

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};
const fresh = async () => (await import(`${MOD}?v=${Math.random()}`)).claimSession;

/* A Web Locks manager that behaves like the real one: exclusive by name,
 * released when the callback's promise settles, ifAvailable returns null
 * rather than queueing. */
function webLocks({ throws = false } = {}) {
  const held = new Set();
  setNavigator({
    locks: {
      request(name, opts, cb) {
        if (throws) return Promise.reject(new Error("lock manager broken"));
        if (held.has(name) && opts && opts.ifAvailable) {
          return Promise.resolve(cb(null));
        }
        held.add(name);
        return Promise.resolve(cb({ name })).then(() => { held.delete(name); });
      },
    },
  });
  return held;
}
/* Node provides its own getter-only `navigator`, so these are installed with
 * defineProperty rather than assignment. */
const setNavigator = (v) =>
  Object.defineProperty(globalThis, "navigator", { value: v, configurable: true, writable: true });
function noLocks() { setNavigator({}); }
function storage() {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  globalThis.addEventListener = () => {};
  return map;
}

// ---------- 1. Web Locks: the first tab wins, the second is turned away ----
let held = webLocks();
let claim = await fresh();
const tabA = await claim();
t("the first tab gets the session", tabA.held === true, tabA.held, true);
const tabB = await claim();
t("the second tab is turned away", tabB.held === false, tabB.held, false);
t("...and gets a release it can call safely", typeof tabB.release === "function");
tabB.release();

// ---------- 2. closing the first tab lets the second in ----------
tabA.release();
await new Promise((r) => setTimeout(r, 0));
const tabC = await claim();
t("after the first closes, the next tab gets in", tabC.held === true, tabC.held, true);
tabC.release();

// ---------- 3. a broken lock manager must not block the study ----------
webLocks({ throws: true });
claim = await fresh();
const broken = await claim();
t("a lock manager that errors still runs the session", broken.held === true, broken.held, true);
t("...and does not throw", true);
broken.release();

// ---------- 4. no Web Locks at all: the localStorage fallback ----------
noLocks();
let map = storage();
claim = await fresh();
const sA = await claim();
t("fallback: the first tab gets the session", sA.held === true, sA.held, true);
t("fallback: a claim is recorded", map.has("focusguard.tab"));
const sB = await claim();
t("fallback: the second tab is turned away", sB.held === false, sB.held, false);

sA.release();
t("fallback: releasing clears the claim", !map.has("focusguard.tab"));
const sC = await claim();
t("fallback: the next tab then gets in", sC.held === true, sC.held, true);
sC.release();

// ---------- 5. fallback: a stale claim from a crashed tab ----------
map = storage();
claim = await fresh();
map.set("focusguard.tab", JSON.stringify({ id: "dead", at: Date.now() - 60000 }));
const afterCrash = await claim();
t("fallback: a stale claim does not lock anyone out",
  afterCrash.held === true, afterCrash.held, true);
afterCrash.release();

map = storage();
claim = await fresh();
map.set("focusguard.tab", JSON.stringify({ id: "alive", at: Date.now() - 2000 }));
const stillAlive = await claim();
t("fallback: a fresh claim is still respected",
  stillAlive.held === false, stillAlive.held, false);

/* The staleness window has to outlast a throttled tab. A backgrounded page
 * beats at about 1 Hz, and working in another window is the NORMAL state
 * for this study, so a window of one or two beats would have the study lock
 * itself out of its own running session. */
const src = readFileSync(`${WEB}/lib/singletab.js`, "utf8");
const beat = Number(src.match(/const BEAT_MS = (\d+)/)[1]);
const stale = Number(src.match(/const STALE_MS = (\d+)/)[1]);
console.log(`\n  fallback heartbeat ${beat} ms, claim goes stale after ${stale} ms`);
t("the stale window is several beats wide", stale >= 4 * beat, stale / beat, ">=4 beats");

// ---------- 6. corrupt storage ----------
map = storage();
claim = await fresh();
map.set("focusguard.tab", "{not json");
const corrupt = await claim();
t("fallback: corrupt storage does not throw", corrupt.held === true, corrupt.held, true);
corrupt.release();

// ---------- 7. flow.js claims it before it can do any damage ----------
const flow = readFileSync(`${WEB}/study/flow.js`, "utf8");
const at = (s) => flow.indexOf(s);
t("the claim happens before the camera starts",
  at("await claimSession()") < at("await detector.start()"),
  "camera starts first", "claim first");
t("the claim happens before consent",
  at("await claimSession()") < at("await gate(app)"),
  "consent first", "claim first");
t("the claim happens before a session id exists",
  at("await claimSession()") < at("await setup(receipt, taskModule)"),
  "setup first", "claim first");
t("the claim happens before the pending queue is flushed",
  at("await claimSession()") < at("flush();   // retry"),
  "flush first", "claim first");
t("a turned-away tab can retry", /claim = await claimSession\(\);/.test(flow));
t("a turned-away tab is told why", /two cameras on the same machine/.test(flow));

console.log("");
console.log(fail === 0 ? `ONE TAB: all ${pass} checks pass` : `ONE TAB: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
