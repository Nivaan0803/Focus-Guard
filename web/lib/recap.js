// Live session recap panel. In memory only: no storage, no network.

const MAX_GAP = 2;       // seconds; longer gaps (hidden tab) are not counted
const REDRAW = 0.5;      // seconds between tick-driven redraws
const MAX_BUCKETS = 120; // timeline resolution; older detail is merged
const MAX_REASONS = 30;

const CSS = `
.recap{background:var(--card);color:var(--ink);border:2px solid var(--green);border-radius:var(--radius);padding:16px;margin:16px 0}
.recap h2{margin:0 0 10px;font-size:1.25rem}
.recap-strip{height:28px;border-radius:8px;background:var(--field);overflow:hidden}
.recap-legend{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:.8rem;color:var(--mute);margin:4px 0 12px}
.recap-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
@media (min-width:640px){.recap-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
.recap-stat{background:var(--field);border-radius:10px;padding:10px 12px}
.recap-stat span{display:block;font-size:.8rem;color:var(--mute)}
.recap-stat b{display:block;font-size:1.7rem;line-height:1.2;font-variant-numeric:tabular-nums}
.recap p{margin:10px 0 0;overflow-wrap:anywhere}
`;

// Matched in order against the detector's reason text.
const PLAIN = [
  [/phone/i, "looking at your phone"],
  [/tab|window/i, "switching to another tab"],
  [/no.?face|face.*(missing|lost|not)|away from (the )?(desk|seat)/i, "leaving the camera view"],
  [/eye.*(clos|shut)|drows|sleep/i, "closing your eyes"],
  [/down|pitch/i, "looking down"],
  [/yaw|side|head.*turn|turned/i, "turning your head away"],
  [/iris|gaze|eyes? (off|away)|looking away/i, "looking away from the screen"],
];

function plain(reason) {
  const text = String(reason ?? "").trim();
  const hit = PLAIN.find(([re]) => re.test(text));
  return hit ? hit[1] : text.slice(0, 60) || "something else";
}

function clock(seconds) {
  const s = Math.floor(seconds + 1e-6); // absorb float drift
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function createRecap(rootEl) {
  const doc = rootEl.ownerDocument || document;
  const el = (tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };

  if (!doc.getElementById("recap-css")) {
    const style = el("style", "", CSS);
    style.id = "recap-css";
    doc.head.appendChild(style);
  }

  const panel = el("section", "recap");
  const strip = el("div", "recap-strip");
  strip.setAttribute("role", "img");
  const legend = el("div", "recap-legend");
  const span = el("span");
  legend.append(el("span", "", "Green: focused. Red: distracted."), span);
  const grid = el("div", "recap-grid");
  const stat = (label) => {
    const box = el("div", "recap-stat");
    const value = el("b");
    box.append(value, el("span", "", label));
    grid.appendChild(box);
    return value;
  };
  const streakEl = stat("Focus streak now");
  const bestEl = stat("Best streak");
  const percentEl = stat("Time focused");
  const countEl = stat("Distractions");
  const reasonEl = el("p");
  const agreeEl = el("p");
  panel.append(el("h2", "", "Your session"), strip, legend, grid, reasonEl, agreeEl);
  rootEl.appendChild(panel);

  let buckets, width, last, drawn, good, total, streak, best, count, reasons, agreed, rated;

  function record(dt, bad) {
    while (dt > 1e-9) {
      let b = buckets[buckets.length - 1];
      if (!b || b.total >= width - 1e-9) {
        if (buckets.length >= MAX_BUCKETS) {
          const merged = [];
          for (let i = 0; i < buckets.length; i += 2) {
            const a = buckets[i], c = buckets[i + 1] || { total: 0, bad: 0 };
            merged.push({ total: a.total + c.total, bad: a.bad + c.bad });
          }
          buckets = merged;
          width *= 2;
        }
        b = { total: 0, bad: 0 };
        buckets.push(b);
      }
      const part = Math.min(dt, width - b.total);
      b.total += part;
      if (bad) b.bad += part;
      dt -= part;
    }
  }

  function draw() {
    const n = buckets.length;
    const stops = buckets.map((b, i) => {
      // A bucket turns red once a quarter of it was distracted.
      const color = b.bad / b.total >= 0.25 ? "var(--red)" : "var(--green)";
      return `${color} ${(i / n) * 100}% ${((i + 1) / n) * 100}%`;
    });
    strip.style.background = n ? `linear-gradient(90deg,${stops.join(",")})` : "var(--field)";
    const percent = total ? `${Math.round((good / total) * 100)}%` : "--";
    strip.setAttribute("aria-label", `Focus timeline, ${percent} focused`);
    span.textContent = `${clock(total)} watched`;
    streakEl.textContent = clock(streak);
    bestEl.textContent = clock(best);
    percentEl.textContent = percent;
    countEl.textContent = String(count);
    let top = null;
    for (const entry of reasons) if (!top || entry[1] > top[1]) top = entry;
    reasonEl.textContent = top
      ? `Most common distraction: ${top[0]}.`
      : "No distractions recorded yet.";
    agreeEl.textContent = rated
      ? `You agreed with ${agreed} of ${rated} alerts.`
      : "No alerts rated yet.";
  }

  function reset() {
    buckets = [];
    width = 0.5;
    last = drawn = null;
    good = total = streak = best = count = agreed = rated = 0;
    reasons = new Map();
    draw();
  }

  reset();

  return {
    tick(t, state) {
      const dt = last === null ? 0 : t - last;
      last = t;
      if (dt > 0 && dt <= MAX_GAP) {
        const bad = state === "bad";
        total += dt;
        if (bad) streak = 0;
        else {
          good += dt;
          streak += dt;
          best = Math.max(best, streak);
        }
        record(dt, bad);
      }
      if (drawn === null || Math.abs(t - drawn) >= REDRAW) {
        drawn = t;
        draw();
      }
    },
    // seconds is accepted for the caller's sake; time comes from tick().
    addEpisode({ reason } = {}) {
      count += 1;
      const key = plain(reason);
      if (reasons.has(key) || reasons.size < MAX_REASONS) {
        reasons.set(key, (reasons.get(key) || 0) + 1);
      }
      draw();
    },
    feedback(yes) {
      rated += 1;
      if (yes) agreed += 1;
      draw();
    },
    reset,
  };
}
