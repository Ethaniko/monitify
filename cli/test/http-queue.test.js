import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { listQueuedFiles } from "../src/queue.js";
import { reportRun } from "../src/reporters/http.js";

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("http reporter + auto-flushing queue", () => {
  it("sends RunRecord with Bearer token, queues on 500, and auto-flushes on next success", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-q-"));
    const queueDir = path.join(tmpDir, "queue");
    const received = [];
    let failMode = true;

    const { server, url } = await startMockServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));

      if (failMode) {
        res.writeHead(500);
        res.end("boom");
        return;
      }

      received.push({
        url: req.url,
        auth: req.headers.authorization,
        body,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });

    try {
      const rec1 = { runId: "run-1", job: "backup", status: "failed", exitCode: 1, cliVersion: "0.1.0" };
      const first = await reportRun({
        url,
        token: "tok-xyz",
        record: rec1,
        queueDir,
        retries: 1,
        retryBaseMs: 10,
      });
      assert.equal(first.sent, false);
      assert.equal(first.queued, true);

      const queuedBefore = await listQueuedFiles(queueDir);
      assert.equal(queuedBefore.length, 1);

      if (process.platform !== "win32") {
        const qStat = await fs.stat(path.join(queueDir, queuedBefore[0]));
        assert.equal(qStat.mode & 0o777, 0o600);
      }

      // Server recovers -> next successful run should auto-flush run-1
      failMode = false;
      const rec2 = { runId: "run-2", job: "backup", status: "ok", exitCode: 0, cliVersion: "0.1.0" };
      const second = await reportRun({
        url,
        token: "tok-xyz",
        record: rec2,
        queueDir,
        retries: 0,
      });
      assert.equal(second.sent, true);
      assert.equal(second.flushResult.sent, 1);

      const queuedAfter = await listQueuedFiles(queueDir);
      assert.equal(queuedAfter.length, 0);

      assert.equal(received.length, 2);
      assert.equal(received[0].url, "/api/v1/runs");
      assert.equal(received[0].auth, "Bearer tok-xyz");
      assert.deepEqual(
        received.map((r) => r.body.runId),
        ["run-2", "run-1"]
      );
    } finally {
      server.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("does not retry or queue on 400 client error", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-400-"));
    const queueDir = path.join(tmpDir, "queue");
    let hits = 0;

    const { server, url } = await startMockServer((req, res) => {
      hits += 1;
      res.writeHead(400);
      res.end("bad request");
    });

    try {
      const res = await reportRun({
        url,
        record: { runId: "bad-1", job: "backup", status: "ok" },
        queueDir,
        retries: 2,
        retryBaseMs: 10,
      });
      assert.equal(res.sent, false);
      assert.equal(res.queued, false);
      assert.equal(hits, 1);
      assert.equal((await listQueuedFiles(queueDir)).length, 0);
    } finally {
      server.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
