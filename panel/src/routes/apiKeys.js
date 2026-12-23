import express from "express";
import { generateApiKey, requireSession } from "../auth.js";
import { pool, recordAudit } from "../db.js";

const router = express.Router();

router.get("/", requireSession, async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, key_prefix, last_used_at, revoked_at, created_at
     FROM api_keys
     ORDER BY created_at DESC`
  );
  return res.json({ keys: rows });
});

router.post("/", requireSession, async (req, res) => {
  const name = String(req.body?.name || "").trim().slice(0, 80);
  if (!name) {
    return res.status(400).json({ error: "Key name is required (e.g. prod-vps-01)." });
  }

  const { raw, prefix, hash } = generateApiKey();
  const { rows } = await pool.query(
    `INSERT INTO api_keys (name, key_prefix, key_hash, created_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, key_prefix, created_at`,
    [name, prefix, hash, req.user.id]
  );

  await recordAudit({
    actorEmail: req.user.email,
    action: "apikey.create",
    target: name,
    details: { prefix },
    ip: req.ip,
  });

  return res.status(201).json({ key: rows[0], token: raw });
});

router.delete("/:id", requireSession, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid API key id." });
  }

  const { rows } = await pool.query(
    `UPDATE api_keys SET revoked_at = NOW()
     WHERE id = $1 AND revoked_at IS NULL
     RETURNING id, name, key_prefix`,
    [id]
  );
  if (rows.length === 0) {
    return res.status(404).json({ error: "API key not found or already revoked." });
  }

  await recordAudit({
    actorEmail: req.user.email,
    action: "apikey.revoke",
    target: rows[0].name,
    details: { prefix: rows[0].key_prefix },
    ip: req.ip,
  });

  return res.json({ ok: true });
});

export default router;
