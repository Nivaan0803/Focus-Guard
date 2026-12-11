# Generative AI Use — Summary (Application Implementation)

**Project:** FocusGuard: Detecting Distraction from a Webcam During Real, Self-Directed Work

**Prepared:** 2026-11-17 · **Updated:** 2026-12-10 (adds Part 2, 2026-11-28 to 2026-12-10)

---

## What this document covers

This is a summary of the prompts given to a generative AI tool, and the work it
performed, **for the implementation of the study application only.**

A fuller disclosure covering every element of the project — hosting, the
database, the consent documents, the analysis and training scripts, and the
head-pose verification tool — is provided separately as
*Generative AI Use Disclosure — FocusGuard*. Nothing has been omitted here to
conceal it; this document is narrower on purpose.

**In scope:** the browser application participants use, and the server code
that stores and exports what it collects.

**Out of scope:** deployment and hosting, database provisioning, consent
form wording, the Python analysis and model-training scripts, and the
head-pose comparison tool.

## Redaction

Identifying information has been removed per the disclosure instructions:
`[student researcher]`, `[adult sponsor]`, `[sponsor email]`,
`[project directory]`, `[repository]` and `[deployment URL]` replace the
student researcher's name, the sponsor's name and work email, local file paths
containing a Windows username, the repository path, and the public study URL.
In Part 2, `[researcher email]` replaces the student researcher's personal
email address. Participant codes (P02, P03, ...) are pseudonyms and are kept.
No other content has been altered.

## Scope and honesty notes

- **Part 1** covers one working session, 2026-11-09 to 2026-11-17.
- **Part 2** covers 2026-11-28 to 2026-12-10: one long main session, plus a
  second conversation run in parallel from 2026-12-01 for data analysis.
  Part 2's prompts were copied from the tool's saved session logs rather than
  reconstructed from memory.
- A browser study application **already existed** in the project when that
  session began, uncommitted to version control. This document describes what
  was built on top of it. How that earlier code was produced is not something
  this document can speak to.
- This is a **reconstructed summary, not a verbatim export** — the tool
  provides no downloadable prompt log. Prompts are reproduced exactly as
  typed, including spelling errors. Responses are summarised.

---

## Tool

| | |
| --- | --- |
| Tool | Claude (Anthropic), via Claude Code, an agentic command-line interface |
| Model | Claude Opus 5 (Part 1 and most of Part 2); Claude Opus 5.5 (the parallel analysis conversation in Part 2, and a few turns of the main one) |
| Mode | Agentic — the tool wrote files directly, ran the test suite, operated a browser to check the result, and queried the project database. It was not used as a reference the researcher typed code from. |

---

## Part 1 — Summary of prompts and responses (2026-11-09 to 2026-11-17)

### Deciding what the app should do

| # | Prompt | What the AI did |
| --- | --- | --- |
| 1 | `~find a way of testing something like not math but smth more creative that will guive me more data based on distractions so i can get more data, maybe like testing how focused u r` | Read the existing task and data pipeline. Found that every feature row stored the experimental condition in its label column, meaning a model trained on the collected data would have learned to predict which experimental arm a session belonged to rather than whether anyone was distracted. Proposed three replacement tasks with trade-offs and recommended a SART vigilance task; also proposed adding periodic thought probes to supply genuine labels. **The researcher chose the SART and accepted the probes.** |
| 2 | `can you also make a algorithm that collects data by itself using face landmarks online 2ndaery research to collect more data?` | Advised against the approach as stated: labelling data from face landmarks and then training on face landmarks is circular and yields a meaningless accuracy figure. Proposed deriving labels from a different sensor instead. Searched published literature for realistic performance expectations. |

### Building it

Implemented in ten stages, each verified before the next began. The researcher
advanced each stage with a one-word prompt.

| # | Prompt | What the AI did |
| --- | --- | --- |
| 3 | `start` | Extracted the seeded random-number generator into a shared module, after first pinning the existing task's output so the extraction could be proven not to change it. Wrote the SART logic — sequence generation, outcome classification, aggregate statistics — as pure code with no interface, so it could be tested automatically. Wrote the module that converts probe answers into training labels. |
| 4 | `start 4` | Separated the timing harness from the task in the main study flow. Previously one function owned the clock, both timers, the on-screen elements and the arithmetic input handling together, so changing the task meant rewriting the timers. Kept the old task working through the new structure and verified it behaved identically before going further. |
| 5 | `start 5` | Built the SART interface: digit presentation, the 250 ms / 1150 ms timing, and space-bar handling. Added detection for browser tab throttling, so trials the browser skipped while the participant was away are marked unusable rather than counted as errors. |
| 6 | `start 6` | Built the thought probes: an unpredictable schedule, the question card, and the handling that stops the clock while a probe is open. Hid the detector's on-screen verdict during a probe, so the system's own opinion could not influence the participant's self-report. |
| 7 | `start 7` | Styling for the task and the probe card. Rendered the page and inspected it, finding a layout defect in the probe options. |
| 8 | `start` | Extended the data the app sends so trial-level and probe-level records reach the server. Ensured a SART session leaves the arithmetic-specific measures empty rather than filling them with zeros, which would have been indistinguishable from a real score. |
| 9 | `start 9` | Wrote and applied the database migration adding two tables and nineteen columns, then verified the constraints behaved correctly. |
| 10 | `start 10` | Rewrote the upload endpoint to store the new data, with validation that rejects unrecognised values rather than quietly coercing them, and safeguards so a retried upload cannot duplicate records. |
| 11 | `start 11` | Rewrote the export endpoint, adding the labelled training export that converts probe answers into usable labels at download time, so the labelling rules can be adjusted later without re-collecting data. |
| 12 | `start 12` | Updated the analysis scripts for the new task. *(Analysis code is covered in the separate full disclosure.)* |

### Checking it worked

| # | Prompt | What the AI did |
| --- | --- | --- |
| 13 | `sure i guess js make sure u have the test up and running and visual datqa graphs can be made from uit` | Verified the session-completion path produced no invalid values, submitted synthetic sessions to the running site, exported them, produced the analysis charts, then deleted the test data. |
| 14 | `can u run a test session so i can see it work` | Attempted to skip the consent screen by writing a consent record locally. **A safety control blocked this and the AI did not work around it.** Demonstrated the task and probe interface directly instead, creating no consent record and uploading nothing. |
| 15 | `is this using the same detection as the code here` | Compared the browser's detection code against the project's Python implementation. Confirmed the decision rules, thresholds and confidence values are identical and automatically verified, and identified head-pose estimation as the one unverified difference between them. |
| 16 | `what is the best like task to actually detect distraction because in surveys they might not get distracted and stuff so idk` | Argued that mind-wandering during a SART is frequently invisible to a webcam — a still head and forward gaze look identical to being on task — and recommended a naturalistic task for the training block instead. **This recommendation was not implemented.** |

---

### Part 1 — application files written by the AI

New:

| File | Purpose |
| --- | --- |
| `web/study/sart.js` | Sequence generation, outcome classification, aggregates |
| `web/study/sart-task.js` | Presentation, timing, keyboard handling |
| `web/study/probes.js` | Probe scheduling and the question card |
| `web/study/rng.js` | Seeded random numbers, extracted from existing code |
| `web/study/arithmetic-task.js` | Existing task, adapted to the new structure |
| `web/lib/labels.js` | Probe answers to training labels |
| `web/api/schema_sart.sql` | Database migration |

Modified:

| File | Change |
| --- | --- |
| `web/study/flow.js` | Timing harness separated from the task |
| `web/lib/upload.js` | Carries trial, probe and SART data |
| `web/api/submit.js` | Stores the new data |
| `web/api/export.js` | Adds the labelled training export |
| `web/api/_db.js` | One-line fix: empty values were stored as zero, not null |
| `web/selftest.html`, `web/data/parity.json` | Automated checks extended from 28 to 78 |
| `web/study.html` | Styling |

Pre-existing application code **not** written or modified by the AI:
`web/lib/consent.js`, `pdf.js`, `features.js`, `tree.js`, `calibrate.js`,
`score.js`, `vision.js`, `beep.js`, and `web/study/arithmetic.js`.

### Part 1 — verification performed

The AI wrote its own tests and ran them. At completion: **78 automated checks**
in the application's self-test page, passing in a real browser; **53 further
checks** covering the task interface, the probe scheduling and the timing
behaviour; and **70 checks** against the live database covering storage and
export.

Defects the AI found in its own work and corrected include a probe-card layout
error found by rendering the page and looking at it, and a test suite that
could not detect a broken parameter — found by deliberately introducing eight
defects to confirm the tests would catch them, of which one was missed.

---

## Part 2 — Summary of prompts and responses (2026-11-28 to 2026-12-10)

Prompts are copied word for word from the session logs, including spelling
errors. Responses are summarised. Dates are local time.

### A new task: the participant's own real work

| # | Date | Prompt | What the AI did |
| --- | --- | --- | --- |
| 17 | 11-28 | `make the dfata colelction thing like work on smth that is important to you for like one hour, and when u get bored or smth u can get distracted and whatver. make it like "work on smth that u have to do" or word it better like i need to research smth for school then i do that. and make sure they not scared to get distracted for tghe data. once u done give me the link to the website.` | Built the **own-work session**: a 60-minute block where the participant works on their own task in another window. Wrote the participant wording ("Please don't try to look focused") and repeated it in the consent summary. Used a fixed list of work categories instead of a free-text box, so nobody types an assignment title or a teacher's name into the dataset. Switched the window-focus signals off for this task, because there "study window not in front" means *working*. Added a probe chime and the session's own completion message, then deployed. |
| 18 | 11-28 | `can u run a test session so i can see it work` | The browser extension was disconnected, so it ran the real own-work module through a full session without a browser and showed the four screens a participant sees. |
| 19 | 11-28 | `what is the data being collected` | Listed every stored field from the live database. Found that an earlier session's 52 SART trials had all been discarded by the trial-drop rule. |
| 20 | 11-28 | `yes fix it` | Changed the drop rule to test what actually matters (did the digit reach the screen while the page was visible) instead of timer lateness. Ran the phone detector every 4th tick to take load off the page, which had been sampling at 440 ms against a 90 ms target. |

### Pilot sessions run by the researcher

| # | Date | Prompt | What the AI did |
| --- | --- | --- | --- |
| 21 | 11-28 | `ok i ran the pilot, check the data` | Found the pilot had never reached the database: uploads happened only at the very end, so a session closed early sent nothing. Gave a way to check the browser for a stranded copy. |
| 22 | 11-28 | `ok i ran it, check the data` | Confirmed the sampling fix (median gap 440 ms → 90 ms). Found the browser slows a background window to one sample per second, and added `keepalive.js` to stop long background periods from being cut off entirely. Fixed probe counts not being stored for own-work sessions. |
| 23 | 11-29 | `ok i ran it, check the data` | Found the one probe had gone unseen for 270 s. Added a **desktop notification** for probes (`notify.js`), and made the export refuse to label data from a probe answered too late to describe the moment it asked about. |
| 24 | 11-29 | `it is done can u collect the data` | No new session had arrived. Found and fixed a bug in its own earlier change where the notification permission prompt could stop the Start button working. |
| 25 | 11-29 | `what do u want me to run` | Gave a 15-minute test protocol covering the four untested behaviours. |
| 26 | 12-01 | `dun testn` | Probe answered in 5 s with notifications, against 270 s before. Only 1.1% of rows ended up labelled, so it widened the probe spacing, labelling window and staleness cutoff, and made sessions **upload while they run** instead of only at the end. |
| 27 | 12-01 | `can u run these trials or no` | **Declined.** A session is a real person's behaviour and honest self-report; sessions generated by the AI would be fabricated data, indistinguishable from real rows. |

### Recruiting participants

| # | Date | Prompt | What the AI did |
| --- | --- | --- | --- |
| 28 | 12-01 | `i have two participants, conduct an email and aa specialized link for them for the email [researcher email]` | Made **personal links** that prefill the participant code, condition and length. Found and fixed a bug where links quietly ignored the `label_only` condition, which is why most earlier sessions produced no usable labels. Drafted the invitation email (`docs/participant-email.md`). |
| 29 | 12-01 | `can u js generate to more links for po2 and po3` | Two more links; noted which of the two would have to re-sign consent. |
| 30 | 12-01 | `why couldnt u get the results` | Explained that four participants' data never reached the server and could only still exist in their own browsers. |
| 31 | 12-01 | `can u fix it maybe?` | Made every session record **how far it got** (setup, camera failed, calibrating, running, done), so a lost session is visible instead of silent. Data still unsent is sent when the tab closes. |

### Making sessions robust

| # | Date | Prompt | What the AI did |
| --- | --- | --- | --- |
| 32 | 12-05 | `Hey! Just thought that it would be good if you could add a pose button. So that, I could, for example, take a short break, like go to a restroom, and this is not counted as distraction. In addition, what happens if I start the session, but close the website? Does the session get recorded? Try to come up with more questions like this and fix them one-by-one` | Added **Take a break** (the camera stops completely and the session clock is extended by the break) and **I'm finished** (ends early but still completes). Explained what survives if the site is closed mid-session, and listed further failure cases to fix one at a time. |
| 33 | 12-05 | `fix the reload thing` | A reload used to split one sitting into two sessions. Now it offers to **carry on** under the same session, with the clock, probe schedule and row numbering continuing (`resume.js`). |
| 34 | 12-05 | `fix the two tabs thing` | Only one tab can run a session; a second tab says so (`singletab.js`). |
| 35 | 12-05 | `fix the laptop sleep thing` | Time asleep is recorded as a gap rather than counted as distraction, and a camera that dies during sleep is detected instead of logging "face not visible". |
| 36 | 12-05 | `fix the withdrawal thing` | The connection dropped mid-reply; the work was completed and committed on 12-10. Added a researcher-run script (`withdraw.py`) that deletes a participant's data on request and keeps a record that it was done. It is deliberately not a public button, because anyone could delete anyone's data by guessing a participant code. |
| 37 | 12-10 | `fix the phone detection bugs` | Found that 7 of 10 recorded phone detections lasted under a second (noise). Now **stores the detector's confidence** for every row, and counts a phone only when the confidence is at least 0.45 for about 1.1 s in a row. |
| 38 | 12-01 | `can u make the debrief of the test for the participant way shprter` | *(parallel conversation)* Shortened the end-of-session screen to a summary line, the upload status, one sentence about returning the consent form, and the download buttons folded away unless the upload fails. |

### Part 2 prompts that were not about the app

These are listed so nothing appears to be missing. They are covered in the
full disclosure:

- **Research plan wording:** `what is the data being recorded`, `yes make it a paragraph for the research plan`, `what do i do now, and yes save`.
- **Data export and analysis:** `show me all the data and make tables`, `can u make a spreadsheet or smth and make a link`, a pasted to-do list ending `I need my data now...`, and the parallel conversation's analysis prompts (heuristic-tree explanation, diagram, math, and its PDF).
- **Project management:** `gmme lnk`, `what is this commit 295cbe1`, `yes read it and check if it conflicts`, `why commit stuff to github when generating user emails. also make the pdf for later use`, `leave committing to me. also dont do like rando things that dont help the project so it doesnt get confgusing`, and the two prompts that set up the parallel conversation.
- **Abstract and title:** `start the abstract`, `fix the title ...`, `give me the pdf to downlopad it`, `can u hjs make a abstract the overview of the project`. The title change was also applied to the consent form the app shows (`web/consent/consent.json`).
- **This disclosure:** the 11-18 and 12-10 requests to produce it.

### Part 2 — application files written by the AI

New:

| File | Purpose |
| --- | --- |
| `web/study/ownwork.js`, `web/study/ownwork-task.js` | The own-work session |
| `web/lib/notify.js` | Desktop notifications for probes |
| `web/lib/keepalive.js` | Keeps a background window sampling |
| `web/lib/resume.js` | Carry on after a reload |
| `web/lib/singletab.js` | One session per browser |
| `web/api/schema_*.sql` (7 files) | Database migrations: own-work, progress, stage, breaks, suspend, phone score, withdrawals |
| `withdraw.py` | Researcher-run data withdrawal |
| `tests/` (10 suites) | Automated checks for the changes above |

Modified: `web/study/flow.js` (in nearly every change), `web/api/submit.js`,
`web/api/export.js`, `web/lib/upload.js`, `web/lib/labels.js`,
`web/lib/vision.js`, `web/lib/tree.js`, `web/lib/beep.js`,
`web/study/sart-task.js`, `web/study.html`, `web/consent/consent.json`.

### Part 2 — verification performed

The AI wrote a test suite for each change. On 2026-12-10 the eight JavaScript
suites pass with **236 checks** (`node tests/run.mjs`). Two further suites
post to the live deployment under a fake participant code and delete what
they wrote. Several defects were found by the researcher's own pilot sessions
rather than by tests; prompts 21–26 record them.

## Statement

The application implementation described here was substantially written by
generative AI. The researcher directed the work, chose between the design
alternatives presented, and made the decisions involving participant consent
and safety.

In Part 1, no participant data existed. All test data was synthetic,
generated by the AI to confirm the software functioned, and deleted
afterwards. In Part 2, real pilot sessions were collected by the researcher
and the AI read the stored data to find faults. The AI generated no session
data and refused to do so when asked (prompt 27).

*This document was written by the AI at the researcher's request and should be
reviewed, corrected and signed by the researcher before submission.*
