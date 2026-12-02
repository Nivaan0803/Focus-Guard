# The heuristic distraction tree: how it works, the math, and what the data says

This explains the built-in heuristic tree (`HeuristicTree` in
`distraction_model.py`, and its line-for-line port in `web/lib/tree.js`). It
covers the math behind each step and how the tree does on the labelled study
data collected so far.

All numbers in this file can be reproduced with:

```
python analyze_heuristic.py study/training.csv
```

That command also redraws the two figures below:
`docs/figures/heuristic_tree.png` and `docs/figures/heuristic_pose_box.png`.

Data snapshot: `study/training.csv` as fetched on **2026-12-01**.

---

## 1. The tree at a glance

![Heuristic tree flowchart](figures/heuristic_tree.png)

```mermaid
flowchart TD
    P{"1 · phone_present = 1?"} -- yes --> DP["DISTRACTED<br/>phone in view · 0.90"]
    P -- no --> T{"2 · task_tab_active = 0?"}
    T -- yes --> DT["DISTRACTED<br/>non-task window · 0.80"]
    T -- no --> C{"3 · gaze calibrated?"}
    C -- no --> S
    C -- yes --> F{"3a · face_visible = 0?"}
    F -- yes --> DF["DISTRACTED<br/>face not visible · 0.70"]
    F -- no --> L{"3b · |pitch| > 18° or<br/>|yaw| > 22° or |iris| > 0.18?"}
    L -- yes --> DL["DISTRACTED<br/>looking away · 0.75"]
    L -- no --> S{"4 · tab switches/min ≥ 15?"}
    S -- yes --> DS["DISTRACTED<br/>rapid tab switching · 0.55"]
    S -- no --> OK["FOCUSED<br/>on task · 0.65"]
```

The tree runs once per **tick**, meaning once per webcam frame plus
computer-activity sample. Each tick it asks up to six yes/no questions in a
fixed order, and **the first "yes" decides the tick**. If no question says
yes, the tick is *focused*.

The questions fall into three **signal groups**, and a group can be switched
off:

| Group  | Questions | Switched off when |
|--------|-----------|-------------------|
| phone  | 1         | never in the study |
| tab    | 2, 4      | **own-work sessions** (`web/study/ownwork.js`, `DETECTOR_SIGNALS = ["phone", "camera"]`), because the participant works in a different window, so "study tab not active" means *working*, not distracted |
| camera | 3, 3a, 3b | only when gaze has not been calibrated |

---

## 2. The math, step by step

### 2.1 From webcam pixels to numbers (`web/lib/features.js`)

MediaPipe Face Landmarker gives 478 face landmarks, each with *x*, *y*
coordinates normalised to 0–1. Every feature the camera group uses is
built from those landmarks:

**Head pitch and yaw.** MediaPipe also returns a 4×4 transform whose top-left
3×3 block is the head's rotation matrix *R*. Two Euler angles come out of it:

$$
\text{pitch} = \operatorname{atan2}(-R_{21},\, R_{22}) \cdot \tfrac{180}{\pi},
\qquad
\text{yaw} = \arcsin(R_{20}) \cdot \tfrac{180}{\pi}
$$

During calibration the participant looks at the screen normally, and that
pose is stored as the neutral pose $(p_0, y_0)$. Every later reading is a
**difference from neutral**:

$$
\Delta\text{pitch} = p - p_0, \qquad \Delta\text{yaw} = y - y_0
$$

This is why the browser and desktop versions can use different ways of
measuring the angles. Any constant offset between them cancels in the
subtraction.

**Iris offset.** For each eye this measures how far the iris centre sits from
the midpoint between the two eye corners, as a fraction of the eye's width:

$$
\text{offset}_\text{eye} = \frac{x_\text{iris} - \tfrac{1}{2}(x_\text{inner} + x_\text{outer})}{x_\text{outer} - x_\text{inner}}
$$

It is averaged over both eyes and, like pose, taken relative to calibration:
$\Delta\text{iris} = \text{iris} - \text{iris}_0$. A value of 0.18 means the
iris has moved 18% of an eye-width sideways, which is a clear sideways glance.

**Eye openness.** This is lid gap divided by eye width, scaled so a normal
open eye is about 1:

$$
\text{openness} = \operatorname{clamp}_{[0,1]}\!\left(\frac{1}{0.32}\cdot\frac{\text{lid gap}}{\text{eye width}}\right)
$$

The heuristic tree records this value but does not use it.

### 2.2 The tree is a *decision list*

A general decision tree can branch both ways at every node. This one only
ever continues down the "no" side, so it is a **decision list**: an ordered
list of if-then rules. In Boolean form:

$$
\text{distracted} \iff
\underbrace{\text{phone}}_{1}
\;\lor\; \underbrace{\lnot\text{tab}}_{2}
\;\lor\; \underbrace{\text{cal} \land \big(\lnot\text{face} \lor b > 1\big)}_{3}
\;\lor\; \underbrace{\text{switches} \ge 15}_{4}
$$

The order does not change *whether* a tick is distracted, because OR does
not care about order. It does change **which reason is reported** and which
confidence number is attached. For example, a phone in view while looking
away is reported as "phone in view".

### 2.3 The camera rule is a box, measured with a weighted max-norm

Rule 3b says "distracted if $|\Delta\text{pitch}| > 18$ **or**
$|\Delta\text{yaw}| > 22$ **or** $|\Delta\text{iris}| > 0.18$". Dividing each
reading by its threshold puts all three on the same scale, and the rule
becomes a single number:

$$
b = \max\!\left(\frac{|\Delta\text{pitch}|}{18},\; \frac{|\Delta\text{yaw}|}{22},\; \frac{|\Delta\text{iris}|}{0.18}\right),
\qquad \text{looking away} \iff b > 1
$$

$b$ is a **weighted Chebyshev (L∞) distance** from the neutral pose. The
"focused" region $b \le 1$ is a rectangular box: 36° tall, 44° wide and 0.36
eye-widths deep, centred on where the participant looked during calibration.
$b$ also says how close a decision was. At $b = 0.95$ the tick is still
"focused" but only just, while $b = 0.2$ is well inside the box.

Because it uses the max, the rule looks only at the **single worst** axis.
Turning 20° both sideways and down ($b = \max(20/18, 20/22) = 1.11$) counts
the same as turning 20° down alone.

### 2.4 The confidence numbers are fixed constants

Each leaf returns a fixed confidence: 0.90, 0.80, 0.75, 0.70, 0.55 or 0.65.
These are **ranked guesses**, not probabilities measured from data. A phone
in view was judged stronger evidence than rapid tab switching. They are not
calibrated: "0.75" does not mean 75% of such ticks are truly distracted.
Only a trained tree's confidence, which is the class fraction in its leaf,
has that meaning.

### 2.5 From ticks to alerts: the leaky score (`web/lib/score.js`)

A single tick is noisy, so the app never alerts on one. Each tick sets a
target $x_t = 1$ (distracted) or $0$ (focused), and a score $s$ moves part
of the way toward it:

$$
s_{t+1} = s_t + \alpha\,(x_t - s_t)
$$

with $\alpha = 0.45$ while the score is rising ($x_t \ge s_t$) and
$\alpha = 0.18$ while it is falling ($x_t < s_t$).

This is **exponential smoothing**, also called a leaky integrator. If
distraction holds steady from $s = 0$, the formula has a closed form:

$$
s_n = 1 - (1-\alpha)^n = 1 - 0.55^n
$$

* **Time to cross the alert line (0.55):** need $0.55^n \le 0.45$, so
  $n \ge \ln 0.45 / \ln 0.55 = 1.34$. That is **2 ticks**.
* **Time to fall back below 0.55 from 1:** need $0.82^n < 0.55$, so
  $n > \ln 0.55 / \ln 0.82 = 3.01$. That is **4 ticks**.
* **Half-lives:** about 1.2 ticks rising and 3.5 ticks falling.

The asymmetry is intentional. Real distraction is detected fast, and one
stray "focused" tick in the middle of a distraction does not reset the
meter. An alert then also needs the score to stay at or above 0.55 for a
**3 s grace period**, with at least 4 s between alerts. In seconds this
depends on the tick rate: the foreground target is 90 ms, and a
backgrounded window samples at about 1 Hz. Both are now measured: the
foreground median is **90 ms**, dead on target, in all three own-work
sessions, and every gap recorded while a window was genuinely backgrounded
was 1000 ms. The 440-460 ms medians quoted elsewhere are pre-fix figures
from before the phone detector was moved to every fourth tick (2026-11-28);
they survive only in the P08 SART session, which predates it.

---

## 3. What the data says

### 3.1 What the labels are

`study/training.csv` holds **120 labelled rows, 60 focused and 60
distracted**. The labels come from thought probes in **one own-work
session**. A probe offers four answers — `on_task`, `task_related`,
`mind_wandering` and `external` — and the one chosen labels the 60 seconds
of rows before it. `on_task` maps to *focused*; `mind_wandering` and
`external` map to *distracted*; `task_related` ("thinking about the task but
not doing it") maps to neither and its window is dropped, because forcing
the ambiguous middle of the attention literature into a two-class label
would inject noise rather than remove it (`mapProbe` in `web/lib/labels.js`,
overridable at export with `?task_related=`).

| Window | elapsed (s) | Probe answer | Rows |
|--------|-------------|--------------|------|
| A | 263.9 – 322.9 | on task → *focused* | 60 |
| B | 505.9 – 564.9 | mind-wandering → *distracted* | 60 |

So the data contains **2 independent labelled moments**, each sampled 60
times. Section 3.5 explains why this matters for every number below.

### 3.2 Scores for each version of the tree

The positive class is *distracted*. TP = distracted rows correctly flagged,
FP = focused rows wrongly flagged, and so on.

| Signals used | TP | FN | FP | TN | Accuracy | Precision | Recall | Specificity |
|---|---|---|---|---|---|---|---|---|
| phone + tab + camera (full tree) | 60 | 0 | 60 | 0 | 0.50 | 0.50 | 1.00 | **0.00** |
| **phone + camera** (what own-work actually runs) | 10 | 50 | 19 | 41 | **0.43** | 0.34 | **0.17** | 0.68 |
| camera only | 10 | 50 | 15 | 45 | 0.46 | 0.40 | 0.17 | 0.75 |
| phone only | 0 | 60 | 4 | 56 | 0.47 | 0.00 | 0.00 | 0.93 |

Definitions:
precision $= \frac{TP}{TP+FP}$,
recall $= \frac{TP}{TP+FN}$,
specificity $= \frac{TN}{TN+FP}$.
Guessing at random scores 0.50 on this balanced set.

**Finding 1: the full tree flags everything.** In own-work sessions
`task_tab_active` is 0 in all 120 rows, so rule 2 fires on every one. The
full tree gets 100% recall only by calling everything distracted, and its
specificity is 0. This confirms that the app is right to switch the tab
group off for own-work (`DETECTOR_SIGNALS`). The data shows the rule would
be pure noise there.

**Finding 2: with the tab group off, the tree does slightly *worse* than
chance on these two windows.** It caught 10 of 60 mind-wandering rows and
wrongly flagged 19 of 60 on-task rows.

### 3.3 Why: mind-wandering did not look like looking away

![Labelled rows against the camera box](figures/heuristic_pose_box.png)

| | median box score b | rows with b > 1 (face visible) |
|---|---|---|
| self-report *focused* | 0.47 | 10 / 55 |
| self-report *distracted* | **0.24** | 3 / 53 |

During the *mind-wandering* window the head was **stiller and closer to
neutral** than during the *on-task* window. The red crosses cluster near the
centre of the box. The on-task rows spread out more, and some go past the
pitch limit. That fits the participant doing their own project work, which
means looking down at notes or a keyboard, while mind-wandering looked like
staring at the screen.

This shows the limit of a rule based only on where the head points: **the
camera rule detects looking away, and mind-wandering can happen while
looking straight at the screen.** With two windows from one person this is
an observation, not a result, but it is the main thing more data needs to
test.

### 3.4 Why a trained tree would look perfect here and mean nothing

`train_model.py` fits a scikit-learn decision tree. At each node it picks
the split that most reduces **Gini impurity**:

$$
G = 1 - \sum_k p_k^2, \qquad
\text{gain} = G_\text{parent} - \left(\tfrac{n_L}{n} G_L + \tfrac{n_R}{n} G_R\right)
$$

The root here is 60/60, so $G = 1 - (0.5^2 + 0.5^2) = 0.5$.

**Worked example: an honest feature.** The best head-pitch split is
$\Delta\text{pitch} \le 4.56°$:

| | focused | distracted | G |
|---|---|---|---|
| left (≤ 4.56), 72 rows | 21 | 51 | 1 − (0.292² + 0.708²) = 0.413 |
| right (> 4.56), 48 rows | 39 | 9 | 1 − (0.813² + 0.188²) = 0.305 |

Weighted child $G = 0.6 \times 0.413 + 0.4 \times 0.305 = 0.370$, so the gain
is **0.130**.

**The problem: clock features.** Three features split the classes
*perfectly* (child $G = 0$, gain 0.5, the maximum possible):

| Feature | Perfect split at | Correlation with elapsed time |
|---|---|---|
| `keyboard_inactivity` | 451.7 s | +1.00 |
| `time_on_current_tab` | 150.9 s | +0.99 |
| `mouse_inactivity` | 151.5 s | +0.99 |

In an own-work session the participant types and clicks in another window,
which the study tab cannot see, so these counters climb for as long as the
participant stays away. Both labelled windows fall inside one long unbroken
stretch away from the study window, so inside them the counters do nothing
but rise, and they separate the classes only because window B happened
*later* than window A. A trained tree would choose one of them as its root
split, report 100% accuracy, and have learned only that later in the session
means distracted.

**They are not clocks in general, only inside these two windows.** Measured
across all 1,313 task rows of the same session, `keyboard_inactivity` resets
to zero 2 times, `mouse_inactivity` 8 times and `time_on_current_tab` 18
times — every time the participant comes back to the study window — and
their correlation with elapsed time over the whole session is only +0.06,
+0.23 and +0.06. The reason to drop them today is that this particular pair
of windows cannot tell a counter from a clock, not that the features are
worthless. A reset in `keyboard_inactivity` means the participant typed,
which is real evidence of working, so with labelled windows spread across a
session these may turn out to be among the more useful features. Re-check
the correlation per window once there are more of them rather than
excluding them permanently.

**Before training on own-work data, drop the tab and input features**
(`task_tab_active`, `tab_switches_per_min`, `time_on_current_tab`,
`keyboard_inactivity`, `mouse_inactivity`), for the same reason the live
detector already ignores them.

### 3.5 How many data points there really are

The 60 rows in a window are near-copies: lag-1 autocorrelation of head
pitch is 0.56 in window A and 0.75 in window B. Under a simple AR(1) model,
the effective number of independent rows in a window is

$$
n_\text{eff} = n\,\frac{1-\rho}{1+\rho}
\quad\Rightarrow\quad
60 \cdot \tfrac{0.44}{1.56} \approx 17
\quad\text{and}\quad
60 \cdot \tfrac{0.25}{1.75} \approx 9 .
$$

Even that overstates it. The **label** is the same for all 60 rows of a
window, so for "is this person distracted?" there are exactly **2
observations**. Testing a model needs data split **by probe window or by
session**, never randomly by row. A random split puts near-copies of the
same moment in both train and test.

---

## 4. Summary for the write-up

1. The heuristic tree is an ordered rule list. Its camera rule is a box in
   pose space, measured with a weighted max-norm $b$, and its output is
   smoothed by an asymmetric exponential filter before any alert.
2. In own-work sessions the tab rule is structurally wrong. It fired on 100%
   of rows, which the data confirms, and the app already switches it off.
3. On the two labelled windows so far, the camera + phone tree caught 17% of
   mind-wandering rows at a 32% false-alarm rate. The mind-wandering window
   showed a *stiller*, more central head than the on-task window.
4. Training on this data right now would mostly learn elapsed time (clock
   features). Drop the input and tab features, and evaluate by probe window.
5. The binding constraint is still the number of **labelled windows**, not
   the number of rows.

**Next data milestone:** ≥ 10 labelled windows per class, from ≥ 3 people.
That is enough for a leave-one-window-out test and for checking whether the
"stiller head while mind-wandering" pattern holds beyond one session.
