import crypto from "node:crypto";
import { config } from "./config.js";
import { pool } from "./db.js";

export const SESSION_COOKIE_NAME = "monitify_session";

export function hashToken(raw) {
  return crypto.createHash("sha256").update(String(raw)).digest("hex");
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, expectedHex] = storedHash.split(":");
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function generateApiKey() {
  const raw = `mk_${crypto.randomBytes(24).toString("base64url")}`;
  return {
    raw,
    prefix: raw.slice(0, 10),
    hash: hashToken(raw),
  };
}

export function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

export function setSessionCookie(res, token) {
  const maxAge = config.sessionTtlDays * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Path=/`,
    `HttpOnly`,
    `SameSite=Lax`,
    `Max-Age=${maxAge}`,
  ];
  if (config.cookieSecure) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

export function clearSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

export async function createSession(userId) {
  const raw = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(raw);
  const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
  await pool.query(
    "INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
    [userId, tokenHash, expiresAt]
  );
  return raw;
}

export async function requireSession(req, res, next) {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      return res.status(401).json({ error: "Authentication required" });
    }
    const tokenHash = hashToken(token);
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()
       LIMIT 1`,
      [tokenHash]
    );
    if (rows.length === 0) {
      clearSessionCookie(res);
      return res.status(401).json({ error: "Session expired" });
    }
    req.user = rows[0];
    req.sessionTokenHash = tokenHash;
    return next();
  } catch (err) {
    console.error("[auth] session check failed:", err.message);
    return res.status(500).json({ error: "Authentication error" });
  }
}

export async function requireApiKey(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
    if (!match) {
      return res.status(401).json({ error: "Missing Bearer API key" });
    }
    const keyHash = hashToken(match[1]);
    const { rows } = await pool.query(
      `SELECT id, name, key_prefix FROM api_keys
       WHERE key_hash = $1 AND revoked_at IS NULL
       LIMIT 1`,
      [keyHash]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: "Invalid or revoked API key" });
    }
    req.apiKey = rows[0];
    pool.query("UPDATE api_keys SET last_used_at = NOW() WHERE id = $1", [rows[0].id]).catch(() => {});
    return next();
  } catch (err) {
    console.error("[auth] api key check failed:", err.message);
    return res.status(500).json({ error: "Authentication error" });
  }
}

export async function seedAdminIfConfigured() {
  if (!config.adminEmail || !config.adminPassword) return;
  const existing = await pool.query("SELECT COUNT(*)::int AS count FROM users");
  if (existing.rows[0].count > 0) return;

  await pool.query(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'admin')",
    [config.adminEmail, hashPassword(config.adminPassword)]
  );
  console.log(`[auth] Seeded initial admin user: ${config.adminEmail}`);
}
