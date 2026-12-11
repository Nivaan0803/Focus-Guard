# ISEF registration form — AI and dataset questions

## Short answers, for the form fields

**Did your project involve the use of AI and/or Machine Learning? — Yes**

> The project uses two pre-trained Google models as components: MediaPipe
> Face Landmarker (478 facial landmarks and head pose) and EfficientDet-Lite0
> (phone detection). I also train a scikit-learn decision-tree classifier on
> data I collected myself, labelled by participants' thought-probe answers.
> Claude (Anthropic) was used during development to help write and review
> code and documentation; the research question, study design and
> interpretation of results are my own.

**Did your project involve datasets (not created by you)? — Yes**

> No external dataset was analysed; all data were collected by me from
> consenting participants. However, the two pre-trained models I use were
> trained by Google on datasets I did not create: EfficientDet-Lite0 on COCO
> (cocodataset.org) and MediaPipe Face Landmarker on Google's face datasets.
> Both models are publicly available and free to download.

Longer versions below, if a judge asks follow-ups or the form allows more
room.

---

Paste-ready answers. Both are written to over-disclose rather than
under-disclose: an SRC would far rather read an explanation it did not need
than discover something that was left out.

---

## Long version: AI and Machine Learning

**Answer: Yes.**

> Yes, in three separate ways.
>
> **1. Pre-trained models used as components.** Two published models run
> inside the application and were used exactly as distributed, with no
> training or fine-tuning by me. MediaPipe Face Landmarker (Google) returns
> 478 facial landmarks and a facial transformation matrix for each video
> frame, from which the project computes head pitch and yaw, iris offset and
> eye openness. EfficientDet-Lite0 (Google, TensorFlow Lite) detects whether
> a mobile phone is visible in frame.
>
> **2. A classifier trained by me.** A decision tree
> (scikit-learn DecisionTreeClassifier) is trained on data I collected in
> this study: webcam-derived features labelled by participants' own
> thought-probe answers. The detection rules currently running in the live
> application are a hand-written heuristic decision list, not a learned
> model; the trained classifier is evaluated against it.
>
> **3. Generative AI used during development.** Claude (Anthropic) was used
> to help write and review the browser application, the analysis scripts and
> the project documentation. The research question, study design, protocol
> and interpretation of results are my own. A written disclosure of this use
> is in my notebook together with the interaction records.

**Tools to cite:**

| Tool | Publisher | Role |
| --- | --- | --- |
| MediaPipe Face Landmarker (`face_landmarker.task`) | Google | 478 facial landmarks + transformation matrix, per frame |
| EfficientDet-Lite0 (`efficientdet_lite0.tflite`) | Google / TensorFlow Lite | mobile-phone detection |
| scikit-learn `DecisionTreeClassifier` | scikit-learn developers | classifier trained on my collected data |
| Claude (Opus 5 / 5.5) | Anthropic | development assistance; see the disclosure document |

---

## Long version: datasets

**Answer: Yes** — indirectly, and the distinction is worth stating plainly.

> No external dataset was analysed in this project. Every measurement
> analysed was collected by me, from consenting participants, using the
> application I built.
>
> However, the two pre-trained models the project uses were trained by their
> publishers on datasets I did not create:
>
> - **EfficientDet-Lite0** was trained on the COCO dataset (Common Objects in
>   Context), which is publicly available at cocodataset.org. The project
>   uses only its "cell phone" class.
> - **MediaPipe Face Landmarker** was trained by Google on face datasets
>   described in its published model card. The model itself is publicly
>   distributed by Google.
>
> Both models are publicly available and free to download. They are used as
> published, and are redistributed with the project in the form Google
> publishes them.

**Before submitting, verify two things yourself** rather than taking the
above on trust: open the MediaPipe Face Landmarker model card on Google's
site and confirm what it says about training data and licence, and confirm
the EfficientDet-Lite0 model card names COCO. Both are one search away, and
a judge may ask you directly which datasets the models you shipped were
trained on.

---

## The requirement that is easy to miss

The form says:

> *If you interacted with an AI chatbot, then make sure you bring the
> transcript of your interaction to the fair in your notebook.*

That asks for **the transcript**, not a summary.

`docs/ai-use-disclosure.md` is a summary, written because a full downloadable
prompt log was not available at the time. That may be accepted, since the
disclosure instructions allow a summary where a log is unavailable, but it
is not literally what this sentence asks for.

Do this before the fair:

1. Export or save the full conversation history from every AI tool used.
2. Print it, or have it accessible in the notebook alongside the summary.
3. Keep the summary too. It is more readable than a raw transcript and
   shows you understood what was done, which the transcript alone does not.

If the full history genuinely cannot be exported, say so in writing in the
notebook, state why, and point to the summary. An unexplained gap looks far
worse than an explained one.
