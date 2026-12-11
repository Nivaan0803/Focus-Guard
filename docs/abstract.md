# ISEF abstract — draft

Written 2026-12-10 against the data actually collected. Every figure in
part A is reproducible from `study/` and the database; nothing in it is
estimated. Part B is the version to submit **once participant data exists**
and is written so the gaps are obvious rather than quietly filled.

Section 0 is the plain-language overview. Read part C before submitting either. It is the list of things that cannot
honestly be claimed yet.

---

## 0. Plain overview

Plain language, no figures, no measurement detail. For a board panel, an
introduction, or anyone who asks what the project is. The ISEF abstract is
section A.

> FocusGuard is a system that tries to tell from an ordinary laptop webcam
> when someone has stopped paying attention to their work.
>
> Most attempts at this are tested in a lab. Someone is given an artificial
> task, told to act distracted, and the system is scored on whether it
> noticed. That proves very little, because acted distraction looks nothing
> like the real thing. FocusGuard works the other way round. Participants
> spend a set period on work they genuinely need to do, in their own
> applications, with a browser page open beside them and the camera on.
> They are told plainly not to try to look focused, because a recording of
> someone forcing themselves to concentrate would teach the system nothing.
>
> Each video frame is turned into a handful of measurements and thrown away.
> No image is stored or sent anywhere and the screen is never captured. The
> measurements feed rules that score how likely it is that attention has
> wandered, smoothed so one odd frame sets nothing off.
>
> What the system believes is then checked against what the participant
> says. Every few minutes the session pauses and asks where their attention
> had just been. Those answers are the only ground truth the project has,
> and every claim the system makes is judged against them.
>
> Each participant works through three kinds of session. In one the system
> warns them when it thinks they have drifted, in another it watches without
> interrupting, and in the third the camera stays off. Running all three
> keeps two questions apart, since detecting distraction and doing something
> useful about it are different achievements.

---

## A. The version supported by today's data

Readable prose carrying real technical vocabulary and real numbers. Every
figure traces to `study/` or the database; none is estimated.

The sentence beginning "Detection performance" is what gets added once
participants have run. Everything else already holds.

> **FocusGuard: Detecting Distraction from a Webcam During Real,
> Self-Directed Work**
>
> FocusGuard asks whether an ordinary laptop webcam can tell when someone has
> stopped paying attention to their work. Systems claiming to do this are
> almost always validated on acted inattention during artificial laboratory
> tasks, which establishes little about unprompted drift during real work.
> This project inverts that design. Participants spend a set period on work
> they genuinely need to do, in their own applications, with a browser page
> beside them, and are told explicitly not to try to look focused.
>
> Each frame passes through a MediaPipe Face Landmarker, which returns 478
> facial landmarks and a transformation matrix from which head pitch and yaw
> are recovered as Euler angles relative to a calibrated neutral pose. Iris
> offset, eye openness and a phone found by an EfficientDet-Lite0 detector
> complete the camera signals, and five computer-activity measures complete a
> twelve-feature vector. The frame is then discarded, so no imagery is stored
> or transmitted. An ordered heuristic decision list scores the vector,
> smoothed by an asymmetric exponential filter so no single frame raises an
> alert. Ground truth comes from experience-sampling thought probes every 2
> to 3.5 minutes, whose answers label the preceding minute and train a
> decision-tree classifier.
>
> Validation across 7,653 samples established a 90 ms median sampling
> interval with the window visible and 1,000 ms backgrounded, a browser limit
> rather than a fault, with no interval over 1.2 s and landmarks resolved in
> 92 to 94% of samples. Replacing the audible probe cue with an
> operating-system notification cut median response latency from 270 s to
> 5.2 s, stopping late answers from mislabelling earlier moments. Widening
> the labelling window and probe interval raised usable labelled data from
> 1.1% to 9.1% without further collection. Four defects that silently
> destroyed data were isolated, including a scheduler-latency proxy that
> discarded all 52 valid trials of one session.

---

## B. The version to submit once participants have run

Fill the bracketed figures from the data; do not soften the limitations.

> **FocusGuard: Detecting Distraction from a Webcam During Real, Self-Directed Work**
>
> Distraction-detection systems are typically validated on acted inattention
> in laboratory tasks. This project tested whether distraction can be
> detected from a standard webcam while people work on their own real
> material, where inattention is genuine and unprompted.
>
> [N] participants each completed a [L]-minute session working on work of
> their own choosing. A browser application converted each webcam frame into
> twelve numeric features and discarded the frame; no image was stored or
> transmitted. Ground truth came from thought probes at 2–3.5 minute
> intervals asking where the participant's attention had just been. Probe
> answers labelled the preceding 60 seconds, yielding [M] labelled windows
> across [N] participants.
>
> A decision tree trained on camera-derived features alone achieved [X]%
> accuracy and [Y] F1 on the distracted class, evaluated **leave-one-session-out**
> so that no two windows from one sitting appeared in both training and test.
> Computer-activity features were excluded because in self-directed work they
> track elapsed time rather than attention.
>
> [Headline finding.] Notably, in pilot data the head was *stiller and more
> centred* during self-reported mind-wandering than during on-task work,
> suggesting that rules built on looking-away detect disengagement from the
> screen rather than disengagement of attention.
>
> The binding constraint is labelled windows, not recorded rows: one hour of
> work yields roughly [P] usable labels.

---

## C. What cannot be claimed yet

**There are three probe answers in the entire dataset.** One session has
two, one has one, and one of those three arrived 270 s late and is excluded
by the staleness rule. The 120-row training set is **two labelled moments
sampled sixty times each**, from one person.

So, specifically:

| Do not write | Because |
| --- | --- |
| any accuracy, precision, recall or F1 for detecting distraction | two labelled moments, one participant |
| "the model learned to detect distraction" | nothing has been trained on real labels |
| any claim about people in general | n = 1 for labelled data |
| a measured sampling rate for an hour-long session | the longest clean session is 15 minutes |
| that the system reduces distraction | no alerts arm has produced usable data |

**Row counts are not sample sizes.** 7,653 feature rows sounds like a lot
and is two labelled moments wearing a disguise. Rows inside one 60-second
window are near-copies — lag-1 autocorrelation of head pitch is 0.56 and
0.75 in the two windows — so a random train/test split puts copies of the
same moment on both sides and reports an accuracy that means nothing. Split
by session, or at minimum by probe window.

**What IS citable right now**, all reproducible:

| Figure | Value |
| --- | --- |
| feature rows recorded | 7,653 |
| features per frame | 12 |
| completed own-work sessions | 3 |
| probe answers | 3 |
| sampling median, window visible | 90 ms (target 90 ms) |
| sampling median, window backgrounded | 1000 ms (browser limit) |
| longest gap in any session | 1.2 s |
| face detected | 92–94% of rows |
| probe latency, chime only | 270 s |
| probe latency, desktop notification | 5.2 s |
| label yield before parameter changes | 1.1% of rows |
| label yield after, same data re-derived | 9.1% of rows |
| SART trials lost to a timing proxy | 52 of 52 |

---

## D. The engineering narrative, which is the strongest part

ISEF's engineering category rewards design-test-redesign with evidence.
This project has an unusually good version of that, because every defect
was found by measurement rather than by inspection:

1. **A proxy that measured the wrong thing.** Trials were discarded when the
   scheduler ran late, on the theory that lateness meant a hidden tab. It
   meant a busy main thread — busiest exactly when the camera was on. All 52
   trials of one session were discarded while the participant did the task
   correctly. Fixed by measuring the thing itself: did the digit reach the
   screen, and did the page stay visible.
2. **A question nobody heard.** A chimed probe went unanswered for 270 s. The
   answer honestly described a moment four minutes after the one it was
   applied to. Fixed with desktop notifications (270 s → 5 s) and a
   staleness rule that discards answers given too late.
3. **Data that only existed at the end.** Results uploaded once, after the
   final rating, so anyone who stopped early sent nothing: four consents
   produced no session. Fixed with uploads every two minutes and stage
   tracking, which makes a failed session visible instead of absent.
4. **A signal with no confidence attached.** Phone presence was recorded as a
   bare yes/no at a 0.20 detector threshold; seven of ten detections lasted
   under a second. Fixed by storing the score so any threshold can be
   reapplied to data already collected.

Each of these is a measurement that changed the design. That is the story
the engineering category asks for, and it does not depend on having a
trained model yet.
