import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { appendHistory, readHistory } from "../src/history.js";

describe("history", () => {
  it("enforces 0600 permissions and caps line count", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-hist-"));
    const historyFile = path.join(tmpDir, "runs.jsonl");
    try {
      for (let i = 0; i < 10; i += 1) {
        await appendHistory(
          historyFile,
          { runId: `run-${i}`, job: "backup", status: "ok", durationMs: i, startedAt: new Date().toISOString() },
          { maxLines: 5, maxBytes: 1024 * 1024 }
        );
      }

      const stat = await fs.stat(historyFile);
      if (process.platform !== "win32") {
        assert.equal(stat.mode & 0o777, 0o600);
      }

      const records = await readHistory(historyFile, { limit: 20 });
      assert.equal(records.length, 5);
      assert.deepEqual(
        records.map((r) => r.runId),
        ["run-9", "run-8", "run-7", "run-6", "run-5"]
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("caps file size by maxBytes keeping newest runs", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-hist-bytes-"));
    const historyFile = path.join(tmpDir, "runs.jsonl");
    try {
      for (let i = 0; i < 8; i += 1) {
        await appendHistory(
          historyFile,
          {
            runId: `run-${i}`,
            job: "backup",
            status: "ok",
            stdout: "X".repeat(120),
          },
          { maxLines: 1000, maxBytes: 450 }
        );
      }
      const stat = await fs.stat(historyFile);
      assert.ok(stat.size <= 450, `Expected size <= 450, got ${stat.size}`);
      const records = await readHistory(historyFile, { limit: 20 });
      assert.equal(records[0].runId, "run-7");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles concurrent appends without losing runs (locked)", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-hist-lock-"));
    const historyFile = path.join(tmpDir, "runs.jsonl");
    try {
      const count = 20;
      await Promise.all(
        Array.from({ length: count }, (_, i) =>
          appendHistory(
            historyFile,
            { runId: `concurrent-${i}`, job: "j", status: "ok", idx: i },
            { maxLines: 100, maxBytes: 1024 * 1024 }
          )
        )
      );

      const records = await readHistory(historyFile, { limit: 100 });
      assert.equal(records.length, count);
      const ids = new Set(records.map((r) => r.runId));
      assert.equal(ids.size, count);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
