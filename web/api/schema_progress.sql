-- Incremental upload migration. Additive and idempotent, like the others:
-- safe to run twice, and safe against a database already holding sessions.
--
-- WHY
-- ---
-- Until now a session uploaded exactly once, at the very end, after the
-- participant answered the self-rating. Anyone who stopped before that sent
-- nothing at all. Three participants signed consent between 2026-11-28 and
-- 2026-11-30 and produced no session row between them, and for an hour-long
-- own-work design that is the difference between collecting data and not:
-- quitting at minute 55 of 60 lost all 55 minutes.
--
-- The client now posts what it has every couple of minutes. These columns
-- are what let analysis tell a session that ended from one that was
-- abandoned, which matters enormously - an abandoned session is not a short
-- session, and pooling the two would quietly bias every per-session measure
-- toward whatever makes people quit.

-- TRUE by default so every row already in the table stays correct: all of
-- them arrived through the old all-or-nothing path, which only ever fired
-- after the participant finished.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS completed BOOLEAN NOT NULL DEFAULT TRUE;

-- When the last progress post landed. For a session that never completed,
-- this is the best estimate of when the participant actually stopped -
-- `finished` is written by the client at the end and an abandoned session
-- never gets one.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_progress_at TIMESTAMPTZ;

-- Per-session row counter, assigned by the client, so a progress post that
-- is retried after a timeout cannot duplicate rows.
--
-- NOT keyed on `elapsed`, which looks like the obvious natural key and is
-- not unique: the calibration phase and the task phase measure elapsed from
-- different origins, and the live data already contains two collisions
-- between them. A unique index on (session_id, elapsed) would have failed to
-- build, and worse, had it built on a luckier dataset it would later have
-- rejected legitimate rows.
ALTER TABLE feature_rows ADD COLUMN IF NOT EXISTS seq INTEGER;

-- Postgres treats NULLs as distinct in a unique index, so the rows already
-- stored - which have no seq - do not collide with each other and this
-- builds cleanly over existing data.
CREATE UNIQUE INDEX IF NOT EXISTS feature_rows_session_seq
  ON feature_rows (session_id, seq);

-- Analysis will filter on this constantly, and incomplete sessions should be
-- the minority, so the index is worth having.
CREATE INDEX IF NOT EXISTS sessions_completed ON sessions (completed);
