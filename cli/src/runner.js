import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import { OutputBuffer } from "./capture.js";
import { DEFAULT_DRAIN_MS, DEFAULT_KILL_GRACE_MS, DEFAULT_MAX_OUTPUT_BYTES } from "./config.js";

const SIGNAL_NUMBERS = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGKILL: 9,
  SIGTERM: 15,
};

function killProcessGroup(child, signal) {
  if (!child?.pid) return;
  try {
    if (process.platform === "win32") {
      child.kill(signal);
    } else {
      // Negative PID targets the entire process group (child spawned with detached: true)
      process.kill(-child.pid, signal);
    }
  } catch (err) {
    if (err?.code !== "ESRCH") {
      try {
        child.kill(signal);
      } catch {
        // Already gone
      }
    }
  }
}

export async function runCommand({
  job,
  command,
  shell = false,
  cwd = process.cwd(),
  env = process.env,
  timeoutMs = null,
  drainMs = DEFAULT_DRAIN_MS,
  killGraceMs = DEFAULT_KILL_GRACE_MS,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  passthrough = true,
  cliVersion = "0.1.0",
}) {
  if (!job) {
    throw new Error("Missing required --job name.");
  }
  if (!Array.isArray(command) || command.length === 0) {
    throw new Error("Missing command to execute.");
  }

  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const startNs = process.hrtime.bigint();

  const stdoutBuffer = new OutputBuffer(maxOutputBytes);
  const stderrBuffer = new OutputBuffer(maxOutputBytes);

  let timedOut = false;
  let spawnError = null;
  let exitCode = null;
  let signal = null;
  let childExited = false;
  let killGraceTimer = null;
  let timeoutTimer = null;
  let drainTimer = null;

  const shellExecutable = shell ? env.SHELL || process.env.SHELL || "/bin/sh" : false;
  const bin = shell ? command.join(" ") : command[0];
  const args = shell ? [] : command.slice(1);

  const result = await new Promise((resolve) => {
    let settled = false;
    let child;

    const cleanupTimers = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killGraceTimer) clearTimeout(killGraceTimer);
      if (drainTimer) clearTimeout(drainTimer);
      timeoutTimer = null;
      killGraceTimer = null;
      drainTimer = null;
    };

    const detachSignals = () => {
      process.off("SIGINT", onSigInt);
      process.off("SIGTERM", onSigTerm);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      detachSignals();
      // Ensure lingering pipe handles from backgrounded descendants cannot keep Node alive
      if (child?.stdout && !child.stdout.destroyed) child.stdout.destroy();
      if (child?.stderr && !child.stderr.destroyed) child.stderr.destroy();
      resolve();
    };

    const escalateKill = () => {
      if (killGraceTimer) return;
      killGraceTimer = setTimeout(() => {
        if (!childExited) {
          killProcessGroup(child, "SIGKILL");
        }
      }, killGraceMs);
      killGraceTimer.unref?.();
    };

    const onSigInt = () => {
      killProcessGroup(child, "SIGINT");
      escalateKill();
    };

    const onSigTerm = () => {
      killProcessGroup(child, "SIGTERM");
      escalateKill();
    };

    try {
      child = spawn(bin, args, {
        cwd,
        env,
        shell: shellExecutable,
        detached: process.platform !== "win32",
        stdio: ["inherit", "pipe", "pipe"],
      });
    } catch (err) {
      spawnError = err;
      finish();
      return;
    }

    process.on("SIGINT", onSigInt);
    process.on("SIGTERM", onSigTerm);

    if (timeoutMs && timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        if (childExited) return;
        timedOut = true;
        killProcessGroup(child, "SIGTERM");
        escalateKill();
      }, timeoutMs);
      timeoutTimer.unref?.();
    }

    let stdoutEnded = false;
    let stderrEnded = false;

    const maybeFinishAfterExit = () => {
      if (childExited && stdoutEnded && stderrEnded) {
        finish();
      }
    };

    child.stdout?.on("data", (chunk) => {
      stdoutBuffer.push(chunk);
      if (passthrough) {
        process.stdout.write(chunk);
      }
    });

    child.stderr?.on("data", (chunk) => {
      stderrBuffer.push(chunk);
      if (passthrough) {
        process.stderr.write(chunk);
      }
    });

    child.stdout?.on("end", () => {
      stdoutEnded = true;
      maybeFinishAfterExit();
    });
    child.stdout?.on("close", () => {
      stdoutEnded = true;
      maybeFinishAfterExit();
    });

    child.stderr?.on("end", () => {
      stderrEnded = true;
      maybeFinishAfterExit();
    });
    child.stderr?.on("close", () => {
      stderrEnded = true;
      maybeFinishAfterExit();
    });

    child.on("error", (err) => {
      spawnError = err;
      childExited = true;
      stdoutEnded = true;
      stderrEnded = true;
      finish();
    });

    child.on("exit", (code, sig) => {
      childExited = true;
      exitCode = code;
      signal = sig;
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (killGraceTimer) {
        clearTimeout(killGraceTimer);
        killGraceTimer = null;
      }

      if (stdoutEnded && stderrEnded) {
        finish();
        return;
      }

      // Give stdout/stderr a short window to flush, then destroy open handles
      // so backgrounded children holding inherited FDs cannot hang monitify.
      drainTimer = setTimeout(() => {
        finish();
      }, drainMs);
      drainTimer.unref?.();
    });

    child.on("close", (code, sig) => {
      if (!childExited) {
        exitCode = code;
        signal = sig;
        childExited = true;
      }
      stdoutEnded = true;
      stderrEnded = true;
      finish();
    });
  });

  void result;

  const endNs = process.hrtime.bigint();
  const durationMs = Math.max(0, Number((endNs - startNs) / 1_000_000n));
  const finishedAt = new Date().toISOString();

  const stdoutResult = stdoutBuffer.toResult();
  const stderrResult = stderrBuffer.toResult();

  let status;
  let wrapperExitCode;

  if (spawnError) {
    status = "error";
    wrapperExitCode = 127;
  } else if (timedOut) {
    status = "timeout";
    wrapperExitCode = 124;
  } else if (exitCode === 0 && !signal) {
    status = "ok";
    wrapperExitCode = 0;
  } else {
    status = "failed";
    if (typeof exitCode === "number") {
      wrapperExitCode = exitCode;
    } else if (signal) {
      const sigNum = SIGNAL_NUMBERS[signal] ?? 1;
      wrapperExitCode = 128 + sigNum;
    } else {
      wrapperExitCode = 1;
    }
  }

  const record = {
    schemaVersion: 1,
    runId,
    job,
    command,
    shell: Boolean(shell),
    status,
    exitCode: typeof exitCode === "number" ? exitCode : wrapperExitCode,
    signal: signal || null,
    error: spawnError ? String(spawnError.message || spawnError) : null,
    startedAt,
    finishedAt,
    durationMs,
    stdout: stdoutResult.text,
    stdoutTruncated: stdoutResult.truncated,
    stderr: stderrResult.text,
    stderrTruncated: stderrResult.truncated,
    host: {
      hostname: os.hostname(),
      platform: process.platform,
      pid: process.pid,
    },
    cwd,
    cliVersion,
  };

  return { record, exitCode: wrapperExitCode };
}
