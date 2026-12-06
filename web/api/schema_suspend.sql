-- Suspensions: time the page was not running at all. Additive, idempotent.
--
-- WHY
-- ---
-- A laptop lid closing mid-session was charged to the participant. The
-- away-poll measures the gap since it last ran and, if the window does not
-- have focus, adds the whole gap to `seconds_away` and counts one more
-- departure. A twenty-minute nap therefore arrived as twenty minutes of
-- deliberate distraction, in the same column as glancing at a phone.
--
-- Whether the session clock also ran through the nap depends on the
-- platform: `performance.now()` pauses across system suspend on some and
-- continues on others. Where it continues, a thirty-minute session with a
-- twenty-minute nap in it finished having observed ten minutes of work.
--
-- THE DISTINCTION THAT MATTERS is not asleep-versus-awake, which the page
-- cannot know. It is whether the page was RUNNING. While it was not, no
-- camera frame was taken and no window focus was sampled, so the honest
-- record is a gap - not zero attention, and not attention either. Charging
-- it to `seconds_away` claims a measurement that was never made.
--
-- This is separate from a break, which the participant chose and announced.
-- A suspension is something that happened to them.

-- How many times the page stopped running for longer than the threshold in
-- study/flow.js, and how long those gaps came to in total. 0 rather than
-- NULL: every session already stored predates the detection and had none
-- recorded, which is what the column should say.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS suspensions INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS suspended_seconds NUMERIC NOT NULL DEFAULT 0;

-- Set if the webcam track ended part-way through and could not be restarted.
--
-- Sleep commonly kills the camera: the track goes to readyState "ended" and
-- never recovers on its own. Nothing noticed. The detector carried on
-- ticking and wrote face_visible = 0 for every remaining row, which the
-- heuristic tree reads as "face not visible -> distracted". A session could
-- therefore spend its second half reporting confident distraction from a
-- camera that was switched off.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS camera_lost BOOLEAN NOT NULL DEFAULT FALSE;

-- Any session with one of these is not a clean hour and analysis needs to
-- find them without scanning the table.
CREATE INDEX IF NOT EXISTS sessions_suspensions ON sessions (suspensions)
  WHERE suspensions > 0;
