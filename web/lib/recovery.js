/* "Welcome back" card shown after a distraction ends (live demo).
 * Uses the palette in assets/style.css. Stores and sends nothing: the answer
 * goes only to the onFeedback callback. */
import { tipFor } from "./tips.js";

const WHAT = {
  "phone in view": "A phone seemed to be in view",
  "looking away from screen": "You seemed to be looking away from the screen",
  "face not visible": "The camera could not see your face",
  "non-task window active": "Another window seemed to be open instead of your task",
  "rapid tab switching": "There was a lot of switching between tabs",
};

/* The trained tree reports reasons such as "head yaw (deg) 30.00 > 22.00".
 * Map those onto the plain reasons by the feature they start with. */
const TRAINED = [
  ["using a phone", "phone in view"],
  ["looking down", "looking away from screen"],
  ["looking up", "looking away from screen"],
  ["eyes off", "looking away from screen"],
  ["head turned", "looking away from screen"],
  ["phone present", "phone in view"],
  ["face visible", "face not visible"],
  ["head ", "looking away from screen"],
  ["iris offset", "looking away from screen"],
  ["task tab active", "non-task window active"],
  ["tab switches", "rapid tab switching"],
];

function plainReason(reason) {
  if (WHAT[reason]) return reason;
  const hit = TRAINED.find(([prefix]) => String(reason).startsWith(prefix));
  return hit ? hit[1] : "";
}

function duration(seconds) {
  const s = Math.max(1, Math.round(Number(seconds) || 0));
  const part = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (s < 60) return part(s, "second");
  const m = Math.floor(s / 60);
  return s % 60 ? `${part(m, "minute")} ${part(s % 60, "second")}` : part(m, "minute");
}

const CSS = `
.recovery {
  background: var(--card);
  color: var(--ink);
  border: 3px solid var(--green);
  border-radius: var(--radius);
  padding: clamp(18px, 5vw, 32px);
  margin: 0 0 16px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, .28);
  position: relative;
  overflow-wrap: anywhere;
  animation: recovery-in .25s ease-out;
}
.recovery[hidden] { display: none; }
.recovery h2 {
  font-size: clamp(1.8rem, 7vw, 2.6rem);
  margin: 0 0 .4em;
  padding-right: 48px;
}
.recovery p { font-size: 1.1rem; margin: 0 0 .8em; }
.recovery .recovery-tip {
  background: var(--field);
  border-left: 6px solid var(--green);
  border-radius: 8px;
  padding: 14px 16px;
  font-size: 1.25rem;
  font-weight: 700;
}
.recovery .recovery-close {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 44px;
  padding: 0;
  font-size: 1.5rem;
}
.recovery-actions { display: flex; flex-wrap: wrap; gap: 12px; }
.recovery-actions button { flex: 1 1 220px; }
@keyframes recovery-in { from { opacity: 0; transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) { .recovery { animation: none; } }
`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(className, text, onClick) {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

export function createRecovery(rootEl, { onFeedback } = {}) {
  if (!document.getElementById("recovery-css")) {
    const style = el("style", "", CSS);
    style.id = "recovery-css";
    document.head.append(style);
  }

  const card = el("section", "recovery");
  card.hidden = true;
  card.setAttribute("role", "region");
  card.setAttribute("aria-label", "Welcome back");
  // Kept in the page while the card is hidden, so screen readers announce it.
  const live = el("div", "sr-only");
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");

  const what = el("p");
  const tip = el("p", "recovery-tip");
  const counted = el("p", "muted small");
  const alertTimes = [];

  function hide() {
    card.hidden = true;
    live.textContent = "";
  }

  // One answer per card: answering closes it.
  function answer(distracted) {
    hide();
    if (onFeedback) onFeedback(distracted);
  }

  const close = button("recovery-close", "\u00d7", hide);
  close.setAttribute("aria-label", "Close");
  const actions = el("div", "recovery-actions");
  actions.append(
    button("primary", "Yes, I was distracted", () => answer(true)),
    button("", "No, I was focused", () => answer(false)),
  );
  card.append(close, el("h2", "", "Welcome back"), what, tip,
    el("p", "", "Did we get that right?"), actions, counted);
  rootEl.append(live, card);

  function show({ reason, seconds, count } = {}) {
    const key = plainReason(reason);
    alertTimes.push(Date.now() / 1000);
    what.textContent =
      `${WHAT[key] || "You seemed to drift from your task"}, for about ${duration(seconds)}.`;
    tip.textContent = tipFor(key, alertTimes).replace(/^Welcome back\. /, "");
    counted.textContent = count > 0 ? `Alerts so far: ${count}` : "";
    counted.hidden = !(count > 0);
    card.hidden = false;
    live.textContent = `Welcome back. ${what.textContent} ${tip.textContent}`;
  }

  return { show, hide };
}
