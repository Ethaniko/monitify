import express from "express";
import { sendFailureWebhook } from "../alerts.js";
import { requireApiKey, requireSession } from "../auth.js";
import { pool } from "../db.js";

const router = express.Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_STATUSES = new Set(["ok", "failed", "timeout", "error"]);

router.post("/", requireApiKey, async (req, res) => {
  const body = req.body || {};
  const runId = String(body.runId || "").trim();
  const job = String(body.job || "").trim().slice(0, 128);
  const status = String(body.status || "").trim();

  if (!UUID_RE.test(runId)) {
    return res.status(400).json({ error: "Invalid or missing runId (UUID required)." });
  }
  if (!job) {
    return res.status(400).json({ error: "Missing job name." });
  }
  if (!VALID_STATUSES.has(status)) {
    return res.status(400).json({ error: "Invalid status." });
  }

  const startedAt = body.startedAt ? new Date(body.startedAt) : new Date();
  const finishedAt = body.finishedAt ? new Date(body.finishedAt) : new Date();
  if (Number.isNaN(startedAt.getTime()) || Number.isNaN(finishedAt.getTime())) {
    return res.status(400).json({ error: "Invalid startedAt/finishedAt timestamp." });
  }

  const hostname = String(body.host?.hostname || "unknown").slice(0, 128);
  const platform = body.host?.platform ? String(body.host.platform).slice(0, 32) : null;
  const pid = Number.isInteger(body.host?.pid) ? body.host.pid : null;
  const command = Array.isArray(body.command) ? body.command : [];
  const durationMs = Math.max(0, Math.round(Number(body.durationMs) || 0));
  const exitCode = Number.isInteger(body.exitCode) ? body.exitCode : null;

  const { rows } = await pool.query(
    `INSERT INTO runs (
       run_id, job, hostname, platform, pid, command, shell,
       status, exit_code, signal, error, started_at, finished_at, duration_ms,
       stdout, stdout_truncated, stderr, stderr_truncated, cwd, cli_version
     ) VALUES (
       $1, $2, $3, $4, $5, $6::jsonb, $7,
       $8, $9, $10, $11, $12, $13, $14,
       $15, $16, $17, $18, $19, $20
     )
     ON CONFLICT (run_id) DO NOTHING
     RETURNING *`,
    [
      runId,
      job,
      hostname,
      platform,
      pid,
      JSON.stringify(command),
      Boolean(body.shell),
      status,
      exitCode,
      body.signal ? String(body.signal).slice(0, 32) : null,
      body.error ? String(body.error).slice(0, 2000) : null,
      startedAt.toISOString(),
      finishedAt.toISOString(),
      durationMs,
      String(body.stdout || ""),
      Boolean(body.stdoutTruncated),
      String(body.stderr || ""),
      Boolean(body.stderrTruncated),
      body.cwd ? String(body.cwd).slice(0, 512) : null,
      body.cliVersion ? String(body.cliVersion).slice(0, 32) : null,
    ]
  );

  if (rows.length === 0) {
    return res.status(200).json({ ok: true, duplicate: true, runId });
  }

  sendFailureWebhook(rows[0]).catch(() => {});
  return res.status(201).json({ ok: true, duplicate: false, runId });
});

router.get("/", requireSession, async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
  const job = req.query.job ? String(req.query.job).trim() : null;
  const status = req.query.status && VALID_STATUSES.has(String(req.query.status))
    ? String(req.query.status)
    : null;
  const hostname = req.query.hostname ? String(req.query.hostname).trim() : null;
  const search = req.query.q ? String(req.query.q).trim() : null;

  const where = [];
  const params = [];

  if (job) {
    params.push(job);
    where.push(`job = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (hostname) {
    params.push(hostname);
    where.push(`hostname = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(job ILIKE $${params.length} OR hostname ILIKE $${params.length} OR stderr ILIKE $${params.length} OR stdout ILIKE $${params.length})`);
  }

  params.push(limit);
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const { rows } = await pool.query(
    `SELECT run_id, job, hostname, status, exit_code, signal, error,
            started_at, finished_at, duration_ms, stdout_truncated, stderr_truncated,
            LEFT(stderr, 200) AS stderr_preview,
            LEFT(stdout, 200) AS stdout_preview
     FROM runs
     ${whereSql}
     ORDER BY started_at DESC
     LIMIT $${params.length}`,
    params
  );

  return res.json({ runs: rows });
});

router.get("/:runId", requireSession, async (req, res) => {
  const runId = String(req.params.runId || "");
  if (!UUID_RE.test(runId)) {
    return res.status(400).json({ error: "Invalid runId." });
  }
  const { rows } = await pool.query("SELECT * FROM runs WHERE run_id = $1 LIMIT 1", [runId]);
  if (rows.length === 0) {
    return res.status(404).json({ error: "Run not found." });
  }
  return res.json({ run: rows[0] });
});

export default router;
