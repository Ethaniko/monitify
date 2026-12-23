import fs from "node:fs/promises";
import path from "node:path";
import { FILE_MODE, ensureSecureDir } from "./config.js";

function sanitizeJobName(job) {
  return String(job || "job").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

function isPidRunning(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export async function acquireJobLock(locksDir, job) {
  await ensureSecureDir(locksDir);
  const lockFile = path.join(locksDir, `${sanitizeJobName(job)}.lock`);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await fs.open(lockFile, "wx", FILE_MODE);
      await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`, "utf8");
      await handle.close();
      return {
        acquired: true,
        lockFile,
        release: async () => {
          try {
            await fs.unlink(lockFile);
          } catch {}
        },
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const raw = await fs.readFile(lockFile, "utf8");
        const existingPid = Number(raw.trim().split(/\s+/)[0]);
        if (attempt === 0 && !isPidRunning(existingPid)) {
          await fs.unlink(lockFile);
          continue;
        }
        return { acquired: false, lockFile, pid: existingPid || null };
      } catch {
        continue;
      }
    }
  }

  return { acquired: false, lockFile, pid: null };
}
