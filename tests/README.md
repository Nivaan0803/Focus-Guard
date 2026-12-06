# Tests

```
node tests/run.mjs           # every JavaScript suite
python tests/stage-test.py   # hits the LIVE deployment and database
```

## Why these live here now

They used to live in a scratch directory outside the repo. On 2026-12-05 that
directory was cleaned and four suites went with it:

| Lost | What it covered |
| --- | --- |
| `sart-drop-test.mjs` | the trial-drop rule that once discarded all 52 of P08's trials |
| `probe-columns-test.mjs` | probe counts reaching the database for every task, not just SART |
| `keepalive-test.mjs` | the WebRTC timer exemption and every one of its failure paths |
| `ownwork-test.mjs` | the own-work session driven end to end through a real DOM |

The code they covered is still in place and still correct, but it is no
longer guarded. Rewriting them is worth doing before the next round of
changes to `study/flow.js`.

## The two kinds

**JavaScript suites** read and drive `web/`. They need nothing installed.
`ownwork-test.mjs` was the only one that needed `jsdom`, and it is one of the
four that was lost; if it is rewritten, `npm i jsdom` in this folder.

**Python suites** post to the deployed `/api/submit` and read the live
database through `web/.env.local`. They write rows under an obviously fake
participant code and delete them again, and each one checks the database is
clean before it exits. They are integration tests: they prove the deployment
works, not just the source.

## What they are for

Each suite exists because something broke in a way that cost real data. The
comment at the top of each says which incident, so a future change that
reintroduces it fails with an explanation rather than a diff.
