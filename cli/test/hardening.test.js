import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { acquireJobLock } from "../src/lock.js";
import { redactRecord, redactText } from "../src/redact.js";

describe("redact", () => {
  it("masks common secret formats", () => {
    const input = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret",
      "PASSWORD=supersecret",
      "api_key: my-key-123",
      "token=mk_live_1234567890abcdef",
      "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
    ].join("\n");

    const output = redactText(input);
    assert.ok(!output.includes("supersecret"));
    assert.ok(!output.includes("my-key-123"));
    assert.ok(!output.includes("eyJhbGciOiJIUzI1NiJ9.secret"));
    assert.ok(!output.includes("mk_live_1234567890abcdef"));
    assert.ok(output.includes("[REDACTED_PRIVATE_KEY]"));
    assert.ok(output.includes("[REDACTED]"));
  });

  it("redacts stdout, stderr, and error on a run record", () => {
    const rec = redactRecord({
      stdout: "TOKEN=abcdef123456",
      stderr: "DB_PASSWORD=hunter2",
      error: "Bearer xyz987",
    });
    assert.ok(!rec.stdout.includes("abcdef123456"));
    assert.ok(!rec.stderr.includes("hunter2"));
    assert.ok(rec.error.includes("[REDACTED]"));
  });
});

describe("job lock (--no-overlap)", () => {
  it("blocks concurrent lock acquisition for same job and releases cleanly", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-lock-"));
    try {
      const first = await acquireJobLock(tmpDir, "backup-db");
      assert.equal(first.acquired, true);

      const second = await acquireJobLock(tmpDir, "backup-db");
      assert.equal(second.acquired, false);
      assert.equal(second.pid, process.pid);

      await first.release();

      const third = await acquireJobLock(tmpDir, "backup-db");
      assert.equal(third.acquired, true);
      await third.release();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
