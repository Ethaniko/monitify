import dns from "node:dns/promises";
import express from "express";
import { requireSession } from "../auth.js";
import { pool, recordAudit } from "../db.js";

const router = express.Router();

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

function normalizeDomain(raw) {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (!cleaned) return null;
  if (!DOMAIN_RE.test(cleaned)) {
    throw new Error("Enter a valid domain name (e.g. monitify.yourdomain.com).");
  }
  return cleaned;
}

function normalizeWebhook(raw) {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Alert webhook URL must be a valid http(s) URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Alert webhook URL must use http:// or https://.");
  }
  return trimmed;
}

router.get("/", requireSession, async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT workspace_name, theme, custom_domain, retention_days, alert_webhook_url, updated_at
     FROM workspace_settings
     WHERE id = 1 LIMIT 1`
  );
  return res.json({ settings: rows[0] });
});

router.patch("/", requireSession, async (req, res) => {
  const body = req.body || {};
  const { rows: existingRows } = await pool.query(
    "SELECT * FROM workspace_settings WHERE id = 1 LIMIT 1"
  );
  const current = existingRows[0];

  let customDomain = current.custom_domain;
  let webhookUrl = current.alert_webhook_url;
  try {
    if ("custom_domain" in body) customDomain = normalizeDomain(body.custom_domain);
    if ("alert_webhook_url" in body) webhookUrl = normalizeWebhook(body.alert_webhook_url);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const workspaceName =
    "workspace_name" in body
      ? String(body.workspace_name || "Monitify").trim().slice(0, 64) || "Monitify"
      : current.workspace_name;

  const theme =
    "theme" in body
      ? body.theme === "light" || body.theme === "dark"
        ? body.theme
        : null
      : current.theme;
  if (!theme) {
    return res.status(400).json({ error: "Theme must be 'light' or 'dark'." });
  }

  const retentionDays =
    "retention_days" in body ? Number(body.retention_days) : current.retention_days;
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
    return res.status(400).json({ error: "Retention days must be between 1 and 3650." });
  }

  const { rows } = await pool.query(
    `UPDATE workspace_settings
     SET workspace_name = $1,
         theme = $2,
         custom_domain = $3,
         retention_days = $4,
         alert_webhook_url = $5,
         updated_at = NOW()
     WHERE id = 1
     RETURNING workspace_name, theme, custom_domain, retention_days, alert_webhook_url, updated_at`,
    [workspaceName, theme, customDomain, retentionDays, webhookUrl]
  );

  await recordAudit({
    actorEmail: req.user.email,
    action: "settings.update",
    target: "workspace_settings",
    details: {
      theme,
      custom_domain: customDomain,
      retention_days: retentionDays,
      webhook_configured: Boolean(webhookUrl),
    },
    ip: req.ip,
  });

  return res.json({ settings: rows[0] });
});

router.get("/domain-status", requireSession, async (_req, res) => {
  const { rows } = await pool.query(
    "SELECT custom_domain FROM workspace_settings WHERE id = 1 LIMIT 1"
  );
  const domain = rows[0]?.custom_domain || null;
  if (!domain) {
    return res.json({ configured: false, domain: null, resolved: false, records: [] });
  }

  let aRecords = [];
  let cnameRecords = [];
  try {
    aRecords = await dns.resolve4(domain);
  } catch {}
  try {
    cnameRecords = await dns.resolveCname(domain);
  } catch {}

  const records = [...aRecords, ...cnameRecords];
  return res.json({
    configured: true,
    domain,
    resolved: records.length > 0,
    records,
  });
});

router.get("/audit", requireSession, async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, actor_email, action, target, details, ip, created_at
     FROM audit_logs
     ORDER BY created_at DESC
     LIMIT 100`
  );
  return res.json({ logs: rows });
});

export default router;
