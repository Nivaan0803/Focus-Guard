# Participant invitation email

Template for recruiting an own-work session. Keep it short: a participant who
skims a long email arrives at the study with the wrong idea of what is wanted,
and the one thing that ruins this session is someone trying to look focused.

**Before sending, check two things.** That `web/consent/consent.json` is the
SRC-approved version and `pdfPresent` is true — the draft form says on every
page that it is not for use with participants. And that the link's
`participant=` code is one nobody has used; codes already taken are P01, P02,
P03, P04, P05, P08, P99, T1, T3.

---

## Personal links

Each link pre-fills the participant code, the condition and the length, so
nothing is left to a dropdown. The condition matters more than it looks:
`/api/export?kind=training` returns **only** `label_only` sessions, and three
of the first four sessions were run as `alerts` by mistake and produced no
trainable data at all.

| Participant | Link | Note |
| --- | --- | --- |
| P02 | `https://focus-guard-study.vercel.app/study?participant=P02&condition=label_only&minutes=30` | already consented to v6 |
| P03 | `https://focus-guard-study.vercel.app/study?participant=P03&condition=label_only&minutes=30` | consented to v5; will re-sign |
| P04 | `https://focus-guard-study.vercel.app/study?participant=P04&condition=label_only&minutes=30` | new |
| P05 | `https://focus-guard-study.vercel.app/study?participant=P05&condition=label_only&minutes=30` | new |

P02 and P03 signed consent earlier and never completed a session. Reusing
their original codes is deliberate: it keeps each person's consent receipt
and their eventual session under one code. Nothing is overwritten, because a
session id carries its own timestamp.

Two things follow from reusing a code. The consent gate skips for anyone
whose stored consent already matches the live form version on that browser,
so P02 goes straight to setup while P03, who signed v5, signs again. And
opening the link runs the pending-upload flush, so if either of them has a
session stranded in that browser's storage it uploads on load - before they
start a new one.

To make another: same URL, change `participant=`. `minutes=` can be anything
from 1 to 120; 30 gives about ten attention questions.

---

## The email

> **Subject:** Can you help with my science fair project? (30 minutes, your own work)
>
> Hi [name],
>
> I'm building a project called FocusGuard — it tries to work out from a webcam
> whether someone has drifted off while they're working. I need a few people to
> record a session, and I'd really appreciate it if you were one of them.
>
> **What it involves:** you spend 30 minutes doing something you actually need to
> do — homework, an essay, revision, a project, anything real. I don't set the
> work and I never see it. You work in your own apps; a small study window sits
> open beside them with your webcam on.
>
> **Please don't try to look focused.** If you get bored, check your phone, open
> something unrelated, or stop working for a bit — that's completely fine, and
> it's the entire reason the session exists. A recording of someone forcing
> themselves to concentrate for 30 minutes straight is useless to me. I'm not
> judging anyone on it and nobody else sees it.
>
> **Your webcam video never leaves your computer.** No image, video or screenshot
> is uploaded or stored, and your screen is never recorded. The page turns each
> frame into a few numbers — roughly how far your head is turned, whether your
> eyes are open — and throws the frame away. You get a code instead of your name.
>
> **Your link:** [PASTE THE PARTICIPANT'S LINK]
>
> Four things that make or break the recording:
>
> 1. **Keep the study window open and visible beside your work**, not minimised
>    behind it.
> 2. **Allow notifications when your browser asks.** Every few minutes it asks
>    one short question about where your attention just was. The notification is
>    how that question reaches you while you're working in another window.
> 3. **Answer that question as soon as you see it.** It asks about the moment
>    just before it appeared, so an answer a few minutes late describes something
>    else and I have to throw it out. There's no right answer — honest beats
>    flattering, every time.
> 4. **Let the timer run to zero and give the 1–10 rating at the end.** That's
>    what completes the session.
>
> You'll be asked to sign a consent form first, and a PDF copy downloads to your
> computer. Please email that PDF to my project sponsor at
> PunamKSingh@Katyisd.org — the form isn't uploaded with the results, so that
> copy is the only record.
>
> You can stop at any point, for any reason, and you don't have to give one.
>
> Any questions at all, just reply to this address.
>
> Thanks,
> Nivaan

---

## If someone's session doesn't show up

Sessions upload every two minutes while running, so a session abandoned
partway still keeps what it recorded. If nothing arrives at all, ask them to
reopen the same link in the same browser — anything stranded in that browser's
storage uploads by itself on load.
