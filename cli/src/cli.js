import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadConfig, normalizeUrl, saveConfig } from "./config.js";
import {
  formatLineDiff,
  listCrontabBackups,
  readSystemCrontab,
  saveCrontabBackup,
  wrapCrontabContent,
  writeSystemCrontab,
} from "./crontab.js";
import { appendHistory, readHistory } from "./history.js";
import { acquireJobLock } from "./lock.js";
import { listQueuedFiles, flushQueue } from "./queue.js";
import { redactRecord } from "./redact.js";
import { postRunRecord, reportRun } from "./reporters/http.js";
import { runCommand } from "./runner.js";
import { createStyler, formatDuration, maskToken, statusBadge, truncate } from "./ui.js";

const CLI_VERSION = "0.1.0";
const DEFAULT_SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "bin",
  "monitify.js"
);

function getCommandHelp(s) {
  return {
    run: `${s.bold("monitify run")} ${s.dim("— Wrap and record a command execution")}

${s.bold("Usage:")}
  monitify run --job <name> [options] -- <command> [args...]

${s.bold("Options:")}
  ${s.cyan("-j, --job <name>")}       Job identifier ${s.dim("(required)")}
  ${s.cyan("--shell")}                Run command via $SHELL ${s.dim("(fallback: /bin/sh)")}
  ${s.cyan("--timeout <dur>")}        Kill process group after duration ${s.dim("(e.g. 30s, 5m, 1h)")}
  ${s.cyan("--drain-ms <ms>")}        Grace wait after exit for open pipes ${s.dim("(default: 250)")}
  ${s.cyan("--max-output <bytes>")}   Max captured bytes per stream ${s.dim("(default: 65536)")}
  ${s.cyan("--url <url>")}            Panel URL override
  ${s.cyan("--token <token>")}        Panel bearer token override
  ${s.cyan("--local-file <path>")}    Local history JSONL path override
  ${s.cyan("--config <path>")}        Config file path override
  ${s.cyan("--cwd <dir>")}            Working directory for the command
  ${s.cyan("--no-overlap")}           Skip run if previous instance is still running
  ${s.cyan("--no-redact")}            Disable automatic secret redaction in output
  ${s.cyan("--no-queue")}             Do not spool failed sends to disk
  ${s.cyan("--quiet")}                Suppress monitify warnings on stderr
  ${s.cyan("--verbose")}              Print monitify status messages on stderr

${s.bold("Examples:")}
  ${s.dim("$")} monitify run --job backup-db -- ./backup.sh --full
  ${s.dim("$")} monitify run --job dump --shell --timeout 10m -- "pg_dump app | gzip > app.sql.gz"
`,
    connect: `${s.bold("monitify connect")} ${s.dim("— Save panel URL and API token")}

${s.bold("Usage:")}
  monitify connect [--url <url>] [--token <token>] [--config <path>]

${s.bold("Details:")}
  Writes configuration to ${s.cyan("~/.monitify/config.json")} with ${s.cyan("0600")} permissions.
  Does not perform a connectivity check.

${s.bold("Example:")}
  ${s.dim("$")} monitify connect --url https://monitify.example.com --token mk_live_abc123
`,
    import: `${s.bold("monitify import")} ${s.dim("— Wrap existing crontab jobs with monitify")}

${s.bold("Usage:")}
  monitify import [--dry-run] [--file <path>] [--config <path>]

${s.bold("Options:")}
  ${s.cyan("--dry-run")}              Preview changes without modifying crontab
  ${s.cyan("--file <path>")}          Read/write a file instead of system crontab
  ${s.cyan("--config <path>")}        Config file path override

${s.bold("Details:")}
  Backs up the original crontab ${s.dim("(only when changes are made)")} and wraps each
  job using full paths to Node and monitify.js. Preserves comments, env vars,
  quotes, and cron % stdin behavior.

${s.bold("Examples:")}
  ${s.dim("$")} monitify import --dry-run
  ${s.dim("$")} monitify import
`,
    restore: `${s.bold("monitify restore")} ${s.dim("— Restore a backed-up crontab")}

${s.bold("Usage:")}
  monitify restore [--backup <path>] [--list] [--dry-run] [--yes] [--file <path>]

${s.bold("Options:")}
  ${s.cyan("--list")}                 List available backups (newest first)
  ${s.cyan("--backup <path>")}        Restore a specific backup file
  ${s.cyan("--dry-run")}              Show diff without modifying crontab
  ${s.cyan("-y, --yes")}              Skip confirmation prompt
  ${s.cyan("--file <path>")}          Compare/restore into a file instead of system crontab

${s.bold("Examples:")}
  ${s.dim("$")} monitify restore --list
  ${s.dim("$")} monitify restore --dry-run
  ${s.dim("$")} monitify restore --yes
`,
    flush: `${s.bold("monitify flush")} ${s.dim("— Send queued offline runs to the panel")}

${s.bold("Usage:")}
  monitify flush [--url <url>] [--token <token>] [--config <path>]

${s.bold("Details:")}
  Failed sends are auto-flushed on the next successful ${s.cyan("monitify run")}.
  Use ${s.cyan("flush")} when you want to drain ${s.cyan("~/.monitify/queue/")} right away.
`,
    history: `${s.bold("monitify history")} ${s.dim("— View recent local recordings")}

${s.bold("Usage:")}
  monitify history [--job <name>] [--limit <n>] [--json] [--local-file <path>]

${s.bold("Options:")}
  ${s.cyan("-j, --job <name>")}       Filter by job name
  ${s.cyan("-n, --limit <n>")}        Number of runs to show ${s.dim("(default: 20)")}
  ${s.cyan("--json")}                 Print raw JSON array
  ${s.cyan("--local-file <path>")}    Local history JSONL path override

${s.bold("Examples:")}
  ${s.dim("$")} monitify history
  ${s.dim("$")} monitify history --job backup-db --limit 5
`,
  };
}

function printHelp(topic = null) {
  const s = createStyler(process.stdout);
  if (topic) {
    const commandHelp = getCommandHelp(s);
    const text = commandHelp[topic];
    if (!text) {
      throw new Error(`Unknown command "${topic}". Run \`monitify help\` to see available commands.`);
    }
    process.stdout.write(text);
    return;
  }

  process.stdout.write(
    `${s.bold("monitify")} ${s.dim(`v${CLI_VERSION} — cron job run recorder`)}\n\n${s.bold("Usage:")}
  monitify <command> [options]

${s.bold("Commands:")}
  ${s.cyan("run")}        Wrap a command, record exit code, duration, and output
  ${s.cyan("history")}    View recent runs recorded on this machine
  ${s.cyan("connect")}    Save panel URL and optional API token
  ${s.cyan("import")}     Back up and wrap existing crontab jobs
  ${s.cyan("restore")}    Diff and restore a backed-up crontab
  ${s.cyan("flush")}      Manually send queued offline runs to the panel
  ${s.cyan("status")}     Show local configuration, queue depth, and history size
  ${s.cyan("doctor")}     Check Node version, permissions, and system dependencies
  ${s.cyan("help")}       Show help for all commands or one command

${s.bold("Quick Start:")}
  ${s.dim("$")} monitify run --job backup-db -- ./backup.sh
  ${s.dim("$")} monitify history
  ${s.dim("$")} monitify import --dry-run

${s.dim("Run `monitify help <command>` for flags and examples.")}
${s.dim("Developer: https://ahmadadeel.com")}
`
  );
}

function colorizeDiff(diffText, s) {
  if (!s.enabled) return diffText;
  return diffText
    .split("\n")
    .map((line) => {
      if (line.startsWith("+ ")) return s.green(line);
      if (line.startsWith("- ")) return s.red(line);
      return s.dim(line);
    })
    .join("\n");
}

async function promptLine(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function promptConfirm(question) {
  if (!process.stdin.isTTY) {
    return false;
  }
  const answer = await promptLine(`${question} [y/N] `);
  return answer.toLowerCase() === "y" || answer.toLowerCase() === "yes";
}

function splitRunArgs(args) {
  const sepIndex = args.indexOf("--");
  if (sepIndex === -1) {
    return { optionArgs: args, command: [] };
  }
  return {
    optionArgs: args.slice(0, sepIndex),
    command: args.slice(sepIndex + 1),
  };
}

async function handleRun(args) {
  const { optionArgs, command } = splitRunArgs(args);
  const { values } = parseArgs({
    args: optionArgs,
    options: {
      job: { type: "string", short: "j" },
      shell: { type: "boolean", default: false },
      timeout: { type: "string" },
      "drain-ms": { type: "string" },
      "max-output": { type: "string" },
      url: { type: "string" },
      token: { type: "string" },
      "local-file": { type: "string" },
      config: { type: "string" },
      cwd: { type: "string" },
      "no-overlap": { type: "boolean", default: false },
      "no-redact": { type: "boolean", default: false },
      "no-queue": { type: "boolean", default: false },
      quiet: { type: "boolean", default: false },
      verbose: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (!values.job) {
    throw new Error("Missing required --job <name>. Example: monitify run --job backup-db -- ./backup.sh");
  }
  if (command.length === 0) {
    throw new Error("Missing command after `--`. Example: monitify run --job backup-db -- ./backup.sh");
  }

  const config = await loadConfig({
    config: values.config,
    url: values.url,
    token: values.token,
    localFile: values["local-file"],
    maxOutput: values["max-output"],
    timeout: values.timeout,
    drainMs: values["drain-ms"],
    noQueue: values["no-queue"],
  });

  const errStyle = createStyler(process.stderr);
  const onWarn = values.quiet
    ? () => {}
    : (msg) => process.stderr.write(`${errStyle.yellow("⚠ [monitify]")} ${msg}\n`);
  const onInfo =
    values.verbose && !values.quiet
      ? (msg) => process.stderr.write(`${errStyle.dim("[monitify]")} ${msg}\n`)
      : () => {};

  let jobLock = null;
  if (values["no-overlap"]) {
    jobLock = await acquireJobLock(config.paths.locksDir, values.job);
    if (!jobLock.acquired) {
      onWarn(`Skipped "${values.job}" because another instance is still running (pid ${jobLock.pid ?? "unknown"}).`);
      return 0;
    }
  }

  let runResult;
  try {
    runResult = await runCommand({
      job: values.job,
      command,
      shell: values.shell,
      cwd: values.cwd || process.cwd(),
      timeoutMs: config.timeoutMs,
      drainMs: config.drainMs,
      maxOutputBytes: config.maxOutputBytes,
      cliVersion: CLI_VERSION,
    });
  } finally {
    if (jobLock?.release) {
      await jobLock.release();
    }
  }

  const exitCode = runResult.exitCode;
  const record = values["no-redact"] ? runResult.record : redactRecord(runResult.record);

  try {
    await appendHistory(config.localFile, record, {
      maxLines: config.maxHistoryLines,
      maxBytes: config.maxHistoryBytes,
    });
  } catch (err) {
    onWarn(`Failed to save local history: ${err.message}`);
  }

  if (config.url) {
    await reportRun({
      url: config.url,
      token: config.token,
      record,
      queueDir: config.paths.queueDir,
      queueEnabled: config.queueEnabled,
      timeoutMs: config.httpTimeoutMs,
      maxQueueItems: config.maxQueueItems,
      onWarn,
      onInfo,
    });
  } else {
    onInfo(`Saved ${record.job} (${record.status}, ${formatDuration(record.durationMs)}) locally.`);
  }

  return exitCode;
}

async function handleConnect(args) {
  const s = createStyler(process.stdout);
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      token: { type: "string" },
      config: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });

  let url = values.url;
  let token = values.token;

  if (!url) {
    if (!process.stdin.isTTY) {
      throw new Error("Missing --url <panel-url>.");
    }
    url = await promptLine("Panel URL (e.g. https://monitify.example.com): ");
  }
  const normalizedUrl = normalizeUrl(url);
  if (!normalizedUrl) {
    throw new Error("Panel URL cannot be empty.");
  }

  if (token === undefined) {
    if (process.stdin.isTTY) {
      token = await promptLine("API Token (optional, press Enter to skip): ");
    } else {
      token = "";
    }
  }

  const { configFile } = await saveConfig(
    { url: normalizedUrl, token: token || null },
    { configFile: values.config ? path.resolve(values.config) : undefined }
  );

  // No connectivity check until the panel exists.
  process.stdout.write(
    `${s.green("✔ Connected configuration saved")}\n\n` +
      `  ${s.dim("URL")}     ${normalizedUrl}\n` +
      `  ${s.dim("Token")}   ${maskToken(token)}\n` +
      `  ${s.dim("Config")}  ${configFile} ${s.dim("(0600)")}\n\n` +
      `${s.dim("Note: connectivity check is skipped until the panel is running.")}\n`
  );
  return 0;
}

async function handleImport(args) {
  const s = createStyler(process.stdout);
  const { values } = parseArgs({
    args,
    options: {
      "dry-run": { type: "boolean", default: false },
      file: { type: "string" },
      config: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });

  const config = await loadConfig({ config: values.config });
  const original = values.file
    ? await fs.readFile(path.resolve(values.file), "utf8")
    : readSystemCrontab();

  const result = wrapCrontabContent(original, {
    nodePath: process.execPath,
    scriptPath: DEFAULT_SCRIPT_PATH,
  });

  if (!result.changed) {
    process.stdout.write(
      `${s.green("✔ Already up to date")} ${s.dim("— no unwrapped cron jobs found (no backup created).")}\n`
    );
    return 0;
  }

  if (values["dry-run"]) {
    process.stdout.write(
      `${s.bold("Dry run preview")} ${s.dim(`(${result.wrappedCount} job${result.wrappedCount === 1 ? "" : "s"} would be wrapped)`)}\n` +
        `${s.dim("─".repeat(60))}\n` +
        `${result.content.endsWith("\n") ? result.content : `${result.content}\n`}` +
        `${s.dim("─".repeat(60))}\n` +
        `${s.dim("No changes written. Run `monitify import` without --dry-run to apply.")}\n`
    );
    return 0;
  }

  const backupPath = await saveCrontabBackup(config.paths.backupsDir, original);
  if (values.file) {
    await fs.writeFile(path.resolve(values.file), result.content, "utf8");
  } else {
    writeSystemCrontab(result.content);
  }

  const target = values.file ? values.file : "system crontab";
  process.stdout.write(
    `${s.green(`✔ Wrapped ${result.wrappedCount} cron job${result.wrappedCount === 1 ? "" : "s"}`)} ${s.dim(`in ${target}`)}\n\n` +
      `  ${s.dim("Backup")}   ${backupPath} ${s.dim("(0600)")}\n` +
      `  ${s.dim("Undo")}     monitify restore\n` +
      `  ${s.dim("Inspect")}  monitify history\n`
  );
  return 0;
}

async function handleRestore(args) {
  const s = createStyler(process.stdout);
  const { values } = parseArgs({
    args,
    options: {
      backup: { type: "string" },
      list: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      yes: { type: "boolean", short: "y", default: false },
      file: { type: "string" },
      config: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });

  const config = await loadConfig({ config: values.config });
  const backups = await listCrontabBackups(config.paths.backupsDir);

  if (values.list) {
    if (backups.length === 0) {
      process.stdout.write(`${s.dim("No crontab backups found yet.")}\n`);
      return 0;
    }
    process.stdout.write(`${s.bold("Crontab backups")} ${s.dim("(newest first)")}\n\n`);
    backups.forEach((file, index) => {
      const label = index === 0 ? s.cyan(" (latest)") : "";
      process.stdout.write(`  ${s.dim(`${index + 1}.`)} ${file}${label}\n`);
    });
    return 0;
  }

  const backupPath = values.backup ? path.resolve(values.backup) : backups[0];
  if (!backupPath) {
    throw new Error("No crontab backups found to restore.");
  }

  const backupContent = await fs.readFile(backupPath, "utf8");
  const currentContent = values.file
    ? await fs.readFile(path.resolve(values.file), "utf8")
    : readSystemCrontab();

  if (currentContent === backupContent) {
    process.stdout.write(
      `${s.green("✔ Nothing to restore")} ${s.dim(`— crontab already matches ${backupPath}.`)}\n`
    );
    return 0;
  }

  const diff = colorizeDiff(formatLineDiff(currentContent, backupContent), s);
  process.stdout.write(
    `${s.bold("Changes to apply")} ${s.dim(`(current → ${path.basename(backupPath)})`)}\n` +
      `${s.dim("─".repeat(60))}\n` +
      `${diff}\n` +
      `${s.dim("─".repeat(60))}\n`
  );

  if (values["dry-run"]) {
    process.stdout.write(`${s.dim("Dry run only — no changes written.")}\n`);
    return 0;
  }

  if (!values.yes) {
    if (!process.stdin.isTTY) {
      throw new Error("Refusing to overwrite crontab without confirmation. Re-run with --yes.");
    }
    const confirmed = await promptConfirm("Overwrite current crontab with this backup?");
    if (!confirmed) {
      process.stdout.write(`${s.dim("Restore cancelled.")}\n`);
      return 0;
    }
  }

  if (values.file) {
    await fs.writeFile(path.resolve(values.file), backupContent, "utf8");
  } else {
    writeSystemCrontab(backupContent);
  }

  process.stdout.write(`${s.green("✔ Restored crontab")} ${s.dim(`from ${backupPath}`)}\n`);
  return 0;
}

async function handleFlush(args) {
  const s = createStyler(process.stdout);
  const { values } = parseArgs({
    args,
    options: {
      url: { type: "string" },
      token: { type: "string" },
      config: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });

  const config = await loadConfig({
    config: values.config,
    url: values.url,
    token: values.token,
  });

  if (!config.url) {
    throw new Error("No panel URL configured. Run `monitify connect --url <url>` first.");
  }

  const errStyle = createStyler(process.stderr);
  const result = await flushQueue(
    config.paths.queueDir,
    (record) =>
      postRunRecord({
        url: config.url,
        token: config.token,
        record,
        timeoutMs: config.httpTimeoutMs,
        retries: 1,
      }),
    {
      maxBatch: config.maxQueueItems,
      onWarn: (msg) => process.stderr.write(`${errStyle.yellow("⚠ [monitify]")} ${msg}\n`),
    }
  );

  if (result.total === 0) {
    process.stdout.write(`${s.green("✔ Queue is empty")} ${s.dim("— nothing to flush.")}\n`);
    return 0;
  }

  const icon = result.failed > 0 ? s.yellow("⚠") : s.green("✔");
  process.stdout.write(
    `${icon} ${s.bold("Queue flush complete")}\n\n` +
      `  ${s.dim("Sent")}     ${result.sent}\n` +
      `  ${s.dim("Failed")}   ${result.failed}\n` +
      `  ${s.dim("Dropped")}  ${result.dropped}\n` +
      `  ${s.dim("Total")}    ${result.total}\n`
  );
  return result.failed > 0 ? 1 : 0;
}

async function handleHistory(args) {
  const s = createStyler(process.stdout);
  const { values } = parseArgs({
    args,
    options: {
      job: { type: "string", short: "j" },
      limit: { type: "string", short: "n", default: "20" },
      "local-file": { type: "string" },
      config: { type: "string" },
      json: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  const config = await loadConfig({
    config: values.config,
    localFile: values["local-file"],
  });

  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(`Invalid --limit: ${values.limit}`);
  }

  const records = await readHistory(config.localFile, {
    job: values.job || null,
    limit,
  });

  if (values.json) {
    process.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
    return 0;
  }

  if (records.length === 0) {
    const scope = values.job ? ` for job "${values.job}"` : "";
    process.stdout.write(
      `${s.dim(`No recorded runs yet${scope}.`)}\n` +
        `${s.dim("Try: monitify run --job demo -- echo \"hello\"")}\n`
    );
    return 0;
  }

  const jobWidth = Math.min(28, Math.max(12, ...records.map((r) => String(r.job || "").length)));
  const header =
    `${"TIME".padEnd(19)}  ${"STATUS".padEnd(7)}  ${"JOB".padEnd(jobWidth)}  ${"DURATION".padStart(8)}  DETAIL`;
  process.stdout.write(`${s.bold(header)}\n`);
  process.stdout.write(`${s.dim("─".repeat(Math.max(header.length, 72)))}\n`);

  for (const r of records) {
    const ts = (r.startedAt || "").slice(0, 19).replace("T", " ").padEnd(19);
    const badge = statusBadge(r.status, s);
    const jobName = truncate(r.job || "-", jobWidth).padEnd(jobWidth);
    const dur = formatDuration(r.durationMs).padStart(8);

    let detail = "";
    if (r.status === "ok") {
      const firstOut = (r.stdout || "").trim().split("\n")[0] || "";
      detail = firstOut ? s.dim(truncate(firstOut, 40)) : "";
    } else {
      const firstErr = (r.stderr || r.error || "").trim().split("\n")[0] || "";
      detail = firstErr
        ? s.red(truncate(firstErr, 48))
        : s.red(`exit ${r.exitCode}`);
    }

    process.stdout.write(`${s.dim(ts)}  ${badge}  ${jobName}  ${dur}  ${detail}\n`);
  }

  const failedCount = records.filter((r) => r.status !== "ok").length;
  process.stdout.write(
    `\n${s.dim(`Showing ${records.length} run${records.length === 1 ? "" : "s"}`)}` +
      (failedCount > 0 ? s.red(` (${failedCount} failed)`) : s.green(" (all ok)")) +
      "\n"
  );
  return 0;
}

async function handleStatus(args) {
  const s = createStyler(process.stdout);
  const { values } = parseArgs({
    args,
    options: { config: { type: "string" } },
    strict: true,
    allowPositionals: false,
  });

  const config = await loadConfig({ config: values.config });
  const queued = await listQueuedFiles(config.paths.queueDir);
  const backups = await listCrontabBackups(config.paths.backupsDir);
  let historySize = 0;
  let historyCount = 0;
  try {
    const stat = await fs.stat(config.localFile);
    historySize = stat.size;
    const raw = await fs.readFile(config.localFile, "utf8");
    historyCount = raw.split("\n").filter((l) => l.length > 0).length;
  } catch {
    // No history yet
  }

  process.stdout.write(
    `${s.bold("monitify status")}\n\n` +
      `  ${s.dim("State dir")}  ${config.stateDir}\n` +
      `  ${s.dim("Panel URL")}  ${config.url || "(not connected)"}\n` +
      `  ${s.dim("API Token")}  ${maskToken(config.token)}\n` +
      `  ${s.dim("History")}    ${historyCount} run(s), ${historySize} bytes\n` +
      `  ${s.dim("Queue")}      ${queued.length} pending\n` +
      `  ${s.dim("Backups")}    ${backups.length} crontab backup(s)\n`
  );
  return 0;
}

async function handleDoctor(args) {
  const s = createStyler(process.stdout);
  const { values } = parseArgs({
    args,
    options: { config: { type: "string" } },
    strict: true,
    allowPositionals: false,
  });

  const config = await loadConfig({ config: values.config });
  const checks = [];

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  checks.push({
    ok: nodeMajor >= 24,
    label: `Node.js version (${process.version})`,
    hint: nodeMajor >= 24 ? "" : "Upgrade to Node 24+",
  });

  try {
    const stat = await fs.stat(config.stateDir);
    const mode = stat.mode & 0o777;
    const ok = process.platform === "win32" || mode === 0o700;
    checks.push({
      ok,
      label: `State directory permissions (${config.stateDir})`,
      hint: ok ? "" : `Expected 0700, got 0${mode.toString(8)}`,
    });
  } catch {
    checks.push({ ok: true, label: `State directory not created yet (${config.stateDir})`, hint: "" });
  }

  try {
    const stat = await fs.stat(config.configFile);
    const mode = stat.mode & 0o777;
    const ok = process.platform === "win32" || mode === 0o600;
    checks.push({
      ok,
      label: `Config permissions (${config.configFile})`,
      hint: ok ? "" : `Expected 0600, got 0${mode.toString(8)}`,
    });
  } catch {
    checks.push({ ok: true, label: "Config file not created yet (optional)", hint: "" });
  }

  if (process.platform !== "win32") {
    const cronCheck = spawnSync("which", ["crontab"], { encoding: "utf8" });
    checks.push({
      ok: cronCheck.status === 0,
      label: "crontab binary available",
      hint: cronCheck.status === 0 ? "" : "Install cron package",
    });
  }

  let hasFailure = false;
  process.stdout.write(`${s.bold("monitify doctor")}\n\n`);
  for (const c of checks) {
    if (!c.ok) hasFailure = true;
    const icon = c.ok ? s.green("✔") : s.red("✖");
    const extra = c.hint ? ` ${s.dim(`— ${c.hint}`)}` : "";
    process.stdout.write(`  ${icon} ${c.label}${extra}\n`);
  }
  return hasFailure ? 1 : 0;
}

export async function main(argv) {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    printHelp();
    return 0;
  }
  if (argv[0] === "-v" || argv[0] === "--version") {
    process.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }

  const [command, ...rest] = argv;
  try {
    switch (command) {
      case "run":
        return await handleRun(rest);
      case "connect":
        return await handleConnect(rest);
      case "import":
        return await handleImport(rest);
      case "restore":
        return await handleRestore(rest);
      case "flush":
        return await handleFlush(rest);
      case "history":
        return await handleHistory(rest);
      case "status":
        return await handleStatus(rest);
      case "doctor":
        return await handleDoctor(rest);
      case "help":
        printHelp(rest[0] || null);
        return 0;
      default:
        throw new Error(`Unknown command "${command}". Run \`monitify help\` for usage.`);
    }
  } catch (err) {
    const errStyle = createStyler(process.stderr);
    process.stderr.write(`${errStyle.red("✖ [monitify]")} ${err.message}\n`);
    return 1;
  }
}
