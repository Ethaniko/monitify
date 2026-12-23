import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runCommand } from "../src/runner.js";

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

describe("runner", () => {
  it("captures stdout and exit code 0", async () => {
    const { record, exitCode } = await runCommand({
      job: "ok-job",
      command: [process.execPath, "-e", "console.log('hello monitify')"],
      passthrough: false,
    });
    assert.equal(exitCode, 0);
    assert.equal(record.status, "ok");
    assert.equal(record.exitCode, 0);
    assert.equal(record.stdout.trim(), "hello monitify");
    assert.ok(record.durationMs >= 0);
    assert.ok(record.runId);
  });

  it("captures stderr and preserves non-zero exit code", async () => {
    const { record, exitCode } = await runCommand({
      job: "fail-job",
      command: [process.execPath, "-e", "console.error('No space left on device'); process.exit(42)"],
      passthrough: false,
    });
    assert.equal(exitCode, 42);
    assert.equal(record.status, "failed");
    assert.equal(record.exitCode, 42);
    assert.ok(record.stderr.includes("No space left on device"));
  });

  it("reports spawn error when command does not exist", async () => {
    const { record, exitCode } = await runCommand({
      job: "missing-job",
      command: ["definitely-not-a-real-command-xyz-123"],
      passthrough: false,
    });
    assert.equal(exitCode, 127);
    assert.equal(record.status, "error");
    assert.ok(record.error);
  });

  it("kills the whole process group on timeout", { skip: process.platform === "win32" }, async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-pg-"));
    const pidFile = path.join(tmpDir, "grandchild.pid");
    try {
      const { record, exitCode } = await runCommand({
        job: "timeout-pg",
        command: [`sleep 30 & echo $! > "${pidFile}"; wait`],
        shell: true,
        timeoutMs: 250,
        killGraceMs: 200,
        passthrough: false,
      });
      assert.equal(exitCode, 124);
      assert.equal(record.status, "timeout");

      const grandchildPid = Number((await fs.readFile(pidFile, "utf8")).trim());
      assert.ok(grandchildPid > 0);
      // Wait briefly for OS to reap the killed grandchild
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(isPidAlive(grandchildPid), false, `Grandchild PID ${grandchildPid} should be dead`);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("does not hang when a background process keeps stdout/stderr open", { skip: process.platform === "win32" }, async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-fd-"));
    const pidFile = path.join(tmpDir, "bg.pid");
    const started = Date.now();
    try {
      const { record, exitCode } = await runCommand({
        job: "lingering-fd",
        command: [`echo parent-done; sleep 10 & echo $! > "${pidFile}"; exit 0`],
        shell: true,
        drainMs: 150,
        passthrough: false,
      });
      const elapsed = Date.now() - started;
      assert.equal(exitCode, 0);
      assert.equal(record.status, "ok");
      assert.ok(record.stdout.includes("parent-done"));
      assert.ok(elapsed < 3000, `Expected wrapper not to hang, took ${elapsed}ms`);
    } finally {
      try {
        const bgPid = Number((await fs.readFile(pidFile, "utf8")).trim());
        if (bgPid > 0) spawnSync("kill", ["-9", String(bgPid)]);
      } catch {
        // Ignore cleanup errors
      }
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("uses process.env.SHELL when --shell is enabled", { skip: process.platform === "win32" }, async () => {
    const { record, exitCode } = await runCommand({
      job: "bash-job",
      command: ["echo ${BASH_VERSION:-no-bash}"],
      shell: true,
      env: { ...process.env, SHELL: "/bin/bash" },
      passthrough: false,
    });
    assert.equal(exitCode, 0);
    assert.ok(record.stdout.trim() !== "no-bash", `Expected bash version, got: ${record.stdout}`);
  });
});
