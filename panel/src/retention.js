import { pool } from "./db.js";

let timer = null;

export async function runRetentionCleanup() {
  try {
    const { rows } = await pool.query(
      "SELECT retention_days FROM workspace_settings WHERE id = 1 LIMIT 1"
    );
    const days = Math.max(1, Number(rows[0]?.retention_days || 30));
    const result = await pool.query(
      "DELETE FROM runs WHERE started_at < NOW() - ($1::int * INTERVAL '1 day')",
      [days]
    );
    await pool.query("DELETE FROM sessions WHERE expires_at < NOW()");
    if (result.rowCount > 0) {
      console.log(`[retention] Pruned ${result.rowCount} run(s) older than ${days} day(s)`);
    }
  } catch (err) {
    console.error("[retention] Cleanup failed:", err.message);
  }
}

export function startRetentionScheduler(intervalMs = 6 * 60 * 60 * 1000) {
  if (timer) return;
  timer = setInterval(() => {
    runRetentionCleanup();
  }, intervalMs);
  timer.unref?.();
}
