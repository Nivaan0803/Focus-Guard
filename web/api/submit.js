/* POST /api/submit - one completed study session.
 *
 * Accepts the study row, the detector's feature rows, and - for a SART
 * session - its per-trial records and probe answers. Idempotent on the
 * client-generated `id`, so a retry after a flaky upload cannot create a
 * duplicate session.
 */

import { isConfigured, sql, notConfigured, readJsonBody, validParticipant, num } from "./_db.js";

const MAX_FEATURE_ROWS = 20000;   // ~30 min at 90 ms; guards against a runaway client
const MAX_TRIALS = 2000;          // ~38 min at 1150 ms, same reasoning
const MAX_PROBES = 50;            // ~9-10 per 10 min session
const CHUNK = 500;
const ROW_NUMBERS = [
  "elapsed", "task_tab_active", "tab_switches_per_min", "time_on_current_tab",
  "keyboard_inactivity", "mouse_inactivity", "calibrated", "face_visible",
  "head_pitch", "head_yaw", "iris_delta", "eye_openness", "phone_present",
  "phone_score",
];

/* `label_only` is the third session type: camera on, alerts suppressed,
 * probes on, sitting outside the counterbalanced A/B. It exists so training
 * labels are not collected exclusively under the intervention being measured.
 * See docs/sart-redesign.md s2.1. */
const CONDITIONS = new Set(["alerts", "no_alerts", "label_only"]);

/* How far a session got, and the order those steps happen in.
 *
 * The rank is what stops a session going backwards. Progress posts can
 * arrive late or out of order - one that timed out during calibration and
 * was retried after the participant finished would otherwise rewrite a
 * completed session as "calibrating". Only a higher rank wins. */
const STAGE_RANK = {
  setup: 1,
  camera_failed: 2,
  calibrating: 3,
  running: 4,
  done: 5,
};

/* The DOMException names getUserMedia and the MediaPipe loader actually
 * throw. Whitelisted rather than passed through because err.message names
 * the physical device on some platforms ("Integrated Webcam (04f2:b6d9)"),
 * and a hardware identifier has no place in a de-identified table. Anything
 * unrecognised is stored as "other": that it failed is the useful part. */
const STAGE_DETAILS = new Set([
  "NotAllowedError",    // the participant denied the camera, or policy did
  "NotFoundError",      // no camera on the machine
  "NotReadableError",   // camera busy in another application
  "OverconstrainedError",
  "AbortError",
  "SecurityError",
  "TypeError",          // getUserMedia missing, usually an insecure origin
  "model_load_failed",  // MediaPipe wasm or the task files would not load
  "other",
]);
const TASK_TYPES = new Set(["arithmetic", "sart", "dataentry", "ownwork"]);

/* The fixed vocabulary from web/study/ownwork.js. Validated rather than
 * stored verbatim so a tampered or buggy client cannot put free text - and
 * therefore possibly identifying detail - into a de-identified dataset. */
const WORK_CATEGORIES = new Set([
  "homework", "studying", "reading", "writing", "project", "admin", "other",
]);

const OUTCOMES = new Set([
  "hit", "correct_omission", "commission_error", "omission_error", "dropped",
]);
const PROBE_RESPONSES = new Set([
  "on_task", "task_related", "mind_wandering", "external",
]);

const bool = (v) => v === true || v === 1 || v === "1";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }
  if (!isConfigured()) return notConfigured(res);

  const body = readJsonBody(req);
  if (!body || !body.id || !body.study) {
    return res.status(400).json({ ok: false, error: "bad_payload" });
  }
  if (!validParticipant(body.participant)) {
    return res.status(400).json({ ok: false, error: "bad_participant_code" });
  }
  if (!CONDITIONS.has(body.condition)) {
    return res.status(400).json({ ok: false, error: "bad_condition" });
  }

  // A client that predates the SART work sends no task_type at all, and those
  // sessions were arithmetic by definition - the same assumption the column
  // default encodes.
  const taskType = body.task_type || "arithmetic";
  if (!TASK_TYPES.has(taskType)) {
    return res.status(400).json({ ok: false, error: "bad_task_type" });
  }

  /* Unknown category is rejected rather than coerced to null: a client
   * sending one is a bug worth seeing, and silently dropping the only fact
   * recorded about what the participant did would be invisible in the data. */
  const rawCategory = body.work_category ?? null;
  if (rawCategory !== null && !WORK_CATEGORIES.has(rawCategory)) {
    return res.status(400).json({ ok: false, error: "bad_work_category",
      value: String(rawCategory).slice(0, 40) });
  }
  const workCategory = rawCategory;

  /* "progress" is a partial upload from a session still running; "final" is
   * the one sent after the participant answers the self-rating.
   *
   * Defaulting to "final" keeps payloads queued in localStorage by an older
   * build working unchanged - they carry no `phase` and they are all
   * complete sessions. */
  const phase = body.phase === "progress" ? "progress" : "final";

  /* A final post is `done` whatever it claims; otherwise take the client's
   * stage if it is one we know. An unknown stage becomes null rather than a
   * 400: losing the visibility this exists to provide, over a value we did
   * not recognise, would be exactly the wrong trade. */
  const rawStage = typeof body.stage === "string" ? body.stage : null;
  const stage = phase === "final"
    ? "done"
    : (Object.prototype.hasOwnProperty.call(STAGE_RANK, rawStage) ? rawStage : null);
  const stageRank = stage ? STAGE_RANK[stage] : 0;
  const stageDetail = stage === "camera_failed"
    ? (STAGE_DETAILS.has(body.stage_detail) ? body.stage_detail : "other")
    : null;

  /* Where this batch of feature rows sits in the session's own sequence.
   * The client only sends rows it has not had acknowledged, so the server
   * cannot infer the offset from the array length. It is what makes a
   * retried progress post idempotent rather than duplicating rows. */
  const seqOffset = Number.isInteger(body.seq_offset) && body.seq_offset >= 0
    ? body.seq_offset : 0;

  const s = body.study;
  const a = body.sart || {};
  /* Probe counts come from the top-level probe_summary, which every task
   * emits. Reading them from `a` alone stored NULL for every non-SART
   * session - see the note in study/flow.js where probe_summary is built.
   * The fallback is for sessions queued in localStorage by an older build. */
  const probeTotals = body.probe_summary || a;
  const meta = body.meta || {};
  const rows = Array.isArray(body.features) ? body.features.slice(0, MAX_FEATURE_ROWS) : [];
  const trials = Array.isArray(body.trials) ? body.trials.slice(0, MAX_TRIALS) : [];
  const probes = Array.isArray(body.probes) ? body.probes.slice(0, MAX_PROBES) : [];

  /* Validate before touching the database, so a client bug is a 400 naming
   * the problem rather than a half-written session. These are loud on purpose:
   * coercing an unrecognised outcome to `dropped` would silently discard a
   * trial, and coercing an unrecognised probe answer to NULL would silently
   * discard the only ground truth this study has. The client keeps the payload
   * queued either way, and the CSV fallback is still available. */
  for (const t of trials) {
    if (!OUTCOMES.has(t.outcome)) {
      return res.status(400).json({ ok: false, error: "bad_trial_outcome", value: String(t.outcome).slice(0, 40) });
    }
  }
  for (const p of probes) {
    if (p.response !== null && p.response !== "" && !PROBE_RESPONSES.has(p.response)) {
      return res.status(400).json({ ok: false, error: "bad_probe_response", value: String(p.response).slice(0, 40) });
    }
  }

  try {
    const q = await sql();

    const inserted = await q`
      INSERT INTO sessions (
        id, participant, condition, finished, minutes, attempted, correct,
        accuracy, correct_per_min, seconds_away, times_left, self_rating,
        alerts, model, user_agent,
        task_type, task_version, wall_seconds, probe_seconds,
        sart_trials, sart_targets, sart_go_trials, sart_dropped_trials,
        sart_accuracy, commission_errors, commission_rate,
        omission_errors, omission_rate, rt_mean_ms, rt_sd_ms, rt_cv,
        probes_shown, probes_answered, mw_rate,
        work_category, completed, last_progress_at, stage, stage_detail,
        breaks_taken, break_seconds, ended_early,
        suspensions, suspended_seconds, camera_lost, phone_detector_ok
      ) VALUES (
        ${body.id}, ${body.participant}, ${body.condition}, ${body.finished || s.finished},
        ${num(s.minutes)}, ${num(s.attempted)}, ${num(s.correct)},
        ${num(s.accuracy)}, ${num(s.correct_per_min)}, ${num(s.seconds_away)},
        ${num(s.times_left)}, ${num(s.self_rating)},
        ${num(meta.alerts)}, ${meta.model || null}, ${(meta.userAgent || "").slice(0, 400)},
        ${taskType}, ${body.task_version || null},
        ${num(body.wall_seconds)}, ${num(body.probe_seconds)},
        ${num(a.sart_trials)}, ${num(a.sart_targets)}, ${num(a.sart_go_trials)},
        ${num(a.sart_dropped_trials)}, ${num(a.sart_accuracy)},
        ${num(a.commission_errors)}, ${num(a.commission_rate)},
        ${num(a.omission_errors)}, ${num(a.omission_rate)},
        ${num(a.rt_mean_ms)}, ${num(a.rt_sd_ms)}, ${num(a.rt_cv)},
        ${num(probeTotals.probes_shown)}, ${num(probeTotals.probes_answered)}, ${num(probeTotals.mw_rate)},
        ${workCategory}, ${phase === "final"}, NOW(), ${stage}, ${stageDetail},
        ${num(body.breaks_taken) ?? 0}, ${num(body.break_seconds) ?? 0},
        ${Boolean(body.ended_early)},
        ${num(body.suspensions) ?? 0}, ${num(body.suspended_seconds) ?? 0},
        ${Boolean(body.camera_lost)}, ${body.phone_detector_ok !== false}
      )
      ON CONFLICT (id) DO UPDATE SET
        /* A final post overwrites whatever the progress posts left behind -
         * it is the first message that knows the aggregates, the self-rating
         * and the real 'finished' time, and the earlier rows carried nulls
         * for all of them.
         *
         * A progress post must NOT overwrite a completed session. Posts can
         * arrive out of order (a progress post that timed out, retried after
         * the final one landed), and letting a late partial win would blank
         * the aggregates of a session that actually finished and mark it
         * abandoned. Hence the guard on every column rather than a WHERE:
         * the row is still touched, so last_progress_at stays accurate, but
         * nothing of substance moves backwards. */
        finished        = CASE WHEN ${phase} = 'final' THEN EXCLUDED.finished        ELSE sessions.finished END,
        minutes         = CASE WHEN ${phase} = 'final' THEN EXCLUDED.minutes         ELSE sessions.minutes END,
        attempted       = CASE WHEN ${phase} = 'final' THEN EXCLUDED.attempted       ELSE sessions.attempted END,
        correct         = CASE WHEN ${phase} = 'final' THEN EXCLUDED.correct         ELSE sessions.correct END,
        accuracy        = CASE WHEN ${phase} = 'final' THEN EXCLUDED.accuracy        ELSE sessions.accuracy END,
        correct_per_min = CASE WHEN ${phase} = 'final' THEN EXCLUDED.correct_per_min ELSE sessions.correct_per_min END,
        self_rating     = CASE WHEN ${phase} = 'final' THEN EXCLUDED.self_rating     ELSE sessions.self_rating END,
        wall_seconds    = CASE WHEN ${phase} = 'final' THEN EXCLUDED.wall_seconds    ELSE sessions.wall_seconds END,
        probe_seconds   = CASE WHEN ${phase} = 'final' THEN EXCLUDED.probe_seconds   ELSE sessions.probe_seconds END,
        sart_trials         = CASE WHEN ${phase} = 'final' THEN EXCLUDED.sart_trials         ELSE sessions.sart_trials END,
        sart_targets        = CASE WHEN ${phase} = 'final' THEN EXCLUDED.sart_targets        ELSE sessions.sart_targets END,
        sart_go_trials      = CASE WHEN ${phase} = 'final' THEN EXCLUDED.sart_go_trials      ELSE sessions.sart_go_trials END,
        sart_dropped_trials = CASE WHEN ${phase} = 'final' THEN EXCLUDED.sart_dropped_trials ELSE sessions.sart_dropped_trials END,
        sart_accuracy       = CASE WHEN ${phase} = 'final' THEN EXCLUDED.sart_accuracy       ELSE sessions.sart_accuracy END,
        commission_errors   = CASE WHEN ${phase} = 'final' THEN EXCLUDED.commission_errors   ELSE sessions.commission_errors END,
        commission_rate     = CASE WHEN ${phase} = 'final' THEN EXCLUDED.commission_rate     ELSE sessions.commission_rate END,
        omission_errors     = CASE WHEN ${phase} = 'final' THEN EXCLUDED.omission_errors     ELSE sessions.omission_errors END,
        omission_rate       = CASE WHEN ${phase} = 'final' THEN EXCLUDED.omission_rate       ELSE sessions.omission_rate END,
        rt_mean_ms          = CASE WHEN ${phase} = 'final' THEN EXCLUDED.rt_mean_ms          ELSE sessions.rt_mean_ms END,
        rt_sd_ms            = CASE WHEN ${phase} = 'final' THEN EXCLUDED.rt_sd_ms            ELSE sessions.rt_sd_ms END,
        rt_cv               = CASE WHEN ${phase} = 'final' THEN EXCLUDED.rt_cv               ELSE sessions.rt_cv END,
        /* These three keep moving on every post: a session abandoned halfway
         * should still report how long the participant was away and how many
         * probes they got through. */
        /* Never downwards: a stage report or a closing-page post carries
         * zeroes or nothing for counts it does not know. */
        seconds_away    = GREATEST(sessions.seconds_away, EXCLUDED.seconds_away),
        times_left      = GREATEST(sessions.times_left, EXCLUDED.times_left),
        probes_shown    = GREATEST(sessions.probes_shown, EXCLUDED.probes_shown),
        probes_answered = GREATEST(sessions.probes_answered, EXCLUDED.probes_answered),
        mw_rate         = COALESCE(EXCLUDED.mw_rate, sessions.mw_rate),
        alerts          = COALESCE(EXCLUDED.alerts, sessions.alerts),
        work_category   = COALESCE(EXCLUDED.work_category, sessions.work_category),
        /* Once true, always true - a stale progress post cannot un-finish a
         * session that completed. */
        completed        = sessions.completed OR (${phase} = 'final'),
        /* Forward only, by rank. A post that arrives out of order carries an
         * older stage, and must not pull the session back to it. */
        stage = CASE
          WHEN ${stageRank} > COALESCE(
            CASE sessions.stage
              WHEN 'setup' THEN 1 WHEN 'camera_failed' THEN 2
              WHEN 'calibrating' THEN 3 WHEN 'running' THEN 4
              WHEN 'done' THEN 5 ELSE 0 END, 0)
          THEN ${stage} ELSE sessions.stage END,
        stage_detail = COALESCE(${stageDetail}, sessions.stage_detail),
        /* Monotonic, like the stage. A progress post carries the breaks
         * taken so far, so a later one always knows at least as many; a
         * stale post arriving out of order must not subtract one. */
        breaks_taken  = GREATEST(sessions.breaks_taken, ${num(body.breaks_taken) ?? 0}),
        break_seconds = GREATEST(sessions.break_seconds, ${num(body.break_seconds) ?? 0}),
        ended_early   = sessions.ended_early OR ${Boolean(body.ended_early)},
        /* Monotonic, like the breaks: a post that arrives out of order
         * carries an older total and must not subtract from the newer one.
         * camera_lost latches, because a camera that died and was replaced
         * still died. */
        suspensions       = GREATEST(sessions.suspensions, ${num(body.suspensions) ?? 0}),
        suspended_seconds = GREATEST(sessions.suspended_seconds, ${num(body.suspended_seconds) ?? 0}),
        camera_lost       = sessions.camera_lost OR ${Boolean(body.camera_lost)},
        /* Latches false: a detector that failed at any point during the
         * session leaves a phone column that cannot be trusted whole. */
        phone_detector_ok = sessions.phone_detector_ok AND ${body.phone_detector_ok !== false},
        last_progress_at = NOW()
      RETURNING id`;

    /* seq is the row's index in the session's own stream, which the client
     * supplies as seq_offset plus position. It is what makes a progress post
     * that times out safe to retry: the rows that did land are rejected by
     * the unique index instead of being stored twice.
     *
     * It is deliberately not derived from elapsed, which is not unique - the
     * calibration and task phases measure it from different origins and the
     * live data already holds collisions between them. */
    /* One statement per batch, not one per row. Sending every row as its own
     * request opened hundreds of connections at once and ran the database out
     * of memory, which rejected other people's saves as well. */
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = rows.slice(i, i + CHUNK).map((r, j) => {
        const row = { session_id: body.id, seq: seqOffset + i + j,
                      label: r.label || "unlabelled" };
        for (const name of ROW_NUMBERS) row[name] = num(r[name]);
        return row;
      });
      await q.query(
        `INSERT INTO feature_rows (session_id, seq, label, ${ROW_NUMBERS.join(", ")})
         SELECT session_id, seq, label, ${ROW_NUMBERS.join(", ")}
         FROM jsonb_populate_recordset(NULL::feature_rows, $1::jsonb)
         ON CONFLICT (session_id, seq) DO NOTHING`,
        [JSON.stringify(batch)]);
    }

    for (let i = 0; i < trials.length; i += CHUNK) {
      const chunk = trials.slice(i, i + CHUNK);
      await Promise.all(chunk.map((t) => q`
        INSERT INTO sart_trials (
          session_id, trial, onset, digit, is_target, responded, rt_ms,
          outcome, extra_presses
        ) VALUES (
          ${body.id}, ${num(t.trial)}, ${num(t.onset)}, ${num(t.digit)},
          ${bool(t.is_target)}, ${bool(t.responded)}, ${num(t.rt_ms)},
          ${t.outcome}, ${num(t.extra_presses) ?? 0}
        )
        ON CONFLICT (session_id, trial) DO NOTHING`));
    }

    for (const p of probes) {
      await q`
        INSERT INTO probe_responses (
          session_id, probe_index, elapsed, response, latency_ms, trials_before
        ) VALUES (
          ${body.id}, ${num(p.probe_index)}, ${num(p.elapsed)},
          ${p.response || null}, ${num(p.latency_ms)}, ${num(p.trials_before)}
        )
        ON CONFLICT (session_id, probe_index) DO NOTHING`;
    }

    return res.status(200).json({
      ok: true,
      id: body.id,
      phase,
      stage,
      taskType,
      // What the client needs to advance its own seq_offset. It is the
      // offset it sent plus what it sent, not a count of what was actually
      // inserted: rows rejected as duplicates are still safely stored.
      seqNext: seqOffset + rows.length,
      featureRows: rows.length,
      trials: trials.length,
      probes: probes.length,
    });
  } catch (err) {
    console.error("submit failed", err);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
}
