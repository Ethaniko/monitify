export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "production",
  databaseUrl:
    process.env.DATABASE_URL || "postgres://monitify:monitify@localhost:5432/monitify",
  trustProxy: process.env.TRUST_PROXY === "true" || process.env.TRUST_PROXY === "1",
  cookieSecure: process.env.COOKIE_SECURE === "true" || process.env.COOKIE_SECURE === "1",
  sessionTtlDays: Math.max(1, Number(process.env.SESSION_TTL_DAYS || 14)),
  adminEmail: (process.env.ADMIN_EMAIL || "").trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || "",
  defaultRetentionDays: Math.max(1, Number(process.env.RETENTION_DAYS || 30)),
  maxBodySize: process.env.MAX_BODY_SIZE || "2mb",
};
