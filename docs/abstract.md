# ISEF abstract — draft

Written 2026-12-10 against the data actually collected. Every figure in
part A is reproducible from `study/` and the database; nothing in it is
estimated. Part B is the version to submit **once participant data exists**
and is written so the gaps are obvious rather than quietly filled.

Section 0 is the plain-language overview. Read part C before submitting either. It is the list of things that cannot
honestly be claimed yet.

---

## 0. Plain overview

One paragraph describing the project as a whole, in ordinary language. Use
it for a board panel, an introduction, or any time someone asks what the
project is. It is not the ISEF abstract - that is section A.

> FocusGuard is a system that tries to tell, from an ordinary laptop webcam,
> when someone has stopped paying attention to their work.
>
> Most attempts at this are tested in a lab: a person is given an artificial
> task, told to act distracted, and the system is scored on whether it
> noticed. That proves very little, because acted distraction looks nothing
> like the real thing. FocusGuard takes the opposite approach. Participants
> work on something they genuinely need to do - an essay, revision, a
> project - for a set period, in their own applications, while a browser
> page sits beside them with the camera on. They are explicitly told not to
> try to look focused.
>
> The page turns each video frame into twelve numbers, such as how far the
> head is turned, how open the eyes are, and whether a phone is visible, then
> throws the frame away. No image is ever stored or sent, and the screen is
> never captured. Those numbers feed rules that score how likely it is that
> attention has drifted, smoothed so one stray frame cannot trigger anything.
>
> To find out what was actually happening, the session occasionally
> interrupts and asks one question: where was your attention just now? That
> answer is the only ground truth in the project, and everything the system
> claims to detect is measured against it rather than against an assumption
> about what distraction looks like.
>
> Participants run one of three kinds of session: one where the system warns
> them when it thinks they have drifted, one where it watches silently, and
> one with no camera at all. Comparing them separates two questions - whether
> distraction can be detected from a webcam, and whether telling somebody
> about it helps them concentrate.

---

## A. The version supported by today's data

**250 words. Engineering category.** Both versions carry the project title
set on 2026-12-10; only the body changes between them.

> **FocusGuard: Detecting Distraction from a Webcam During Real, Self-Directed Work**
>
> Systems that claim to detect distraction from a webcam are usually
> evaluated on acted distraction in laboratory tasks, where the
> participant knows what is being measured. This project asked whether such
> a system can be built to measure unacted distraction during a person's own
> real work, and what has to be true of the instrument before its output
> means anything.
>
> A browser application was built that converts each webcam frame into
> twelve numeric features — head pose, iris offset, eye openness, face and
> phone presence, and five computer-activity measures — and discards the
> frame. Ground truth comes from thought probes: the session interrupts at
> intervals and asks where the participant's attention just was. Participants
> work on their own material for a set period while the page records beside
> them.
>
> Instrument validation produced the measurable results. Sampling runs at a
> 90 ms median while the window is visible and 1000 ms while it is
> backgrounded, a browser limit rather than a software fault. Announcing
> probes with a desktop notification rather than a chime reduced median
> response latency from 270 s to 5 s; a late answer describes a different
> moment and cannot label anything. Widening the labelling window and probe
> frequency raised usable labels from 1.1% to 9.1% of recorded rows.
>
> Four defects were found that silently destroyed data, including a timing
> proxy that discarded 100% of one session's trials. Each is documented with
> the evidence that exposed it.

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
