import express from "express";
import { requireSession } from "../auth.js";
import { pool, recordAudit } from "../db.js";

const router = express.Router();

router.get("/overview", requireSession, async (_req, res) => {
  const [summaryRes, hostsRes, recentFailRes, recentRunsRes, dailyRes] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total_runs,
        COUNT(*) FILTER (WHERE status = 'ok')::int AS ok_runs,
        COUNT(*) FILTER (WHERE status != 'ok')::int AS failed_runs,
        COUNT(DISTINCT job)::int AS total_jobs,
        COUNT(DISTINCT hostname)::int AS total_hosts,
        COALESCE(ROUND(AVG(duration_ms))::int, 0) AS avg_duration_ms
      FROM runs
      WHERE started_at >= NOW() - INTERVAL '30 days'
    `),
    pool.query(`
      SELECT
        hostname,
        MAX(started_at) AS last_seen,
        COUNT(*)::int AS total_runs,
        COUNT(*) FILTER (WHERE status != 'ok')::int AS failed_runs
      FROM runs
      GROUP BY hostname
      ORDER BY MAX(started_at) DESC
      LIMIT 50
    `),
    pool.query(`
      SELECT run_id, job, hostname, status, exit_code, duration_ms, started_at,
             LEFT(COALESCE(NULLIF(stderr, ''), error, ''), 180) AS detail
      FROM runs
      WHERE status != 'ok'
      ORDER BY started_at DESC
      LIMIT 6
    `),
    pool.query(`
      SELECT run_id, job, hostname, status, exit_code, duration_ms, started_at,
             LEFT(CASE WHEN status = 'ok' THEN stdout ELSE COALESCE(NULLIF(stderr, ''), error, '') END, 140) AS detail
      FROM runs
      ORDER BY started_at DESC
      LIMIT 8
    `),
    pool.query(`
      WITH days AS (
        SELECT generate_series(
          date_trunc('day', NOW()) - INTERVAL '13 days',
          date_trunc('day', NOW()),
          INTERVAL '1 day'
        ) AS day
      )
      SELECT
        to_char(d.day, 'YYYY-MM-DD') AS day,
        to_char(d.day, 'Mon DD') AS label,
        COUNT(r.id) FILTER (WHERE r.status = 'ok')::int AS ok_runs,
        COUNT(r.id) FILTER (WHERE r.status != 'ok')::int AS failed_runs,
        COALESCE(ROUND(AVG(r.duration_ms))::int, 0) AS avg_duration_ms
      FROM days d
      LEFT JOIN runs r
        ON r.started_at >= d.day AND r.started_at < d.day + INTERVAL '1 day'
      GROUP BY d.day
      ORDER BY d.day ASC
    `),
  ]);

  const s = summaryRes.rows[0];
  const successRate = s.total_runs > 0 ? Number(((s.ok_runs / s.total_runs) * 100).toFixed(1)) : 100;

  return res.json({
    summary: { ...s, success_rate: successRate },
    hosts: hostsRes.rows,
    recentFailures: recentFailRes.rows,
    recentRuns: recentRunsRes.rows,
    daily: dailyRes.rows,
  });
});

const JOB_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

router.get("/jobs", requireSession, async (_req, res) => {
  const { rows } = await pool.query(`
    WITH latest AS (
      SELECT DISTINCT ON (job)
        job, run_id, hostname, status, exit_code, duration_ms, started_at
      FROM runs
      ORDER BY job, started_at DESC
    ),
    stats AS (
      SELECT
        job,
        COUNT(*)::int AS total_runs,
        COUNT(*) FILTER (WHERE status = 'ok')::int AS ok_runs,
        COUNT(*) FILTER (WHERE status != 'ok')::int AS failed_runs,
        COALESCE(ROUND(AVG(duration_ms))::int, 0) AS avg_duration_ms
      FROM runs
      GROUP BY job
    )
    SELECT
      COALESCE(j.name, l.job) AS job,
      j.description,
      j.command,
      j.schedule,
      l.run_id AS last_run_id,
      l.hostname,
      COALESCE(l.status, 'pending') AS last_status,
      l.exit_code AS last_exit_code,
      l.duration_ms AS last_duration_ms,
      l.started_at AS last_started_at,
      COALESCE(s.total_runs, 0)::int AS total_runs,
      COALESCE(s.ok_runs, 0)::int AS ok_runs,
      COALESCE(s.failed_runs, 0)::int AS failed_runs,
      COALESCE(s.avg_duration_ms, 0)::int AS avg_duration_ms,
      j.created_at
    FROM jobs j
    FULL OUTER JOIN latest l ON l.job = j.name
    LEFT JOIN stats s ON s.job = COALESCE(j.name, l.job)
    ORDER BY COALESCE(l.started_at, j.created_at) DESC
  `);

  return res.json({ jobs: rows });
});

router.post("/jobs", requireSession, async (req, res) => {
  const body = req.body || {};
  const name = String(body.name || "").trim();
  const command = body.command ? String(body.command).trim().slice(0, 1000) : null;
  const schedule = body.schedule ? String(body.schedule).trim().slice(0, 64) : null;
  const description = body.description ? String(body.description).trim().slice(0, 300) : null;

  if (!JOB_NAME_RE.test(name)) {
    return res.status(400).json({
      error: "Job name must start with a letter/number and use only letters, numbers, - or _ (max 64 chars).",
    });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO jobs (name, description, command, schedule)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, description, command, schedule, created_at`,
      [name, description, command, schedule]
    );
    await recordAudit({
      actorEmail: req.user.email,
      action: "job.create",
      target: name,
      details: { schedule: schedule || null },
      ip: req.ip,
    });
    return res.status(201).json({ job: rows[0] });
  } catch (err) {
    if (err?.code === "23505") {
      return res.status(409).json({ error: `Job "${name}" already exists.` });
    }
    throw err;
  }
});

router.delete("/jobs/:job", requireSession, async (req, res) => {
  const job = String(req.params.job || "").trim();
  if (!job) return res.status(400).json({ error: "Invalid job name." });
  const [runsResult] = await Promise.all([
    pool.query("DELETE FROM runs WHERE job = $1", [job]),
    pool.query("DELETE FROM jobs WHERE name = $1", [job]),
  ]);
  await recordAudit({
    actorEmail: req.user.email,
    action: "job.delete",
    target: job,
    details: { deletedRuns: runsResult.rowCount },
    ip: req.ip,
  });
  return res.json({ ok: true, deletedRuns: runsResult.rowCount });
});

export default router;
