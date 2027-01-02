/* The demo's decision tree, on made-up samples. Tests the logic, not accuracy. */
import { readFileSync } from "fs";
const source = readFileSync(new URL("../web/lib/decisiontree.js", import.meta.url), "utf8");
const { DecisionTree, measureLight } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));

let checks = 0, failed = 0;
const check = (label, ok) => { checks++; if (!ok) { failed++; console.log("FAIL", label); } };

const base = { calibrated: true, face: true, pitch: 0, yaw: 0, iris: 0, phoneScore: 0, phoneY: 1 };
/* Hold one sample for `seconds` at 10 frames a second and return the last result. */
function hold(patch, seconds, tree = new DecisionTree()) {
  let out;
  for (let i = 0; i <= seconds * 10; i++) out = tree.update({ ...base, ...patch }, i / 10);
  return out;
}

check("plain sitting is focused", hold({}, 5).outcome === "focused");
check("all seven checks and calibration are reported", hold({}, 1).steps.length === 8);
const dark = { mean: 20, white: 0 }, dim = { mean: 60, white: 0 }, backlit = { mean: 150, white: 0.4 };
check("dark is never called distracted", hold({ face: false, light: dark }, 30).outcome === "unsure");
check("dark is never called focused", hold({ light: dark }, 5).outcome === "unsure");
check("missed face in dim light is unsure", hold({ face: false, light: dim }, 30).outcome === "unsure");
check("missed face against a window is unsure", hold({ face: false, light: backlit }, 30).outcome === "unsure");
check("dim but visible is still judged", hold({ yaw: 40, light: dim }, 4).reason === "head turned away");
check("washed out", hold({ light: { mean: 240, white: 0.8 } }, 5).outcome === "unsure");
const pixels = (v) => new Uint8ClampedArray(Array.from({ length: 16 }, (_, i) => (i % 4 === 3 ? 255 : v)));
check("black frame measured", measureLight(pixels(0)).mean === 0);
check("white frame measured", measureLight(pixels(255)).white === 1);
check("phone not counted at once", hold({ phoneScore: 0.8, phoneY: 0.4 }, 1).outcome === "checking");
check("phone held up", hold({ phoneScore: 0.8, phoneY: 0.4 }, 3).reason === "using a phone");
check("phone held low still counts", hold({ phoneScore: 0.8, phoneY: 0.9 }, 10).reason === "using a phone");
check("weak phone ignored", hold({ phoneScore: 0.3, phoneY: 0.4 }, 10).outcome === "focused");
check("short head turn", hold({ yaw: 40 }, 2).outcome === "checking");
check("long head turn", hold({ yaw: -40 }, 4).reason === "head turned away");
check("writing notes allowed", hold({ pitch: -30, iris: 0.4 }, 15).outcome === "checking");
check("looking down too long", hold({ pitch: -30 }, 22).reason === "looking down for a long time");
check("looking up", hold({ pitch: 30 }, 4).reason === "looking up and away");
check("eyes away", hold({ iris: 0.3 }, 4).reason === "eyes off the screen");
check("no face is unsure first", hold({ face: false }, 1).outcome === "unsure");
check("then left", hold({ face: false }, 4).outcome === "distracted");
check("never guesses uncalibrated", hold({ calibrated: false, yaw: 60 }, 30).outcome === "unsure");
check("phone works uncalibrated", hold({ calibrated: false, phoneScore: 0.9, phoneY: 0.3 }, 3).outcome === "distracted");

const tree = new DecisionTree();
hold({ yaw: 40 }, 2.9, tree);
tree.update(base, 3.0);                                  // one dropped frame
check("a single dropped frame keeps the timer", tree.update({ ...base, yaw: 40 }, 3.1).outcome === "distracted");
check("looking back clears it", tree.update(base, 5).outcome === "focused");
check("and restarts the clock", tree.update({ ...base, yaw: 40 }, 5.1).outcome === "checking");

console.log(`${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
