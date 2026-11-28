# Research plan — data recorded

Drafted for the Data Collection / Procedures section of the ISEF research
plan, and for answering the SRC's questions about what the study captures.

Accurate as of **2026-11-28**, describing the deployed study. If the software
changes what it records, change this with it.

---

## Data recorded

For each session the study records only numeric measurements derived from the
webcam, never the imagery itself. At short, regular intervals the browser
converts the current video frame into twelve values: whether a face is
detected; head pitch and yaw relative to the participant's calibrated neutral
position; horizontal iris offset; eye openness; whether a mobile phone is
detected in frame; and five measures taken from the computer rather than the
camera — whether the study window holds focus, the rate of window switching,
time spent on the current window, and the elapsed time since the last
keystroke and the last mouse movement. Each video frame is discarded
immediately after these values are computed and is never stored or
transmitted. Phone detection is sampled at a lower rate of approximately three
times per second, with the most recent value carried forward between samples.

The sampling interval is set by the browser and differs between two states.
While the study window is the front window, values are computed approximately
eleven times per second. While the participant is working in another window —
which is the normal state for the whole of an own-work session — the browser
limits background pages to approximately one sample per second, and that is
the rate at which those sessions are recorded. The camera continues to
operate normally in that state; only the sampling frequency is reduced. Both
rates have been measured directly in a pilot session rather than assumed.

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

**Both sampling rates are now measured, on 2026-11-28.** The first pilot
averaged roughly 440 ms between samples because the two computer-vision models
were saturating the browser's main thread; running the phone detector on every
fourth tick fixed it, and the second pilot measured a median gap of **90 ms
exactly** while the window was visible, against the 90 ms target. That figure
is safe to quote as measured.

**The hidden-window rate is the one to be careful about.** The same pilot
measured every gap taken while the study window was hidden at exactly
1000 ms — Chrome's limit on background pages, not a fault in the software. It
matters because hidden is the *working* state in an own-work session, so the
hour of genuine work is recorded at about 1 Hz, roughly 3,000 rows, while the
11 Hz rate only applies when the participant is looking at the study window
and therefore not working. Face detection was unaffected: a face was found in
43 of the 44 hidden samples.

Chrome drops a page hidden for more than five minutes to **one sample per
minute** unless the page qualifies for an exemption, which would reduce an
hour of work to about fifty rows. `web/lib/keepalive.js` takes the documented
WebRTC exemption to prevent that. **This has not yet been confirmed over a
session longer than five minutes hidden** — the pilot was one minute. Before
trusting any hour-long session, run one of at least ten minutes spent working
in another window and check that the hidden-sample gaps stay near 1000 ms and
never approach 60,000 ms.

**Keep this in step with the software.** The claims here are checkable in the
code, and an SRC may ask:

| Claim | Where it is true in the code |
| --- | --- |
| Twelve derived values per frame | `distraction_model.py` FEATURE_NAMES; `web/lib/upload.js` FEATURE_COLUMNS |
| Frame discarded immediately | `web/study/flow.js` `Detector.tick` — nothing retains the canvas |
| Phone sampled at a lower rate | `web/study/flow.js` `PHONE_EVERY` |
| Two sampling rates, set by the browser | `web/study/flow.js` `TICK_MS`; `web/lib/keepalive.js` |
| No screen capture | `getDisplayMedia` appears nowhere in `web/` |
| No keystroke content | only `keyboard_inactivity`, a duration |
| Work category is a fixed list | `web/study/ownwork.js` CATEGORIES; enforced again in `web/api/submit.js` |
| Signature stored as a hash | `consent_receipts.signature_hash` |

**The second paragraph is the one the SRC will read closely.** Keep it even if
the first is trimmed for length.
