import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_MAX_QUEUE_ITEMS, ensureSecureDir, writeSecureFile } from "./config.js";

function sanitizeFilenamePart(value) {
  return String(value || "run").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

export async function enqueueRecord(queueDir, record, { maxItems = DEFAULT_MAX_QUEUE_ITEMS } = {}) {
  await ensureSecureDir(queueDir);

  const existing = await listQueuedFiles(queueDir);
  if (existing.length >= maxItems) {
    // Drop oldest entries to keep disk usage bounded
    const toRemove = existing.slice(0, existing.length - maxItems + 1);
    for (const file of toRemove) {
      await removeQueuedFile(path.join(queueDir, file));
    }
  }

  const ts = String(Date.now()).padStart(15, "0");
  const id = sanitizeFilenamePart(record.runId);
  const filePath = path.join(queueDir, `${ts}-${id}.json`);
  const entry = {
    enqueuedAt: new Date().toISOString(),
    attempts: 1,
    record,
  };
  await writeSecureFile(filePath, `${JSON.stringify(entry)}\n`);
  return filePath;
}

export async function listQueuedFiles(queueDir) {
  let entries;
  try {
    entries = await fs.readdir(queueDir);
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }
  return entries.filter((name) => name.endsWith(".json")).sort();
}

export async function removeQueuedFile(filePath) {
  try {
    await fs.unlink(filePath);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
}

export async function flushQueue(queueDir, sendFn, { maxBatch = 25, onWarn = null } = {}) {
  const files = await listQueuedFiles(queueDir);
  let sent = 0;
  let failed = 0;
  let dropped = 0;

  const batch = files.slice(0, maxBatch);
  for (const name of batch) {
    const filePath = path.join(queueDir, name);
    let entry;
    try {
      const raw = await fs.readFile(filePath, "utf8");
      entry = JSON.parse(raw);
    } catch {
      await removeQueuedFile(filePath);
      dropped += 1;
      continue;
    }

    const record = entry?.record;
    if (!record || !record.runId) {
      await removeQueuedFile(filePath);
      dropped += 1;
      continue;
    }

    try {
      const outcome = await sendFn(record);
      if (outcome.ok) {
        await removeQueuedFile(filePath);
        sent += 1;
      } else if (!outcome.retryable) {
        // 4xx client error — don't loop forever
        onWarn?.(`Dropped queued run ${record.runId} (HTTP ${outcome.status})`);
        await removeQueuedFile(filePath);
        dropped += 1;
      } else {
        failed += 1;
        // Stop draining on transient failure so we don't stall cron
        break;
      }
    } catch {
      failed += 1;
      break;
    }
  }

  return {
    total: files.length,
    attempted: batch.length,
    sent,
    failed,
    dropped,
  };
}
