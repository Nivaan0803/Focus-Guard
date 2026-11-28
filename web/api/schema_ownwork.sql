-- Own-work session migration. See docs/sart-redesign.md and web/study/ownwork.js.
--
-- Additive and idempotent, like schema_sart.sql: safe to run twice, and safe
-- against a database already holding sessions from the other tasks.
--
-- One column. The own-work session has no score - the participant is working
-- in their own application on their own material, so nothing here can measure
-- how it went, and inventing a proxy would hand analyze_study.py a column
-- that looks like performance and is not. What it yields instead is the probe
-- answers and the behavioural measures the harness collects for every task.
--
-- `work_category` is the single fact recorded about what the participant did,
-- and it is a fixed vocabulary rather than free text on purpose: a free-text
-- box is uploaded, and someone would eventually type an assignment title, a
-- teacher's name or a class period into it. None of that belongs in a
-- de-identified dataset. The allowed values live in web/study/ownwork.js and
-- are enforced there and in api/submit.js; no CHECK constraint here, so the
-- vocabulary can grow without a migration.

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS work_category TEXT;

-- Analysis groups by it ("did people writing essays drift more than people
-- revising?"), and the groups are small, so the index earns its keep.
CREATE INDEX IF NOT EXISTS sessions_work_category ON sessions (work_category);
