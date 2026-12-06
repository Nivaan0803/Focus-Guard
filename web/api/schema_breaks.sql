-- Breaks and early finishes. Additive and idempotent, like the others.
--
-- WHY
-- ---
-- Until now a running session offered the participant no control whatsoever.
-- The task screen held a banner, the task, a meter and a clock, and nothing
-- else. Someone who needed the restroom during a sixty-minute own-work
-- session had exactly two options: leave the camera running on an empty
-- chair, which the detector scores as distraction and the away-poll counts
-- as time off task, or close the tab and end the session.
--
-- Neither is acceptable in a study whose whole premise is that people should
-- behave normally. Telling a participant to work naturally for an hour and
-- then penalising them for standing up is a demand characteristic with a
-- bathroom attached, and it makes `seconds_away` mean two different things
-- in the same column: drifted off, and went to the toilet.
--
-- The same gap stopped anyone finishing early. A participant who ran out of
-- work at minute 40 of 60 could only sit there or close the tab - and
-- closing it skipped the self-rating, so the session never completed.

-- How many breaks were taken and how long they came to in total. Both
-- default to 0 rather than NULL: every session already stored ran before
-- breaks existed and took none, which is a fact, not a missing value.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS breaks_taken INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS break_seconds NUMERIC NOT NULL DEFAULT 0;

-- Set when the participant chose to stop before the clock ran out. It is a
-- completed session - they gave the self-rating and everything uploaded -
-- but it is NOT a session of `minutes` length, and anything that averages
-- per-session measures needs to know the difference.
--
-- Not inferred from wall_seconds < minutes*60, which cannot distinguish an
-- early finish from a session whose clock was pushed out by probe pauses.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ended_early BOOLEAN NOT NULL DEFAULT FALSE;

-- "Show me the sessions that did not run their full length, and why" is the
-- query these exist to answer, alongside stage and completed.
CREATE INDEX IF NOT EXISTS sessions_ended_early ON sessions (ended_early);
