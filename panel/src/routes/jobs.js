import express from "express";
import { requireSession } from "../auth.js";
import { pool, recordAudit } from "../db.js";

const router = express.Router();

router.get("/overview", requireSession, async (_req, res) => {
  const [summaryRes, hostsRes, recentFailRes] = await Promise.all([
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
      SELECT DISTINCT hostname FROM runs ORDER BY hostname ASC LIMIT 100
    `),
    pool.query(`
      SELECT run_id, job, hostname, status, exit_code, duration_ms, started_at,
             LEFT(COALESCE(NULLIF(stderr, ''), error, ''), 180) AS detail
      FROM runs
      WHERE status != 'ok'
      ORDER BY started_at DESC
      LIMIT 6
    `),
  ]);

  const s = summaryRes.rows[0];
  const successRate = s.total_runs > 0 ? Number(((s.ok_runs / s.total_runs) * 100).toFixed(1)) : 100;

  return res.json({
    summary: { ...s, success_rate: successRate },
    hosts: hostsRes.rows.map((r) => r.hostname),
    recentFailures: recentFailRes.rows,
  });
});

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
    SELECT l.job, l.run_id AS last_run_id, l.hostname, l.status AS last_status,
           l.exit_code AS last_exit_code, l.duration_ms AS last_duration_ms,
           l.started_at AS last_started_at,
           s.total_runs, s.ok_runs, s.failed_runs, s.avg_duration_ms
    FROM latest l
    JOIN stats s ON s.job = l.job
    ORDER BY l.started_at DESC
  `);

  return res.json({ jobs: rows });
});

router.delete("/jobs/:job", requireSession, async (req, res) => {
  const job = String(req.params.job || "").trim();
  if (!job) return res.status(400).json({ error: "Invalid job name." });
  const result = await pool.query("DELETE FROM runs WHERE job = $1", [job]);
  await recordAudit({
    actorEmail: req.user.email,
    action: "job.delete",
    target: job,
    details: { deletedRuns: result.rowCount },
    ip: req.ip,
  });
  return res.json({ ok: true, deletedRuns: result.rowCount });
});

export default router;
