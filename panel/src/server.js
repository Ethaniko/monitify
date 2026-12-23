import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { seedAdminIfConfigured } from "./auth.js";
import { config } from "./config.js";
import { pool, runMigrations, waitForDatabase } from "./db.js";
import apiKeysRouter from "./routes/apiKeys.js";
import authRouter from "./routes/auth.js";
import jobsRouter from "./routes/jobs.js";
import runsRouter from "./routes/runs.js";
import settingsRouter from "./routes/settings.js";
import { runRetentionCleanup, startRetentionScheduler } from "./retention.js";

const app = express();
if (config.trustProxy) {
  app.set("trust proxy", 1);
}

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
  })
);

app.use(express.json({ limit: config.maxBodySize }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

app.get("/api/v1/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, error: "Database unavailable" });
  }
});

app.get("/api/v1/internal/domain-check", async (req, res) => {
  const requested = String(req.query.domain || "").trim().toLowerCase();
  if (!requested) {
    return res.status(400).send("Missing domain");
  }
  try {
    const { rows } = await pool.query(
      "SELECT custom_domain FROM workspace_settings WHERE id = 1 LIMIT 1"
    );
    const saved = String(rows[0]?.custom_domain || "").trim().toLowerCase();
    if (saved && requested === saved) {
      return res.status(200).send("OK");
    }
    return res.status(403).send("Domain not allowed");
  } catch {
    return res.status(500).send("Error");
  }
});

app.use("/api/v1/auth", authLimiter, authRouter);
app.use("/api/v1/runs", runsRouter);
app.use("/api/v1", jobsRouter);
app.use("/api/v1/api-keys", apiKeysRouter);
app.use("/api/v1/settings", settingsRouter);

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
app.use(express.static(publicDir));

app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API route not found" });
  }
  return res.sendFile(path.join(publicDir, "index.html"));
});

app.use((err, _req, res, _next) => {
  console.error("[server]", err);
  res.status(500).json({ error: "Internal server error" });
});

async function start() {
  await waitForDatabase();
  await runMigrations();
  await seedAdminIfConfigured();
  await runRetentionCleanup();
  startRetentionScheduler();

  app.listen(config.port, "0.0.0.0", () => {
    console.log(`[monitify-panel] Listening on http://0.0.0.0:${config.port}`);
  });
}

start().catch((err) => {
  console.error("[monitify-panel] Fatal startup error:", err);
  process.exit(1);
});
