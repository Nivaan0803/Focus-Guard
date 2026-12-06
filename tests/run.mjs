/* Run every JavaScript suite and report once.
 *
 * Exists so that "did I break anything?" is one command rather than a
 * remembered list of filenames - the previous arrangement, which is how four
 * suites were lost without anyone noticing they had stopped running.
 */
import { readdirSync } from "fs";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import path from "path";

const here = fileURLToPath(new URL(".", import.meta.url));
const suites = readdirSync(here)
  .filter((f) => f.endsWith("-test.mjs"))
  .sort();

let failed = 0;
for (const f of suites) {
  const r = spawnSync(process.execPath, [path.join(here, f)], { encoding: "utf8" });
  const last = (r.stdout || "").trim().split("\n").pop() || "(no output)";
  if (r.status === 0) {
    console.log(`  ${f.padEnd(26)}${last}`);
  } else {
    failed += 1;
    console.log(`  ${f.padEnd(26)}FAILED`);
    console.log((r.stdout || "").split("\n").filter((l) => l.includes("FAIL")).join("\n"));
    if (r.stderr) console.log(r.stderr.trim().split("\n").slice(0, 6).join("\n"));
  }
}
console.log("");
console.log(failed === 0
  ? `All ${suites.length} suites pass.`
  : `${failed} of ${suites.length} suites FAILED.`);
process.exit(failed === 0 ? 0 : 1);
