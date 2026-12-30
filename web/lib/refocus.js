// A short, optional pause for after a distraction: breathe, name the next small
// step, go back. Nothing here is stored or sent; the step lives in memory only.

const SECONDS = 20;
const STYLE_ID = 'refocus-style';

const CSS = `
.rf-offer { width: 100%; min-height: 56px; margin: 0 0 16px; font-size: 1.15rem; }
.rf-overlay {
  position: fixed; inset: 0; z-index: 1000; overflow: auto;
  display: flex; padding: var(--gutter);
  background: var(--bg); color: var(--ink);
}
.rf-panel { margin: auto; width: 100%; max-width: 420px; text-align: center; }
.rf-circle {
  width: min(52vw, 220px); aspect-ratio: 1; margin: 24px auto;
  border-radius: 50%; border: 3px solid var(--green);
  background: var(--card);
  display: flex; align-items: center; justify-content: center;
  animation: rf-breathe 10s ease-in-out infinite;
  font-size: 2.6rem; font-family: var(--mono);
}
@keyframes rf-breathe { 0%, 100% { transform: scale(.82); } 40% { transform: scale(1.08); } }
.rf-panel label { font-size: 1.25rem; margin: 0 0 12px; }
.rf-panel .row { justify-content: center; margin-top: 16px; }
.rf-note {
  position: fixed; z-index: 900;
  right: var(--gutter); bottom: calc(var(--gutter) + env(safe-area-inset-bottom, 0px));
  width: min(320px, calc(100vw - 2 * var(--gutter))); max-height: 45vh; overflow: auto;
  background: var(--card); border: 2px solid var(--amber); border-radius: var(--radius);
  padding: 14px 16px; box-shadow: 0 8px 24px rgba(0, 0, 0, .3);
}
.rf-note p { margin: 0 0 10px; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) { .rf-circle { animation: none; } }
`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(text, className, onClick) {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = el('style', '', CSS);
  style.id = STYLE_ID;
  document.head.append(style);
}

export function createRefocus(rootEl, { onStart, onEnd } = {}) {
  injectStyle();

  let offerButton = null;
  let overlay = null;
  let note = null;
  let timer = 0;
  let returnFocus = null;
  let inerted = [];

  function removeOffer() {
    offerButton?.remove();
    offerButton = null;
  }

  function removeNote() {
    note?.remove();
    note = null;
  }

  // Leave the overlay. Safe to call when it is not open.
  function finish(step) {
    if (!overlay) return;
    clearInterval(timer);
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    overlay = null;
    for (const node of inerted) node.inert = false;
    inerted = [];

    if (step) showNote(step);
    else if (returnFocus?.isConnected) returnFocus.focus();
    returnFocus = null;
    onEnd?.();
  }

  function showNote(step) {
    removeNote();
    note = el('aside', 'rf-note');
    note.setAttribute('aria-label', 'Your next small step');
    const dismiss = button('Dismiss', '', removeNote);
    note.append(el('strong', '', 'Your next small step'), el('p', '', step), dismiss);
    document.body.append(note);
    dismiss.focus();
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = [...overlay.querySelectorAll('input, button')];
    const first = items[0];
    const last = items[items.length - 1];
    const inside = items.includes(document.activeElement);
    if (event.shiftKey && (!inside || document.activeElement === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  function start() {
    if (overlay) return;
    returnFocus = document.activeElement === offerButton ? rootEl : document.activeElement;
    removeOffer();
    removeNote();
    if (returnFocus === rootEl && !rootEl.hasAttribute('tabindex')) rootEl.tabIndex = -1;

    overlay = el('div', 'rf-overlay');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '20-second reset');

    const panel = el('div', 'rf-panel');
    const count = el('div', 'rf-circle', String(SECONDS));
    count.setAttribute('aria-hidden', 'true');
    const skip = button('Skip', '', () => finish());
    const actions = el('div', 'row');
    actions.append(skip);
    panel.append(
      el('h2', '', 'Breathe slowly'),
      el('p', 'muted', `A quiet ${SECONDS} seconds. Skip or press Escape at any time.`),
      count,
      actions,
    );
    overlay.append(panel);

    inerted = [...document.body.children].filter((node) => !node.inert);
    for (const node of inerted) node.inert = true;
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    skip.focus();

    // Count from the clock, so a throttled background tab does not stretch it.
    const endsAt = Date.now() + SECONDS * 1000;
    timer = setInterval(() => {
      const left = Math.ceil((endsAt - Date.now()) / 1000);
      if (left > 0) count.textContent = String(left);
      else askStep(panel);
    }, 250);

    onStart?.();
  }

  function askStep(panel) {
    clearInterval(timer);
    const form = el('form');
    const label = el('label', '', 'What is your next small step?');
    label.htmlFor = 'rf-step';
    const input = el('input');
    input.type = 'text';
    input.id = 'rf-step';
    input.maxLength = 140;
    input.autocomplete = 'off';
    const back = el('button', 'primary', 'Back to work');
    back.type = 'submit';
    const actions = el('div', 'row');
    actions.append(back, button('Skip', '', () => finish()));
    form.append(label, input, actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      finish(input.value.trim());
    });
    panel.replaceChildren(form);
    input.focus();
  }

  return {
    // Show the button. Does nothing while a reset is already offered or running.
    offer() {
      if (overlay || offerButton) return;
      offerButton = button('20-second reset', 'primary rf-offer', start);
      rootEl.append(offerButton);
    },
    // Remove everything, including the note.
    close() {
      removeOffer();
      finish();
      removeNote();
    },
    get active() {
      return overlay !== null;
    },
  };
}
