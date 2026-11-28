/* Alert tone. Replaces the desktop app's pygame/sounddevice alarm.
 *
 * The AudioContext must be created or resumed inside a user gesture or the
 * browser's autoplay policy leaves it suspended and the first alert is silent.
 * unlock() is therefore called from the consent "I agree" click, long before
 * any alert can fire.
 */

let ctx = null;

export function unlock() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
    }
    if (ctx.state === "suspended") ctx.resume();
    return true;
  } catch {
    return false;
  }
}

export function ready() { return Boolean(ctx) && ctx.state === "running"; }

function tones(steps, volume, hold) {
  if (!ctx) unlock();
  if (!ctx) return;
  if (ctx.state === "suspended") ctx.resume();

  const now = ctx.currentTime;
  const gain = ctx.createGain();
  gain.connect(ctx.destination);
  gain.gain.setValueAtTime(0, now);

  steps.forEach(([offset, freq]) => {
    const t = now + offset;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    osc.connect(gain);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + hold - 0.02);
    osc.start(t);
    osc.stop(t + hold);
  });
}

/* Two short rising tones — distinct from a notification chime so it reads as
 * "come back" rather than "you have mail". */
export function beep({ volume = 0.35 } = {}) {
  tones([[0, 660], [0.18, 880]], volume, 0.18);
}

/* A thought probe arriving, which is a question and not a warning.
 *
 * It has to be audibly different from beep() or the two get conflated: in the
 * alerts condition a participant hears beep() when the detector thinks they
 * have drifted, and if a probe sounded the same they would read every probe
 * as an accusation and answer it defensively.
 *
 * So this falls where the alert rises, sits lower, and is quieter and slower.
 * Needed at all because in the own-work session the study window is not the
 * one being looked at, and a silent probe would simply be missed.
 */
export function chime({ volume = 0.22 } = {}) {
  tones([[0, 587], [0.22, 440]], volume, 0.26);
}
