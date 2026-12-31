/* /api/cued - the cued test (web/cued.html).
 *
 * POST {name, session, rows, consent} -> {code}   no token; idempotent on `session`
 *      consent is {paper: true} or, signed on screen, {paper: false, adult, parent}
 * GET  (export token)         -> CSV: each code's first complete run, or its
 *                                longest unfinished one; no names
 * GET  ?people=1 (token)      -> CSV: code, name, first_run_at, runs and who signed
 *
 * Names live in cued_people only; cued_runs holds measurements and the number
 * behind the code. A run is one row, so it is stored whole or not at all. The
 * tables are created on first use: there is no schema file to run.
 */

import { isConfigured, sql, notConfigured, readJsonBody, authorized } from "./_db.js";

const MAX_ROWS = 3000;
const FORM = "cued-v1-2026-12-30";   // bump when the wording in cued.html changes
const TRIALS = 10;          // a complete run has this many distinct trials
const MAX_ABS = 1e6;        // no measurement comes anywhere near this
const ATTEMPTS = 25;        // each lost race for a number costs one
const CUES = new Set(["read", "notes", "phone", "talk", "leave"]);
const EXPECTED = new Set(["focused", "distracted"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBERS = [
  "elapsed", "calibrated", "face_visible", "head_pitch", "head_yaw",
  "iris_delta", "eye_openness", "phone_present", "phone_score",
];
const COLUMNS = ["trial", "cue", "expected", ...NUMBERS];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS cued_people (
     n        INTEGER PRIMARY KEY,
     name_key TEXT    NOT NULL UNIQUE,
     name     TEXT    NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS cued_runs (
     id         BIGSERIAL   PRIMARY KEY,
     session    UUID        NOT NULL UNIQUE,
     n          INTEGER     NOT NULL REFERENCES cued_people (n),
     complete   BOOLEAN     NOT NULL,
     rows       JSONB       NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS cued_consent (
     session     UUID        PRIMARY KEY,
     method      TEXT        NOT NULL,
     adult       BOOLEAN,
     parent_name TEXT,
     version     TEXT        NOT NULL,
     agreed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
];

async function ensureSchema(q) {
  for (const statement of SCHEMA) {
    // IF NOT EXISTS can still collide when two first requests race.
    try { await q.query(statement); } catch { await q.query(statement); }
  }
}

const codeFor = (n) => "C" + String(n).padStart(2, "0");

const tidy = (s) => s.normalize("NFC").trim().replace(/\s+/g, " ");
const isName = (s) => s.length >= 2 && s.length <= 60 && !/\p{Cc}/u.test(s);

/* A minor's own agreement is never enough: a parent's name must come with it. */
function readConsent(c) {
  if (c?.paper === true) return { method: "paper", adult: null, parent: null };
  if (c?.paper !== false || typeof c.adult !== "boolean") return null;
  if (c.adult) return { method: "screen", adult: true, parent: null };
  const parent = typeof c.parent === "string" ? tidy(c.parent) : "";
  return isName(parent) ? { method: "screen", adult: false, parent } : null;
}

/* Returns {name, key, session, rows, consent} or {error}. */
function validate(body) {
  if (!body || typeof body.name !== "string") return { error: "bad_payload" };
  const name = tidy(body.name);
  if (!isName(name)) return { error: "bad_name" };
  const consent = readConsent(body.consent);
  if (!consent) return { error: "no_consent" };
  if (typeof body.session !== "string" || !UUID.test(body.session)) return { error: "bad_session" };
  if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > MAX_ROWS) {
    return { error: "bad_rows" };
  }

  const rows = [];
  for (const r of body.rows) {
    if (!r || !Number.isInteger(r.trial) || r.trial < 1 || r.trial > TRIALS
        || !CUES.has(r.cue) || !EXPECTED.has(r.expected)
        || !NUMBERS.every((f) => Number.isFinite(r[f]) && Math.abs(r[f]) <= MAX_ABS)) {
      return { error: "bad_row" };
    }
    // Only the known columns are kept, so nothing else can be smuggled in.
    rows.push(Object.fromEntries(COLUMNS.map((c) => [c, r[c]])));
  }
  return {
    name,
    key: name.toLowerCase().replace(/\s/g, ""),
    session: body.session.toLowerCase(),
    rows,
    consent,
  };
}

/* One statement assigns the number and stores the run, so a number is never
 * used up by an upload that failed. Two new people reaching for the same
 * number: one insert does nothing, and that request goes round again. */
async function store(q, { name, key, session, rows }) {
  const complete = new Set(rows.map((r) => r.trial)).size === TRIALS;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const seen = await q.query("SELECT n FROM cued_runs WHERE session = $1", [session]);
    if (seen.rows.length) {
      // a later save of the same sitting; a late, shorter one changes nothing
      await q.query(
        `UPDATE cued_runs SET rows = $2::jsonb, complete = $3::boolean
         WHERE session = $1 AND jsonb_array_length(rows) < $4::int`,
        [session, JSON.stringify(rows), complete, rows.length]);
      return seen.rows[0].n;
    }

    await q.query(
      `WITH found AS (
         SELECT n FROM cued_people WHERE name_key = $1
       ), made AS (
         INSERT INTO cued_people (n, name_key, name)
         SELECT (SELECT COALESCE(MAX(n), 0) + 1 FROM cued_people), $1::text, $2::text
         WHERE NOT EXISTS (SELECT 1 FROM found)
         ON CONFLICT DO NOTHING
         RETURNING n
       )
       INSERT INTO cued_runs (session, n, complete, rows)
       SELECT $3::uuid, who.n, $4::boolean, $5::jsonb
       FROM (SELECT n FROM found UNION ALL SELECT n FROM made) AS who
       ON CONFLICT (session) DO NOTHING`,
      [key, name, session, complete, JSON.stringify(rows)]);
  }
  throw new Error("could not assign a code");
}

/* The first save of a sitting fixes its record; later ones change nothing. */
async function record(q, { session, consent }) {
  await q.query(
    `INSERT INTO cued_consent (session, method, adult, parent_name, version)
     VALUES ($1::uuid, $2, $3, $4, $5) ON CONFLICT (session) DO NOTHING`,
    [session, consent.method, consent.adult, consent.parent, FORM]);
}

function cell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  // A typed name must not run as a formula when the file is opened in Excel.
  if (typeof value === "string" && /^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function send(res, filename, columns, rows) {
  const text = [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))]
    .join("\r\n") + "\r\n";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send(text);
}

export default async function handler(req, res) {
  if (req.method !== "POST" && req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }
  if (req.method === "GET" && !authorized(req)) {
    res.setHeader("WWW-Authenticate", "Bearer");
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }
  if (!isConfigured()) return notConfigured(res);

  let upload = null;
  if (req.method === "POST") {
    upload = validate(readJsonBody(req));
    if (upload.error) return res.status(400).json({ ok: false, error: upload.error });
  }

  try {
    const q = await sql();
    await ensureSchema(q);

    if (upload) {
      await record(q, upload);
      return res.status(200).json({ ok: true, code: codeFor(await store(q, upload)) });
    }

    if (String(req.query.people || "") === "1") {
      const { rows } = await q.query(
        `SELECT p.n, p.name, MIN(r.created_at) AS first_run_at, COUNT(*)::int AS runs,
                MIN(c.method) AS consent, BOOL_AND(c.adult) AS adult,
                MIN(c.parent_name) AS parent_name, MIN(c.agreed_at) AS signed_at
         FROM cued_people p JOIN cued_runs r ON r.n = p.n
         LEFT JOIN cued_consent c ON c.session = r.session
         GROUP BY p.n, p.name ORDER BY p.n`);
      return send(res, "cued_people.csv", ["code", "name", "first_run_at", "runs", "consent", "adult", "parent_name", "signed_at"],
        rows.map((r) => ({
          code: codeFor(r.n),
          name: r.name,
          first_run_at: new Date(r.first_run_at).toISOString(),
          runs: r.runs,
          consent: r.consent,
          adult: r.adult,
          parent_name: r.parent_name,
          signed_at: r.signed_at ? new Date(r.signed_at).toISOString() : "",
        })));
    }

    const { rows: runs } = await q.query(
      `SELECT DISTINCT ON (n) n, rows FROM cued_runs
       ORDER BY n, complete DESC,
                CASE WHEN complete THEN 0 ELSE jsonb_array_length(rows) END DESC, id`);
    return send(res, "cued_all.csv", ["participant", ...COLUMNS],
      runs.flatMap((run) => run.rows.map((r) => ({ ...r, participant: codeFor(run.n) }))));
  } catch (err) {
    // The message only: a Postgres error object can quote the name.
    console.error("cued failed", err.message);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
}
