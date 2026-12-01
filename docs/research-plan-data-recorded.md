# Research plan — data recorded

Drafted for the Data Collection / Procedures section of the ISEF research
plan, and for answering the SRC's questions about what the study captures.

Accurate as of **2026-12-01**, describing the deployed study. If the software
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
fixed options; the response and the time taken to answer are recorded. Because
participants in an own-work session are working in another window, the
question is announced by a desktop notification as well as a chime; the
notification displays a generic prompt containing no participant code and
nothing about the work, and permission for it is requested at the start of the
session and may be refused without affecting participation. A response given
more than three minutes after the question appeared is recorded but excluded
from analysis, because it describes a different moment from the one the
question asked about. Measurements are
uploaded periodically while the session runs rather than only at the end, so
that a participant who stops early still contributes the part they completed;
sessions are marked according to whether they ran to completion. At the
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

**Visible and focused are not the same thing, and only visibility matters
for the rate.** A second pilot on 2026-11-29 ran eleven minutes and recorded
5,146 rows. Of the 4,127 task rows, only 16% were taken while the study window
held focus — yet the median gap while *unfocused* was also 90 ms. Chrome
throttles on visibility, not focus, so a window sitting beside the
participant's work is sampled at the full rate even though `task_tab_active`
scores it as away. Only genuinely backgrounded stretches ran at 1000 ms.
Face detection held up either way: 92% of unfocused rows found a face.

Note what this means for `task_tab_active`: a 0 covers both "working in
another window with this one still on screen" and "this window is hidden",
which are very different states. The gap to the next row separates them (~90 ms
versus ~1000 ms) if an analysis needs to.

Chrome drops a page hidden for more than five minutes to **one sample per
minute** unless the page qualifies for an exemption, which would reduce an
hour of work to about fifty rows. `web/lib/keepalive.js` takes the documented
WebRTC exemption to prevent that. **This is still unconfirmed.** The
2026-11-29 pilot's longest genuinely-backgrounded stretch was 146 s, short of
the five-minute threshold, so the cliff was never reached and the guard was
never exercised. Before trusting an hour-long session, check that no gap in it
approaches 60,000 ms.

**Notifications fixed probe latency; yield was still the binding
constraint.** The 2026-11-29 pilot's one probe went unnoticed for 270 s. With
desktop notifications the 2026-12-01 pilot answered one probe in **5 s** and
the other in 144 s. But that session still labelled only 15 of its 1,313 task
rows — **1.1%** — because probes were 4–7 minutes apart, each labelled 15
seconds, and a backgrounded window samples at 1 Hz.

Three parameters were widened on 2026-12-01: probe spacing to 2–3.5 minutes
(~21 per hour instead of ~10), the labelling window to 60 s, and the
staleness cutoff to 180 s. Re-deriving the same pilot gives **120 labelled
rows, 9.1%, evenly split between focused and distracted** — from data already
collected, with no new session.

**Be careful how that number is described.** 120 rows is not 120 independent
observations. They come from two probes in one session: two labelled moments,
sampled 60 times each. Rows within a window are heavily autocorrelated, so any
evaluation that splits them randomly between train and test will report an
accuracy that means nothing. Split by session, or at minimum by probe.

**Each of the three widenings trades accuracy for volume, and the trade is
unmeasured.** Attention can shift inside a 60-second window; a 144-second-late
answer describes a later moment than the one it labels. All three are export
parameters, not collection parameters — `?window=` and `?max_latency=`, with
`latency_ms` kept per probe — so the sensitivity analysis is three downloads.
Run it before quoting any accuracy figure: re-derive at 15/30/60 s and
60/120/180 s and report whether the distracted-class F1 actually improves or
merely the row count does.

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
| Notification carries nothing identifying | `web/lib/notify.js` TITLE and BODY are constants |
| Late answers excluded | `web/lib/labels.js` DEFAULT_MAX_LATENCY_SECONDS |
| Partial sessions retained and flagged | `web/api/schema_progress.sql`; `completed` in the session exports |
| Signature stored as a hash | `consent_receipts.signature_hash` |

**The second paragraph is the one the SRC will read closely.** Keep it even if
the first is trimmed for length.
