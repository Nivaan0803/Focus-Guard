-- Withdrawal records. Additive and idempotent, like the others.
--
-- WHY
-- ---
-- The consent form tells every participant they may stop at any time. That
-- is about stopping; it says nothing about the data already collected, and
-- there was no way to remove it. A participant who finished an hour-long
-- session and then changed their mind had no route at all, and the study
-- had no answer to the SRC's reasonable question: if someone asks you to
-- delete their data, what happens, and how do you show that it happened?
--
-- WHAT A WITHDRAWAL KEEPS, AND WHY IT KEEPS ANYTHING
-- --------------------------------------------------
-- Deleting the research data is the easy half. The hard half is being able
-- to show afterwards that the right thing was done, which a deletion by
-- definition destroys the evidence of.
--
-- So a withdrawal deletes every session, feature row, trial and probe for
-- that participant, clears the signature hash from their consent receipt -
-- it is derived from their handwriting and is the most identifying thing
-- stored anywhere - and writes a row here. What remains is: they consented
-- on this date to this form version, and they withdrew on that date, and
-- nothing of their data is left. That is the chain an SRC asks to see, and
-- it holds no measurement of the person at all.
--
-- A participant who wants even that gone can have it (withdraw.py
-- --purge-consent), but it is not the default, because then the study holds
-- neither their data nor any record of why it does not.

CREATE TABLE IF NOT EXISTS withdrawals (
  id            BIGSERIAL   PRIMARY KEY,
  participant   TEXT        NOT NULL,
  -- Free text from the researcher: how the request arrived. Never the
  -- participant's words or their reason - they do not have to give one, and
  -- a reason typed into a research database is a reason on file forever.
  requested_via TEXT,
  -- What the deletion actually removed, recorded at the time. The whole
  -- point of the row is that these numbers cannot be recomputed afterwards.
  sessions_deleted      INTEGER NOT NULL DEFAULT 0,
  feature_rows_deleted  INTEGER NOT NULL DEFAULT 0,
  trials_deleted        INTEGER NOT NULL DEFAULT 0,
  probes_deleted        INTEGER NOT NULL DEFAULT 0,
  consent_purged        BOOLEAN NOT NULL DEFAULT FALSE,
  withdrawn_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS withdrawals_participant ON withdrawals (participant);
