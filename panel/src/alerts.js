import { pool } from "./db.js";

export async function sendFailureWebhook(run) {
  if (!run || run.status === "ok") return;
  try {
    const { rows } = await pool.query(
      "SELECT alert_webhook_url, workspace_name FROM workspace_settings WHERE id = 1 LIMIT 1"
    );
    const webhookUrl = rows[0]?.alert_webhook_url;
    if (!webhookUrl) return;

    const firstErr = (run.stderr || run.error || "").trim().split("\n")[0] || `exit ${run.exit_code}`;
    const payload = {
      event: "run.failed",
      workspace: rows[0]?.workspace_name || "Monitify",
      runId: run.run_id,
      job: run.job,
      hostname: run.hostname,
      status: run.status,
      exitCode: run.exit_code,
      durationMs: run.duration_ms,
      summary: firstErr.slice(0, 300),
      startedAt: run.started_at,
      text: `[${rows[0]?.workspace_name || "Monitify"}] ${run.status.toUpperCase()}: ${run.job} on ${run.hostname} (${run.duration_ms}ms) — ${firstErr.slice(0, 200)}`,
    };

    await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    console.error("[alerts] Webhook delivery failed:", err.message);
  }
}
