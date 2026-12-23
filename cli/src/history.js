import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_MAX_HISTORY_BYTES,
  DEFAULT_MAX_HISTORY_LINES,
  FILE_MODE,
  ensureSecureDir,
  writeSecureFile,
} from "./config.js";

const LOCK_RETRY_MS = 15;
const LOCK_TIMEOUT_MS = 5000;
const STALE_LOCK_MS = 30_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireLock(lockFile) {
  await ensureSecureDir(path.dirname(lockFile));
  const deadline = Date.now() + LOCK_TIMEOUT_MS;

  while (true) {
    try {
      const handle = await fs.open(lockFile, "wx", FILE_MODE);
      await handle.writeFile(`${process.pid} ${Date.now()}\n`, "utf8");
      await handle.close();
      return async () => {
        try {
          await fs.unlink(lockFile);
        } catch {
          // Already removed
        }
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;

      // Recover stale lock left behind by a crashed process
      try {
        const stat = await fs.stat(lockFile);
        if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
          await fs.unlink(lockFile);
          continue;
        }
      } catch {
        // Lock vanished between check and stat; retry immediately
        continue;
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for history lock: ${lockFile}`);
      }
      await sleep(LOCK_RETRY_MS + Math.floor(Math.random() * 15));
    }
  }
}

export async function withHistoryLock(historyFile, fn) {
  const lockFile = `${historyFile}.lock`;
  const release = await acquireLock(lockFile);
  try {
    return await fn();
  } finally {
    await release();
  }
}

function trimLines(rawContent, maxLines, maxBytes) {
  const lines = rawContent.split("\n").filter((line) => line.length > 0);
  let kept = lines.length > maxLines ? lines.slice(lines.length - maxLines) : lines;

  // Enforce byte cap while always keeping at least the newest single entry if possible
  if (kept.length > 1 && Buffer.byteLength(`${kept.join("\n")}\n`, "utf8") > maxBytes) {
    let totalBytes = 0;
    const result = [];
    for (let i = kept.length - 1; i >= 0; i -= 1) {
      const lineBytes = Buffer.byteLength(kept[i], "utf8") + 1;
      if (result.length > 0 && totalBytes + lineBytes > maxBytes) {
        break;
      }
      result.push(kept[i]);
      totalBytes += lineBytes;
    }
    kept = result.reverse();
  }

  return `${kept.join("\n")}\n`;
}

export async function appendHistory(
  historyFile,
  record,
  { maxLines = DEFAULT_MAX_HISTORY_LINES, maxBytes = DEFAULT_MAX_HISTORY_BYTES } = {}
) {
  const serialized = `${JSON.stringify(record)}\n`;

  await withHistoryLock(historyFile, async () => {
    await ensureSecureDir(path.dirname(historyFile));

    const handle = await fs.open(historyFile, "a", FILE_MODE);
    try {
      await handle.writeFile(serialized, "utf8");
    } finally {
      await handle.close();
    }

    try {
      await fs.chmod(historyFile, FILE_MODE);
    } catch {
      // Ignore on filesystems that don't support POSIX chmod
    }

    const stat = await fs.stat(historyFile);
    if (stat.size <= maxBytes) {
      const content = await fs.readFile(historyFile, "utf8");
      const lineCount = content.split("\n").filter((l) => l.length > 0).length;
      if (lineCount <= maxLines) {
        return;
      }
      const trimmed = trimLines(content, maxLines, maxBytes);
      await writeSecureFile(historyFile, trimmed);
      return;
    }

    const content = await fs.readFile(historyFile, "utf8");
    const trimmed = trimLines(content, maxLines, maxBytes);
    await writeSecureFile(historyFile, trimmed);
  });
}

export async function readHistory(historyFile, { job = null, limit = 20 } = {}) {
  let content;
  try {
    content = await fs.readFile(historyFile, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }

  const lines = content.split("\n").filter((line) => line.length > 0);
  const records = [];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (job && parsed.job !== job) continue;
      records.push(parsed);
      if (records.length >= limit) break;
    } catch {
      // Skip corrupted line safely
    }
  }
  return records;
}
