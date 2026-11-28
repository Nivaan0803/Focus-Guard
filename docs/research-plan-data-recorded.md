# Research plan — data recorded

Drafted for the Data Collection / Procedures section of the ISEF research
plan, and for answering the SRC's questions about what the study captures.

Accurate as of **2026-11-28**, describing the deployed study. If the software
changes what it records, change this with it.

---

## Data recorded

For each session the study records only numeric measurements derived from the
webcam, never the imagery itself. At approximately 90-millisecond intervals
the browser converts the current video frame into twelve values: whether a
face is detected; head pitch and yaw relative to the participant's calibrated
neutral position; horizontal iris offset; eye openness; whether a mobile phone
is detected in frame; and five measures taken from the computer rather than
the camera — whether the study window holds focus, the rate of window
switching, time spent on the current window, and the elapsed time since the
last keystroke and the last mouse movement. Each video frame is discarded
immediately after these values are computed and is never stored or
transmitted. Phone detection is sampled at a lower rate of approximately three
times per second, with the most recent value carried forward between samples.

At intervals of several minutes the session pauses and asks the participant to
report where their attention was immediately beforehand, selecting from four
fixed options; the response and the time taken to answer are recorded. At the
end of each session the study stores the participant's assigned code, the
experimental condition, the session length, the number of times and total
duration for which the study window lost focus, a self-reported focus rating
from one to ten, and — for sessions in which participants work on their own
material — a category describing the broad type of work, selected from a fixed
list. A consent record is stored separately containing the participant code,
the consent form version, whether the participant is a minor, and a SHA-256
hash of the drawn signature.

## Data not recorded

No image, video frame, or screenshot is stored or transmitted at any point,
and the participant's screen is never captured. No window titles, document
names, web addresses, or file names are recorded. Keyboard and mouse activity
are recorded only as elapsed time since the last event; no keystroke content
is captured. For sessions in which participants work on their own material,
nothing is recorded about that work beyond the fixed category chosen, which
exists as a fixed list specifically to prevent identifying detail being
entered. Participants are identified only by an assigned code; no name is
stored, and the signature image is retained solely on the participant's own
device within the signed consent PDF.

---

## Notes for the author — not for submission

**The 90 ms figure is the design target, not a measured rate.** The one pilot
session recorded so far averaged roughly 440 ms between samples, because the
two computer-vision models were saturating the browser's main thread. That has
been addressed (the phone detector now runs on every fourth tick), but the fix
has not yet been confirmed on real hardware. The wording above describes
intended procedure, which is correct for a plan. Do not quote a sampling rate
as a *measured* figure in results until a clean session has been checked: a
two-minute session should yield roughly 1,300 rows.

**Keep this in step with the software.** The claims here are checkable in the
code, and an SRC may ask:

| Claim | Where it is true in the code |
| --- | --- |
| Twelve derived values per frame | `distraction_model.py` FEATURE_NAMES; `web/lib/upload.js` FEATURE_COLUMNS |
| Frame discarded immediately | `web/study/flow.js` `Detector.tick` — nothing retains the canvas |
| Phone sampled at a lower rate | `web/study/flow.js` `PHONE_EVERY` |
| No screen capture | `getDisplayMedia` appears nowhere in `web/` |
| No keystroke content | only `keyboard_inactivity`, a duration |
| Work category is a fixed list | `web/study/ownwork.js` CATEGORIES; enforced again in `web/api/submit.js` |
| Signature stored as a hash | `consent_receipts.signature_hash` |

**The second paragraph is the one the SRC will read closely.** Keep it even if
the first is trimmed for length.
