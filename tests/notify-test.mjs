/* lib/notify.js must never be able to break a session, and must never leave a
 * toast on screen after its card is gone.
 *
 * A toast with requireInteraction stays up until something closes it. One
 * left behind would be clicked later in the hour, pulling the participant
 * back to the study window and disturbing the behaviour being measured. */
import { fileURLToPath } from "url";
import { pathToFileURL } from "url";
import path from "path";

const WEB = fileURLToPath(new URL("../web", import.meta.url));
const MOD = pathToFileURL(path.join(WEB, "lib/notify.js")).href;

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};

function install({ permission = "granted", ask = "granted", ctorThrows = false,
                   closeThrows = false, legacyCallback = false } = {}) {
  const state = { made: [], closed: 0, asked: 0, last: null };
  function N(title, opts) {
    state.made.push({ title, opts });
    if (ctorThrows) throw new Error("ServiceWorkerRegistration required");
    const handlers = {};
    const inst = {
      addEventListener: (k, fn) => { handlers[k] = fn; },
      click: () => handlers.click && handlers.click(),
      close() { state.closed += 1; if (closeThrows) throw new Error("close exploded"); },
    };
    state.last = inst;
    return inst;
  }
  N.permission = permission;
  N.requestPermission = (cb) => {
    state.asked += 1;
    if (legacyCallback) { cb && cb(ask); return undefined; }
    return Promise.resolve(ask);
  };
  globalThis.Notification = N;
  return state;
}
const fresh = async () => import(`${MOD}?v=${Math.random()}`);

// --- 1. permission: the happy path ---
let state = install({ permission: "default", ask: "granted" });
let m = await fresh();
t("available when the API exists", m.notificationsAvailable() === true);
t("asks and returns granted", (await m.askNotificationPermission()) === "granted");
t("asked exactly once", state.asked === 1, state.asked, 1);

// --- 2. already decided: do not ask again ---
state = install({ permission: "denied" });
m = await fresh();
t("already denied: returns denied", (await m.askNotificationPermission()) === "denied");
t("already denied: does not re-prompt", state.asked === 0, state.asked, 0);

// --- 2b. THE ONE THAT STRANDS A SESSION: a prompt that is never answered.
// Chrome's quieter UI collapses the request to a bell icon in the address
// bar and leaves the promise pending until it is clicked. The setup button
// awaits this, so an unbounded wait means Start silently does nothing. ---
state = install({ permission: "default" });
globalThis.Notification.requestPermission = () => new Promise(() => {});  // never settles
m = await fresh();
let t0 = Date.now();
let verdict = await m.askNotificationPermission();
let waited = Date.now() - t0;
t("ignored prompt: resolves instead of hanging", verdict === "timeout", verdict, "timeout");
t("ignored prompt: bounded to ~8 s", waited >= 7500 && waited < 11000, waited, "~8000ms");

// An answer given promptly must not be made to wait out the timeout.
state = install({ permission: "default", ask: "granted" });
m = await fresh();
t0 = Date.now();
verdict = await m.askNotificationPermission();
waited = Date.now() - t0;
t("prompt answered at once: returns at once", waited < 500, waited, "<500ms");
t("prompt answered at once: returns the answer", verdict === "granted", verdict, "granted");

// --- 3. the legacy callback form returns undefined, not a promise ---
state = install({ permission: "default", ask: "granted", legacyCallback: true });
m = await fresh();
t("legacy callback form does not hang or throw",
  (await m.askNotificationPermission()) === "default");

// --- 4. no API at all ---
delete globalThis.Notification;
m = await fresh();
t("no API: reports unavailable", m.notificationsAvailable() === false);
t("no API: permission resolves 'unsupported'",
  (await m.askNotificationPermission()) === "unsupported");
let dismiss = m.notifyProbe(() => { throw new Error("must not be called"); });
t("no API: notifyProbe returns a no-op", typeof dismiss === "function");
dismiss();
t("no API: dismissing is safe", true);

// --- 5. granted: the toast, and what it must not contain ---
state = install({ permission: "granted" });
m = await fresh();
let focused = 0;
dismiss = m.notifyProbe(() => { focused += 1; });
t("granted: one toast raised", state.made.length === 1, state.made.length, 1);
const { title, opts } = state.made[0];
console.log(`  toast: ${JSON.stringify(title)} / ${JSON.stringify(opts.body)}`);
t("granted: stays up until dismissed", opts.requireInteraction === true);
t("granted: tagged so ten probes do not stack", opts.tag === "focusguard-probe");
t("granted: re-alerts when it replaces one", opts.renotify === true);
const text = `${title} ${opts.body}`.toLowerCase();
for (const leak of ["p0", "t1", "alerts", "label_only", "homework", "studying",
                    "focus-guard", "focusguard", "distract", "participant"]) {
  t(`granted: toast text does not leak "${leak}"`, !text.includes(leak), text, `no "${leak}"`);
}
state.last.click();
t("granted: click focuses the window", focused === 1, focused, 1);
t("granted: click closes the toast", state.closed === 1, state.closed, 1);
dismiss();
t("granted: dismiss after a click does not throw", true);

// --- 6. answered by keyboard: dismiss must still close it ---
state = install({ permission: "granted" });
m = await fresh();
dismiss = m.notifyProbe(() => {});
t("keyboard answer: toast open", state.closed === 0, state.closed, 0);
dismiss();
t("keyboard answer: dismiss closes it", state.closed === 1, state.closed, 1);

// --- 7. permission not granted: nothing is raised ---
state = install({ permission: "default" });
m = await fresh();
dismiss = m.notifyProbe(() => {});
t("not granted: no toast", state.made.length === 0, state.made.length, 0);
dismiss();

// --- 8. the constructor throws (platforms needing a service worker) ---
state = install({ permission: "granted", ctorThrows: true });
m = await fresh();
let threw = false;
try { dismiss = m.notifyProbe(() => {}); } catch { threw = true; }
t("ctor throws: swallowed", threw === false, threw, false);
t("ctor throws: still returns a dismiss fn", typeof dismiss === "function");
dismiss();
t("ctor throws: dismiss is safe", true);

// --- 9. close() throws ---
state = install({ permission: "granted", closeThrows: true });
m = await fresh();
dismiss = m.notifyProbe(() => {});
threw = false;
try { dismiss(); } catch { threw = true; }
t("close throws: dismiss swallows it", threw === false, threw, false);

// --- 10. onActivate throws: the toast must still close ---
state = install({ permission: "granted" });
m = await fresh();
m.notifyProbe(() => { throw new Error("focus exploded"); });
threw = false;
try { state.last.click(); } catch { threw = true; }
t("onActivate throws: click does not propagate", threw === false, threw, false);
t("onActivate throws: toast still closed", state.closed === 1, state.closed, 1);

// --- 11. a permission granted AFTER the timeout still works: notifyProbe
// reads Notification.permission when it fires, not the earlier verdict. ---
state = install({ permission: "default" });
globalThis.Notification.requestPermission = () => new Promise(() => {});
m = await fresh();
t("late grant: start was not blocked",
  (await m.askNotificationPermission()) === "timeout");
globalThis.Notification.permission = "granted";          // participant clicks the bell
dismiss = m.notifyProbe(() => {});
t("late grant: the next probe still notifies", state.made.length === 1,
  state.made.length, 1);
dismiss();

console.log("");
console.log(fail === 0 ? `PROBE NOTIFICATION: all ${pass} checks pass`
                       : `PROBE NOTIFICATION: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
