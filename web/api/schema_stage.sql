-- Stage tracking. Additive and idempotent, like the other migrations.
--
-- WHY
-- ---
-- Four participants signed consent between 2026-11-18 and 2026-11-30 and
-- produced no session row between them. Looking at the server afterwards, it
-- was impossible to tell which of these had happened to any of them:
--
--   they never clicked Continue on the setup screen
--   their camera was blocked and the study stopped there
--   they started working and quit partway
--   they finished and the upload failed
--
-- All four look identical from here: a consent receipt, then silence. The
-- only signal of a failed session was its absence, which is no signal at all.
--
-- The camera case is the one that stung. study/flow.js caught a failure from
-- detector.start(), showed "Camera problem" and returned - recording nothing
-- anywhere. For a study that depends entirely on a webcam, a blocked camera
-- was the single most likely way to lose someone, and it was the one failure
-- guaranteed to leave no trace.

-- How far the session got. Written by the client at each step, and only ever
-- allowed to move forward - see STAGE_RANK in api/submit.js, which stops a
-- late or out-of-order post from rewinding a session that got further.
--
--   setup          past consent, settings chosen, camera not started
--   camera_failed  the camera or the models would not start; terminal
--   calibrating    camera running, calibration on screen
--   running        the task itself has begun
--   done           finished, with the self-rating given
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS stage TEXT;

-- For camera_failed, the DOMException name and nothing else: NotAllowedError,
-- NotFoundError, NotReadableError and so on. Deliberately not err.message,
-- which on some platforms names the physical device ("Integrated Webcam (04f2:b6d9)")
-- and would put a hardware identifier in a de-identified table for no gain.
-- api/submit.js whitelists the value, so an unexpected one is stored as
-- "other" rather than passed through.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS stage_detail TEXT;

-- Everything already stored arrived through the old all-or-nothing path,
-- which only ever fired after the participant finished.
UPDATE sessions SET stage = 'done' WHERE stage IS NULL AND completed = TRUE;

-- "Show me everyone who did not finish, and where they stopped" is the query
-- this exists to answer, and it should stay cheap as the table grows.
CREATE INDEX IF NOT EXISTS sessions_stage ON sessions (stage);
