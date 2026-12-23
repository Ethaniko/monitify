import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  formatLineDiff,
  saveCrontabBackup,
  splitCronPercent,
  wrapCrontabContent,
} from "../src/crontab.js";

describe("crontab", () => {
  it("splits at first unescaped % and preserves escaped \\%", () => {
    const res1 = splitCronPercent("date +\\%Y-\\%m-\\%d >> /tmp/d.log");
    assert.equal(res1.commandPart, "date +\\%Y-\\%m-\\%d >> /tmp/d.log");
    assert.equal(res1.stdinPart, "");

    const res2 = splitCronPercent("cat > /tmp/msg %hello world%line2");
    assert.equal(res2.commandPart, "cat > /tmp/msg");
    assert.equal(res2.stdinPart, "%hello world%line2");

    const res3 = splitCronPercent("echo 100\\% done %stdin body");
    assert.equal(res3.commandPart, "echo 100\\% done");
    assert.equal(res3.stdinPart, "%stdin body");
  });

  it("wraps jobs with both full nodePath and scriptPath, preserving comments, env, quotes, % and @daily", () => {
    const raw = [
      "# Nightly backups",
      "SHELL=/bin/bash",
      "MAILTO=ops@example.com",
      "",
      "0 2 * * * /opt/scripts/backup-db.sh --label 'prod db'",
      '30 3 * * * FOO="a b" /usr/bin/python3 /opt/job.py',
      "0 4 * * * cat > /tmp/hi %hello%world",
      "@daily /opt/scripts/backup-db.sh",
    ].join("\n");

    const result = wrapCrontabContent(raw, {
      nodePath: "/usr/local/bin/node",
      scriptPath: "/opt/monitify/bin/monitify.js",
    });

    assert.equal(result.changed, true);
    assert.equal(result.wrappedCount, 4);

    const lines = result.content.split("\n");
    assert.equal(lines[0], "# Nightly backups");
    assert.equal(lines[1], "SHELL=/bin/bash");
    assert.equal(lines[2], "MAILTO=ops@example.com");
    assert.equal(lines[3], "");

    // Both full paths included
    assert.ok(lines[4].includes("'/usr/local/bin/node' '/opt/monitify/bin/monitify.js' run --job backup-db --shell -- "));
    // Single quotes escaped safely
    assert.ok(lines[4].includes(`'\\''prod db'\\''`));
    // Inline env var preserved and slug derived from python3
    assert.ok(lines[5].includes("--job python3 --shell -- "));
    assert.ok(lines[5].includes('FOO="a b" /usr/bin/python3 /opt/job.py'));
    // Unescaped % stays outside the single-quoted command
    assert.ok(lines[6].endsWith("'cat > /tmp/hi'%hello%world"));
    // Duplicate slug gets -2 suffix
    assert.ok(lines[7].startsWith("@daily "));
    assert.ok(lines[7].includes("--job backup-db-2 "));
  });

  it("is idempotent and reports changed=false on second import", () => {
    const raw = "0 2 * * * /opt/scripts/backup.sh\n";
    const first = wrapCrontabContent(raw, {
      nodePath: "/usr/local/bin/node",
      scriptPath: "/opt/monitify/bin/monitify.js",
    });
    assert.equal(first.changed, true);

    const second = wrapCrontabContent(first.content, {
      nodePath: "/usr/local/bin/node",
      scriptPath: "/opt/monitify/bin/monitify.js",
    });
    assert.equal(second.changed, false);
    assert.equal(second.wrappedCount, 0);
    assert.equal(second.content, first.content);
  });

  it("writes backup with 0600 permissions and computes readable line diff", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "monitify-bak-"));
    try {
      const original = "0 2 * * * /opt/backup.sh\n";
      const bak = await saveCrontabBackup(tmpDir, original);
      const stat = await fs.stat(bak);
      if (process.platform !== "win32") {
        assert.equal(stat.mode & 0o777, 0o600);
      }
      const saved = await fs.readFile(bak, "utf8");
      assert.equal(saved, original);

      const diff = formatLineDiff("line1\nwrapped\n", "line1\noriginal\n");
      assert.ok(diff.includes("- wrapped"));
      assert.ok(diff.includes("+ original"));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
