/* A personal link must arrive at the session the researcher intended.
 *
 * ?condition= accepted only "alerts" and "no_alerts", so a link carrying
 * label_only fell through to "Choose..." and the participant picked for
 * themselves. Three of the four sessions collected ran as `alerts` that way,
 * and kind=training accepts only label_only - so none of them produced a
 * trainable row. These runs drive the real setup() through each link. */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";

const WEB = fileURLToPath(new URL("../web", import.meta.url));
const src = readFileSync(`${WEB}/study/flow.js`, "utf8");

let pass = 0, fail = 0;
const t = (n, ok, got, want) => {
  if (ok) pass++;
  else { fail++; console.log(`  FAIL ${n}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};

/* flow.js runs main() on import and pulls in MediaPipe, so rather than load
 * it, lift setup()'s preset logic out of the real source and drive that. The
 * point is to catch the list drifting from the <select>, so both come from
 * the file itself. */
const conditions = JSON.parse(
  src.match(/const CONDITIONS = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
const offered = [...src.matchAll(/<option value="([a-z_]+)">/g)].map((m) => m[1]);
const guard = src.match(/if \(CONDITIONS\.includes\(presetCondition\)\) \{/);

console.log("conditions the preset accepts:", conditions);
console.log("conditions the dropdown offers:", offered);

t("the preset is validated against the shared list", !!guard, guard, "CONDITIONS.includes(...)");
t("label_only is accepted by the preset", conditions.includes("label_only"),
  conditions, "includes label_only");
t("the dropdown and the preset agree",
  offered.length === conditions.length && offered.every((c) => conditions.includes(c)),
  { offered, conditions }, "same set");

// The server's own list, so a link can never preset something it would reject.
const submit = readFileSync(`${WEB}/api/submit.js`, "utf8");
const server = JSON.parse(
  submit.match(/const CONDITIONS = new Set\((\[[^\]]*\])\)/)[1].replace(/'/g, '"'));
console.log("conditions the server accepts:", server);
t("the client cannot preset what the server rejects",
  conditions.every((c) => server.includes(c)), { conditions, server }, "subset");

// Now drive the real logic on each link a researcher might send.
const apply = (qs) => {
  const presetCondition = new URLSearchParams(qs).get("condition");
  return conditions.includes(presetCondition) ? presetCondition : "";
};
const cases = [
  ["?participant=P04&condition=label_only&minutes=30", "label_only"],
  ["?condition=alerts", "alerts"],
  ["?condition=no_alerts", "no_alerts"],
  ["?condition=LABEL_ONLY", ""],       // case matters; falls through, not set wrong
  ["?condition=nonsense", ""],
  ["", ""],
];
for (const [qs, want] of cases) {
  const got = apply(qs);
  t(`link "${qs || "(none)"}" -> ${want || "dropdown"}`, got === want, got, want);
}

// And the participant code half of the link, from the real consent source.
const consent = readFileSync(`${WEB}/lib/consent.js`, "utf8");
const pattern = new RegExp(consent.match(/const ID_PATTERN = \/(.+?)\/;/)[1]);
console.log("participant code pattern:", pattern);
for (const [code, ok] of [["P04", true], ["P05", true], ["p04", true],
                          ["PO1", true], ["", false], ["LONGCODE", false]]) {
  const norm = code.trim().toUpperCase();
  t(`code ${JSON.stringify(code)} ${ok ? "accepted" : "rejected"}`,
    pattern.test(norm) === ok, pattern.test(norm), ok);
}

console.log("");
console.log(fail === 0 ? `PERSONAL LINKS: all ${pass} checks pass`
                       : `PERSONAL LINKS: ${fail} FAILED, ${pass} passed`);
process.exit(fail === 0 ? 0 : 1);
