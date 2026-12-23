import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseDurationMs } from "./duration.js";

export const DIR_MODE = 0o700;
export const FILE_MODE = 0o600;

export const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;
export const DEFAULT_DRAIN_MS = 250;
export const DEFAULT_KILL_GRACE_MS = 5000;
export const DEFAULT_HTTP_TIMEOUT_MS = 5000;
export const DEFAULT_MAX_HISTORY_BYTES = 5 * 1024 * 1024;
export const DEFAULT_MAX_HISTORY_LINES = 1000;
export const DEFAULT_MAX_QUEUE_ITEMS = 500;

export function getStateDir(env = process.env) {
  if (env.MONITIFY_HOME && env.MONITIFY_HOME.trim()) {
    return path.resolve(env.MONITIFY_HOME.trim());
  }
  return path.join(os.homedir(), ".monitify");
}

export function getPaths(stateDir = getStateDir()) {
  return {
    stateDir,
    configFile: path.join(stateDir, "config.json"),
    historyFile: path.join(stateDir, "runs.jsonl"),
    historyLockFile: path.join(stateDir, "runs.jsonl.lock"),
    queueDir: path.join(stateDir, "queue"),
    backupsDir: path.join(stateDir, "backups"),
  };
}

export async function ensureSecureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true, mode: DIR_MODE });
  try {
    await fs.chmod(dirPath, DIR_MODE);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod
  }
}

export async function writeSecureFile(filePath, content) {
  await ensureSecureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: FILE_MODE });
  try {
    await fs.chmod(tmpPath, FILE_MODE);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod
  }
  await fs.rename(tmpPath, filePath);
  try {
    await fs.chmod(filePath, FILE_MODE);
  } catch {
    // Ignore on filesystems that don't support POSIX chmod
  }
}

function parsePositiveInt(value, label) {
  if (value === undefined || value === null || value === "") return undefined;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return num;
}

export function normalizeUrl(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Panel URL must use http:// or https://: ${raw}`);
  }
  return trimmed;
}

export async function readConfigFile(configFile) {
  try {
    const raw = await fs.readFile(configFile, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Config file must contain a JSON object: ${configFile}`);
    }
    return parsed;
  } catch (err) {
    if (err?.code === "ENOENT") return {};
    throw err;
  }
}

export async function saveConfig({ url, token }, options = {}) {
  const paths = getPaths(options.stateDir || getStateDir(options.env));
  const configFile = options.configFile || paths.configFile;
  const existing = await readConfigFile(configFile);
  const next = { ...existing };

  if (url !== undefined) {
    next.url = normalizeUrl(url);
  }
  if (token !== undefined) {
    next.token = token ? String(token).trim() : null;
  }

  await writeSecureFile(configFile, `${JSON.stringify(next, null, 2)}\n`);
  return { configFile, config: next };
}

export async function loadConfig(flags = {}, env = process.env) {
  const stateDir = getStateDir(env);
  const paths = getPaths(stateDir);
  const configFile = flags.config ? path.resolve(flags.config) : paths.configFile;
  const fileConfig = await readConfigFile(configFile);

  const url = normalizeUrl(flags.url ?? env.MONITIFY_URL ?? fileConfig.url ?? null);
  const token = (flags.token ?? env.MONITIFY_TOKEN ?? fileConfig.token ?? null) || null;
  const localFile = flags.localFile
    ? path.resolve(flags.localFile)
    : env.MONITIFY_LOCAL_FILE
      ? path.resolve(env.MONITIFY_LOCAL_FILE)
      : fileConfig.localFile
        ? path.resolve(fileConfig.localFile)
        : paths.historyFile;

  const maxOutputBytes =
    parsePositiveInt(flags.maxOutput, "max-output") ??
    parsePositiveInt(env.MONITIFY_MAX_OUTPUT, "MONITIFY_MAX_OUTPUT") ??
    parsePositiveInt(fileConfig.maxOutputBytes, "maxOutputBytes") ??
    DEFAULT_MAX_OUTPUT_BYTES;

  const timeoutRaw = flags.timeout ?? env.MONITIFY_TIMEOUT ?? fileConfig.timeout ?? null;
  const timeoutMs = timeoutRaw ? parseDurationMs(timeoutRaw) : null;

  const drainMs =
    parsePositiveInt(flags.drainMs, "drain-ms") ??
    parsePositiveInt(fileConfig.drainMs, "drainMs") ??
    DEFAULT_DRAIN_MS;

  const maxHistoryBytes =
    parsePositiveInt(env.MONITIFY_MAX_HISTORY_BYTES, "MONITIFY_MAX_HISTORY_BYTES") ??
    parsePositiveInt(fileConfig.maxHistoryBytes, "maxHistoryBytes") ??
    DEFAULT_MAX_HISTORY_BYTES;

  const maxHistoryLines =
    parsePositiveInt(env.MONITIFY_MAX_HISTORY_LINES, "MONITIFY_MAX_HISTORY_LINES") ??
    parsePositiveInt(fileConfig.maxHistoryLines, "maxHistoryLines") ??
    DEFAULT_MAX_HISTORY_LINES;

  const httpTimeoutMs =
    parsePositiveInt(env.MONITIFY_HTTP_TIMEOUT_MS, "MONITIFY_HTTP_TIMEOUT_MS") ??
    parsePositiveInt(fileConfig.httpTimeoutMs, "httpTimeoutMs") ??
    DEFAULT_HTTP_TIMEOUT_MS;

  const maxQueueItems =
    parsePositiveInt(env.MONITIFY_MAX_QUEUE_ITEMS, "MONITIFY_MAX_QUEUE_ITEMS") ??
    parsePositiveInt(fileConfig.maxQueueItems, "maxQueueItems") ??
    DEFAULT_MAX_QUEUE_ITEMS;

  return {
    stateDir,
    paths,
    configFile,
    url,
    token,
    localFile,
    maxOutputBytes,
    timeoutMs,
    drainMs,
    maxHistoryBytes,
    maxHistoryLines,
    httpTimeoutMs,
    maxQueueItems,
    queueEnabled: flags.noQueue ? false : true,
  };
}
