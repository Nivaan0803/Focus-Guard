/* Runs the demo's decision tree over self-test rows, for selftest.py.
 * stdin: a list of turns, each a list of rows. stdout: one outcome per row.
 * The tree starts fresh at every turn, so turns do not affect each other. */
import { readFileSync } from "node:fs";
import { DecisionTree } from "./web/lib/decisiontree.js";

const turns = JSON.parse(readFileSync(0, "utf8"));
const n = Number;

const outcomes = turns.map((rows) => {
  const tree = new DecisionTree();
  return rows.map((r) => tree.update({
    calibrated: n(r.calibrated) === 1,
    light: { mean: n(r.light_mean), white: n(r.light_white) },
    face: n(r.face_visible) === 1,
    pitch: n(r.head_pitch), yaw: n(r.head_yaw), iris: n(r.iris_delta),
    phoneScore: n(r.phone_score),
    phoneY: n(r.phone_y),
  }, n(r.time)).outcome);
});

process.stdout.write(JSON.stringify(outcomes));
