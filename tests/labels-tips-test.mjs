/* Answers must label the rows from just before the card was on screen, on the
 * rows' own clock, and tips must match why the alert fired. */
import { deriveLabels } from "../web/lib/labels.js";
import { tipFor } from "../web/lib/tips.js";

let pass = 0, fail = 0;
const t = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else { fail++; console.log(`  FAIL ${name}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};

/* 1 row a second. Card 1 is up from 100 to 629 (left unanswered), card 2 from
 * 800 to 805. Task clock for card 2: 800 - 529 = 271. */
const rows = [];
for (let s = 0; s <= 900; s++) {
  const card = (s >= 100 && s <= 629) || (s >= 800 && s <= 805);
  rows.push({ elapsed: s, label: card ? "probe" : "task" });
}
rows.splice(803, 0, { elapsed: 802.5, label: "task" }); // the second ticker
const probes = [
  { probe_index: 0, elapsed: 100, response: "on_task", latency_ms: 529000 },
  { probe_index: 1, elapsed: 271, response: "mind_wandering", latency_ms: 5000 },
];

const out = deriveLabels(rows, probes);
const at = out.rows.map((r) => r.elapsed);
t("a late answer labels nothing", out.counts.stale_probes, 1);
t("the next answer lands before its own card", [at[0], at[at.length - 1]], [740, 799]);
t("no row from while a card was up", at.includes(802.5), false);
t("all distracted", [out.counts.distracted, out.counts.focused], [60, 0]);

const unmatched = deriveLabels(rows, [{ probe_index: 0, elapsed: 100, response: "on_task", latency_ms: 90000 }]);
t("an answer with no matching card is dropped", unmatched.counts.labelled, 0);

const noCards = deriveLabels(rows.map((r) => ({ ...r, label: "task" })),
  [{ probe_index: 0, elapsed: 200, response: "on_task", latency_ms: 4000 }]);
t("without card rows the probe time is used", noCards.counts.focused, 61);

t("phone tip", tipFor("phone in view", [10]).includes("phone"), true);
t("unknown reason still gets a tip", tipFor("head yaw 30 > 22", [10]).length > 0, true);
t("three in five minutes suggests a break", tipFor("phone in view", [10, 100, 200]).includes("break"), true);
t("spread out does not", tipFor("phone in view", [10, 400, 800]).includes("break"), false);

console.log(fail === 0 ? `LABEL CLOCK AND TIPS: all ${pass} checks pass`
                       : `LABEL CLOCK AND TIPS: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
