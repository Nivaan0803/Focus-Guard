/* The demo's heuristic decision tree.
 *
 * Every check is run on every frame and reported, so the screen can show the
 * whole reasoning and not just a verdict. It never guesses: when it cannot see
 * enough to judge, it says so. Times are in seconds, not frames, so a slow
 * computer behaves like a fast one.
 *
 * The limits below were chosen by hand and have NOT been validated on people.
 * The demo records nothing, and the study does not use this file.
 */

export const LIMITS = Object.freeze({
  phoneScore: 0.45,   // how sure the detector must be
  phoneSeconds: 2,    // phone held up this long
  phoneHeldBelow: 0.7, // box centre above this share of the picture = held up
  goneSeconds: 3,     // no face this long
  yaw: 22, turnSeconds: 3,
  pitch: 18, upSeconds: 3, downSeconds: 20, // down is allowed longer: notes
  iris: 0.18, eyeSeconds: 3,
  dropout: 0.5,       // a gap shorter than this does not restart a timer
  // Brightness of the whole picture, 0 (black) to 255. The face alone is not
  // used, so that skin tone is never mistaken for bad lighting.
  tooDark: 40, dim: 70, tooBright: 220,
  glare: 0.25,        // share of the picture that is almost pure white
});

/* Brightness of a picture from its RGBA bytes: the mean, and how much of it is
 * blown out. A small copy of the frame is enough. */
export function measureLight(rgba) {
  let sum = 0, white = 0;
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const luma = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    sum += luma;
    if (luma > 245) white++;
  }
  return { mean: sum / n, white: white / n };
}

export const OUTCOMES = Object.freeze({
  focused: "focused", checking: "checking", distracted: "distracted", unsure: "unsure",
});

export class DecisionTree {
  constructor(limits = LIMITS) {
    this.limits = limits;
    this.reset();
  }

  reset() { this.timers = {}; }

  /* Seconds that `active` has been true, forgiving a single dropped frame. */
  held(key, active, t) {
    const timer = this.timers[key];
    if (active) {
      if (!timer || t - timer.last > this.limits.dropout) this.timers[key] = { since: t, last: t };
      else timer.last = t;
      return t - this.timers[key].since;
    }
    if (timer && t - timer.last > this.limits.dropout) delete this.timers[key];
    return 0;
  }

  /* sample: {calibrated, face, pitch, yaw, iris, phoneScore, phoneY}
   * light is from measureLight; pitch is below zero when looking down; phoneY is 0 (top) to 1 (bottom).
   * Returns {outcome, reason, since, steps:[{id, question, answer, state}]}. */
  update(sample, t) {
    const L = this.limits;
    const steps = [];
    const found = []; // {outcome, reason, since}, in order of the tree

    const judge = (id, question, active, seconds, limit, reason, idle) => {
      const forSeconds = this.held(id, active, t);
      let state = "pass";
      if (active) {
        state = forSeconds >= limit ? "fail" : "wait";
        found.push({
          outcome: state === "fail" ? OUTCOMES.distracted : OUTCOMES.checking,
          reason,
          since: t - forSeconds,
        });
      }
      steps.push({
        id, question, state,
        answer: active ? `${seconds}, for ${forSeconds.toFixed(0)} s (flags at ${limit} s)` : idle,
      });
    };
    const skip = (id, question, why) => {
      this.held(id, false, t);
      steps.push({ id, question, state: "skip", answer: why });
    };

    // 1. Lighting decides how far the camera can be trusted.
    const light = sample.light ?? { mean: 128, white: 0 };
    const problem = light.mean < L.tooDark ? "too dark"
      : light.mean > L.tooBright ? "too bright" : "";
    const weak = light.mean < L.dim ? "the room is dim"
      : light.white > L.glare ? "a bright light is in the picture" : "";
    steps.push({
      id: "light", question: "Is the lighting good enough?",
      state: problem ? "fail" : weak ? "wait" : "pass",
      answer: problem ? `${problem}: add light in front of you, not behind`
        : weak ? `${weak}, so this is less reliable` : "yes",
    });
    // A face missed in poor light says nothing about the person.
    const blind = Boolean(problem) || (!sample.face && Boolean(weak));

    // 2. A phone can be judged even with no face in the picture.
    const seen = sample.phoneScore >= L.phoneScore;
    const heldUp = seen && sample.phoneY <= L.phoneHeldBelow;
    judge("phone", "Is a phone being held up?", heldUp, "yes", L.phoneSeconds, "using a phone",
      seen ? "a phone is visible but low, so not counted" : "no phone");

    // 3. Is there a face to judge?
    if (blind) skip("gone", "Has the face left the picture?", "lighting is too poor to say");
    else judge("gone", "Has the face left the picture?", !sample.face, "no face", L.goneSeconds,
      "face not visible", "face found");

    const usable = !blind && sample.face && sample.calibrated;
    steps.push({
      id: "ready", question: "Is the camera calibrated?",
      state: sample.calibrated ? "pass" : "wait",
      answer: sample.calibrated ? "yes" : "no: face the screen and press Recalibrate",
    });

    if (usable) {
      // 4. Head turned
      judge("turn", "Is the head turned away?", Math.abs(sample.yaw) > L.yaw,
        `${Math.abs(sample.yaw).toFixed(0)}° to the side`, L.turnSeconds, "head turned away",
        `${Math.abs(sample.yaw).toFixed(0)}° (limit ${L.yaw}°)`);
      // 5. Head down, with a long allowance for writing
      const down = sample.pitch < -L.pitch;
      judge("down", "Looking down for too long?", down, "head down", L.downSeconds,
        "looking down for a long time", "not looking down");
      // 6. Head up
      judge("up", "Looking up and away?", sample.pitch > L.pitch, "head up", L.upSeconds,
        "looking up and away", "no");
      // 7. Eyes. Looking down moves the iris too, so that case is left to step 5.
      if (down) skip("eyes", "Are the eyes off the screen?", "not judged while looking down");
      else judge("eyes", "Are the eyes off the screen?", Math.abs(sample.iris) > L.iris,
        "eyes to the side", L.eyeSeconds, "eyes off the screen", "on the screen");
    } else {
      const why = blind ? "needs better light" : sample.face ? "needs calibration" : "needs a face";
      for (const [id, q] of [["turn", "Is the head turned away?"], ["down", "Looking down for too long?"],
        ["up", "Looking up and away?"], ["eyes", "Are the eyes off the screen?"]]) skip(id, q, why);
    }

    const fail = found.find((f) => f.outcome === OUTCOMES.distracted);
    if (fail) return { ...fail, steps };
    if (!usable) {
      return { outcome: OUTCOMES.unsure, since: t, steps,
               reason: blind ? `lighting: ${problem || weak}`
                 : sample.face ? "camera not calibrated" : "cannot see a face" };
    }
    if (found.length) return { ...found[0], steps };
    return { outcome: OUTCOMES.focused, reason: "every check passed", since: t, steps };
  }
}
