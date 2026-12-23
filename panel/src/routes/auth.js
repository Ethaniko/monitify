import express from "express";
import {
  clearSessionCookie,
  createSession,
  hashPassword,
  requireSession,
  setSessionCookie,
  verifyPassword,
} from "../auth.js";
import { pool, recordAudit } from "../db.js";

const router = express.Router();

function isValidEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

router.get("/status", async (_req, res) => {
  const { rows } = await pool.query("SELECT COUNT(*)::int AS count FROM users");
  res.json({ needsSetup: rows[0].count === 0 });
});

router.post("/setup", async (req, res) => {
  const existing = await pool.query("SELECT COUNT(*)::int AS count FROM users");
  if (existing.rows[0].count > 0) {
    return res.status(409).json({ error: "Initial setup is already completed." });
  }

  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  if (!isValidEmail(email)) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters." });
  }

  const { rows } = await pool.query(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'admin') RETURNING id, email, role",
    [email, hashPassword(password)]
  );
  const user = rows[0];
  const token = await createSession(user.id);
  setSessionCookie(res, token);
  await recordAudit({ actorEmail: user.email, action: "auth.setup", target: user.email, ip: req.ip });
  return res.status(201).json({ user });
});

router.post("/login", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  const { rows } = await pool.query(
    "SELECT id, email, role, password_hash FROM users WHERE email = $1 LIMIT 1",
    [email]
  );
  const user = rows[0];
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  await pool.query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [user.id]);
  const token = await createSession(user.id);
  setSessionCookie(res, token);
  await recordAudit({ actorEmail: user.email, action: "auth.login", ip: req.ip });
  return res.json({ user: { id: user.id, email: user.email, role: user.role } });
});

router.post("/logout", requireSession, async (req, res) => {
  await pool.query("DELETE FROM sessions WHERE token_hash = $1", [req.sessionTokenHash]);
  clearSessionCookie(res);
  await recordAudit({ actorEmail: req.user.email, action: "auth.logout", ip: req.ip });
  return res.json({ ok: true });
});

router.get("/me", requireSession, async (req, res) => {
  return res.json({ user: req.user });
});

export default router;
