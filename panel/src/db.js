import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "./config.js";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 15,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");

export async function waitForDatabase(maxAttempts = 20, delayMs = 1000) {
  for (let i = 1; i <= maxAttempts; i += 1) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (err) {
      if (i === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export async function runMigrations() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const existing = await pool.query(
      "SELECT 1 FROM schema_migrations WHERE filename = $1 LIMIT 1",
      [file]
    );
    if (existing.rowCount > 0) continue;

    const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`[db] Applied migration ${file}`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
}

export async function recordAudit({ actorEmail = null, action, target = null, details = {}, ip = null }) {
  try {
    await pool.query(
      `INSERT INTO audit_logs (actor_email, action, target, details, ip)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [actorEmail, action, target, JSON.stringify(details), ip]
    );
  } catch (err) {
    console.error("[audit] Failed to write audit log:", err.message);
  }
}
