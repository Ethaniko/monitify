import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { ensureSecureDir, writeSecureFile } from "./config.js";

const SPECIAL_SCHEDULES = new Set([
  "@reboot",
  "@yearly",
  "@annually",
  "@monthly",
  "@weekly",
  "@daily",
  "@midnight",
  "@hourly",
]);

const ENV_LINE_RE = /^[A-Za-z_][A-Za-z0-9_]*\s*=/;
const INLINE_ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

export function shellQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

/**
 * Split a raw cron command at the first unescaped `%`.
 * Backslash escapes (`\%`, `\\`) are respected so `\%` stays inside the command part.
 */
export function splitCronPercent(rawCommand) {
  for (let i = 0; i < rawCommand.length; i += 1) {
    const ch = rawCommand[i];
    if (ch === "\\") {
      i += 1; // Skip escaped character (e.g., \% or \\)
      continue;
    }
    if (ch === "%") {
      return {
        commandPart: rawCommand.slice(0, i).trimEnd(),
        stdinPart: rawCommand.slice(i), // includes leading '%'
      };
    }
  }
  return { commandPart: rawCommand, stdinPart: "" };
}

/**
 * Parse a cron line into { schedule, command } or null if it's not a job line.
 */
export function parseCronLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  if (ENV_LINE_RE.test(trimmed)) return null;

  const firstSpace = trimmed.search(/\s/);
  if (firstSpace === -1) return null;

  const firstToken = trimmed.slice(0, firstSpace);
  if (SPECIAL_SCHEDULES.has(firstToken.toLowerCase())) {
    const command = trimmed.slice(firstSpace).trim();
    if (!command) return null;
    return { schedule: firstToken, command };
  }

  // Standard 5-field cron schedule: min hour dom mon dow command
  const match = /^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+([\s\S]+)$/.exec(trimmed);
  if (!match) return null;
  return { schedule: match[1], command: match[2].trim() };
}

/**
 * Tokenize just enough of the command prefix to skip inline KEY=VAL assignments
 * and extract a clean job slug from the executable.
 */
function extractExecutableToken(commandPart) {
  let i = 0;
  const len = commandPart.length;

  while (i < len) {
    while (i < len && /\s/.test(commandPart[i])) i += 1;
    if (i >= len) break;

    let token = "";
    let quote = null;
    while (i < len) {
      const ch = commandPart[i];
      if (quote) {
        if (quote === '"' && ch === "\\" && i + 1 < len) {
          token += commandPart[i + 1];
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
          i += 1;
          continue;
        }
        token += ch;
        i += 1;
        continue;
      }

      if (ch === "'" || ch === '"') {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === "\\" && i + 1 < len) {
        token += commandPart[i + 1];
        i += 2;
        continue;
      }
      if (/\s/.test(ch)) break;
      token += ch;
      i += 1;
    }

    if (!token) continue;
    if (INLINE_ENV_RE.test(token)) continue;
    return token;
  }

  return "cron-job";
}

export function deriveJobSlug(commandPart, usedSlugs) {
  const token = extractExecutableToken(commandPart);
  const base = path.posix.basename(token).replace(/\.[a-z0-9]+$/i, "");
  let slug = base
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

  if (!slug) slug = "cron-job";

  if (!usedSlugs.has(slug)) {
    usedSlugs.add(slug);
    return slug;
  }

  let n = 2;
  while (usedSlugs.has(`${slug}-${n}`)) {
    n += 1;
  }
  const unique = `${slug}-${n}`;
  usedSlugs.add(unique);
  return unique;
}

export function isAlreadyWrapped(command, scriptPath = "") {
  if (/monitify\.js['"]?\s+run\b/.test(command)) return true;
  if (/(?:^|\s)monitify\s+run\b/.test(command)) return true;
  if (scriptPath && command.includes(scriptPath) && /\brun\b/.test(command)) return true;
  return false;
}

export function wrapCrontabContent(
  content,
  { nodePath = process.execPath, scriptPath }
) {
  if (!scriptPath) {
    throw new Error("Missing scriptPath for wrapCrontabContent.");
  }

  const lines = content.split("\n");
  const usedSlugs = new Set();
  const output = [];
  let wrappedCount = 0;

  // First pass: reserve slugs already used by wrapped lines
  for (const line of lines) {
    const match = /--job\s+(['"]?)([a-zA-Z0-9_-]+)\1/.exec(line);
    if (match && isAlreadyWrapped(line, scriptPath)) {
      usedSlugs.add(match[2]);
    }
  }

  for (const line of lines) {
    const parsed = parseCronLine(line);
    if (!parsed || isAlreadyWrapped(parsed.command, scriptPath)) {
      output.push(line);
      continue;
    }

    const { commandPart, stdinPart } = splitCronPercent(parsed.command);
    if (!commandPart) {
      output.push(line);
      continue;
    }

    const slug = deriveJobSlug(commandPart, usedSlugs);
    const wrappedCmd = `${shellQuote(nodePath)} ${shellQuote(scriptPath)} run --job ${slug} --shell -- ${shellQuote(commandPart)}${stdinPart}`;
    output.push(`${parsed.schedule} ${wrappedCmd}`);
    wrappedCount += 1;
  }

  return {
    content: output.join("\n"),
    wrappedCount,
    changed: wrappedCount > 0,
  };
}

export function readSystemCrontab() {
  const res = spawnSync("crontab", ["-l"], { encoding: "utf8" });
  if (res.error) {
    throw new Error(`Failed to run crontab -l: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const stderr = (res.stderr || "").toLowerCase();
    if (stderr.includes("no crontab")) {
      return "";
    }
    throw new Error(`crontab -l failed (exit ${res.status}): ${(res.stderr || "").trim()}`);
  }
  return res.stdout || "";
}

export function writeSystemCrontab(content) {
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  const res = spawnSync("crontab", ["-"], {
    input: normalized,
    encoding: "utf8",
  });
  if (res.error) {
    throw new Error(`Failed to run crontab -: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`crontab - failed (exit ${res.status}): ${(res.stderr || "").trim()}`);
  }
}

export async function saveCrontabBackup(backupsDir, content) {
  await ensureSecureDir(backupsDir);
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(backupsDir, `crontab-${ts}.bak`);
  await writeSecureFile(backupPath, content);
  return backupPath;
}

export async function listCrontabBackups(backupsDir) {
  let entries;
  try {
    entries = await fs.readdir(backupsDir);
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }
  return entries
    .filter((name) => name.startsWith("crontab-") && name.endsWith(".bak"))
    .sort()
    .reverse()
    .map((name) => path.join(backupsDir, name));
}

export function formatLineDiff(currentContent, targetContent) {
  const currentLines = currentContent.split("\n");
  const targetLines = targetContent.split("\n");
  const maxLen = Math.max(currentLines.length, targetLines.length);
  const diff = [];

  for (let i = 0; i < maxLen; i += 1) {
    const a = currentLines[i];
    const b = targetLines[i];
    if (a === b) {
      diff.push(`  ${a ?? ""}`);
    } else {
      if (a !== undefined) diff.push(`- ${a}`);
      if (b !== undefined) diff.push(`+ ${b}`);
    }
  }

  return diff.join("\n");
}
