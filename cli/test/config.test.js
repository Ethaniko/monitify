import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { loadConfig, saveConfig } from "../src/config.js";
import { parseDurationMs } from "../src/duration.js";

describe("duration", () => {
  it("parses valid durations", () => {
    assert.equal(parseDurationMs("150ms"), 150);
    assert.equal(parseDurationMs("30s"), 30_000);
    assert.equal(parseDurationMs("5m"), 300_000);
    assert.equal(parseDurationMs("2h"), 7_200_000);
    assert.equal(parseDurationMs("1.5s"), 1500);
  });

  it("rejects invalid durations", () => {
    assert.throws(() => parseDurationMs("abc"));
    assert.throws(() => parseDurationMs(-10));
  });
});

describe("config", () => {
  it("writes config with 0600 permissions inside 0700 dir", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-cfg-"));
    const stateDir = path.join(tmpDir, "state");
    try {
      const { configFile } = await saveConfig(
        { url: "https://panel.example.com/", token: "secret-123" },
        { stateDir }
      );
      const dirStat = await fs.stat(stateDir);
      const fileStat = await fs.stat(configFile);
      if (process.platform !== "win32") {
        assert.equal(dirStat.mode & 0o777, 0o700);
        assert.equal(fileStat.mode & 0o777, 0o600);
      }

      const loaded = await loadConfig({}, { MONITIFY_HOME: stateDir });
      assert.equal(loaded.url, "https://panel.example.com");
      assert.equal(loaded.token, "secret-123");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces precedence: flags > env > config file > defaults", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-prec-"));
    try {
      await saveConfig({ url: "https://file.example", token: "file-tok" }, { stateDir: tmpDir });

      const fromEnv = await loadConfig(
        {},
        {
          MONITIFY_HOME: tmpDir,
          MONITIFY_URL: "https://env.example",
          MONITIFY_TOKEN: "env-tok",
        }
      );
      assert.equal(fromEnv.url, "https://env.example");
      assert.equal(fromEnv.token, "env-tok");

      const fromFlags = await loadConfig(
        { url: "https://flag.example", token: "flag-tok" },
        {
          MONITIFY_HOME: tmpDir,
          MONITIFY_URL: "https://env.example",
          MONITIFY_TOKEN: "env-tok",
        }
      );
      assert.equal(fromFlags.url, "https://flag.example");
      assert.equal(fromFlags.token, "flag-tok");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
