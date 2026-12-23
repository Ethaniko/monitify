<p align="center">
  <img src="assets/logo-banner.svg" alt="monitify — cron job run recorder" width="520" />
</p>

# Monitify

Run recorder and reporter for cron jobs.

Cron jobs run silently on your server at 2 AM. When they fail, you usually don't notice until something breaks. Monitify wraps each command, captures what happened, and stores:

- **Exit status** (exit code, signal, timeout)
- **Duration** (monotonic clock)
- **Output** (live passthrough plus bounded `stdout` and `stderr` capture)

```text
02:00  cron starts backup-db
          ↓
       monitify runs it and logs exit status, duration, and output
          ↓
       saved locally (and sent to the panel when connected)
          ↓
09:00  monitify history:  ✖ FAIL  backup-db   14.4s  No space left on device
```

---

## Status

- **CLI (`cli/`)**: Built — zero runtime dependencies, Node 24+ (secret redaction, `--no-overlap`, `status`, `doctor`)
- **Web Panel + Postgres (`panel/` + `docker-compose.yml`)**: Built — login/setup, overview, jobs, history log viewer, API keys, audit log, light/dark mode, custom domain setting, retention, failure webhooks

---

## Requirements

- **Node.js `>= 24.0.0`**
- Linux/macOS recommended for full POSIX support (process groups, `0600`/`0700` permissions, crontab)

---

## Docker Compose (Panel + Postgres)

```bash
cp .env.example .env
# Edit POSTGRES_PASSWORD in .env
docker compose up -d --build
```

Open `http://localhost:3000`:
1. Complete the first-run admin setup screen (or set `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`).
2. Go to **API Keys** and create a key.
3. Run the printed `monitify connect --url ... --token ...` command on your VPS.
4. Go to **Settings** to toggle **Light / Dark mode**, set a **custom domain**, configure history retention, and add an alert webhook URL.

---

## Quick Start (CLI)

From `cli/`:

```bash
# 1. Run a job that passes
node bin/monitify.js run --job backup-ok -- node -e "console.log('backup complete')"

# 2. Run a job that fails
node bin/monitify.js run --job backup-db -- node -e "console.error('No space left on device'); process.exit(1)"

# 3. Inspect recorded runs
node bin/monitify.js history

# 4. Preview wrapping your existing crontab
node bin/monitify.js import --dry-run
```

Optionally install globally/link during local development:

```bash
cd cli
npm link
monitify help
```

---

## Commands

| Command | Description |
| --- | --- |
| `monitify run --job <name> [opts] -- <cmd>` | Run a command, stream output live, record result, preserve exit code |
| `monitify history [opts]` | View recent local runs in a table (or `--json`) |
| `monitify connect [--url <url>] [--token <tok>]` | Save panel URL and optional bearer token (`0600`) |
| `monitify import [--dry-run] [--file <path>]` | Back up and wrap existing crontab jobs safely |
| `monitify restore [--list] [--dry-run] [--yes]` | Show diff and restore a backed-up crontab |
| `monitify flush` | Manually send queued offline runs to the panel |
| `monitify status` | Show local state, panel URL, history size, and queue depth |
| `monitify doctor` | Check Node version, directory/config permissions, and `crontab` |
| `monitify help [command]` | Show general or per-command help |

### `monitify run`

```bash
monitify run --job backup-db -- ./backup.sh --full
monitify run --job dump --shell --timeout 10m -- "pg_dump app | gzip > app.sql.gz"
```

Key options:
- `-j, --job <name>` *(required)* — Stable identifier for the job
- `--shell` — Run via `$SHELL` (fallback `/bin/sh`) for pipes, redirects, and inline env vars
- `--timeout <dur>` — Kill the **entire process group** after duration (`ms`, `s`, `m`, `h`, `d`); exits `124`
- `--drain-ms <ms>` — Grace wait after exit before closing lingering pipes (default `250`) so backgrounded children can't hang the wrapper
- `--max-output <bytes>` — Capture limit per stream (default `65536`, keeping **25% head + 75% tail**)
- `--no-overlap` — Skip the run if a previous instance of the same job is still running
- `--no-redact` — Disable automatic secret redaction (`Bearer`, `PASSWORD=...`, `API_KEY=...`, PEM keys)
- `--no-queue` — Skip spooling failed remote sends to `~/.monitify/queue/`
- `--quiet` / `--verbose` — Control `[monitify]` stderr messages

Exit codes match the wrapped command (or `124` on timeout, `127` on spawn error, `128 + signal` on signal termination).

### `monitify import` & `monitify restore`

- `import` writes **both full paths** (`node` and `monitify.js`) into each wrapped cron entry.
- Preserves comments, blank lines, standalone env vars (`SHELL=/bin/bash`, `MAILTO=...`), quotes, inline env vars, and cron `%` stdin syntax (`\%` stays quoted; unescaped `%...` stays outside quotes).
- **Idempotent**: already-wrapped lines are skipped, and a backup is only written when at least one line changes.
- `restore` prints a line-by-line diff and asks for confirmation before overwriting (use `--yes` in non-interactive shells).

### `monitify connect`

Saves panel URL and optional token to `~/.monitify/config.json` (`0600`). No connectivity check is run until the panel exists.

### `monitify flush`

Queued offline runs in `~/.monitify/queue/` are **auto-flushed** after any successful `monitify run` send. Use `monitify flush` to drain them manually.

---

## Local Files & Permissions

All state lives under `~/.monitify/` (override with `MONITIFY_HOME`), with strict POSIX permissions:

| Path | Mode | Purpose |
| --- | --- | --- |
| `~/.monitify/` | `0700` | State directory |
| `~/.monitify/config.json` | `0600` | Saved panel URL & token |
| `~/.monitify/runs.jsonl` | `0600` | Local run history (file-locked, capped at 1000 lines / 5 MB) |
| `~/.monitify/queue/` | `0700` | Unsent run payloads (`0600` files, capped at 500 items) |
| `~/.monitify/backups/` | `0700` | Timestamped crontab backups (`0600` files) |

---

## Future Panel Contract

When connected (`monitify connect` or `MONITIFY_URL`), the CLI sends:

```http
POST <url>/api/v1/runs
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "schemaVersion": 1,
  "runId": "550e8400-e29b-41d4-a716-446655440000",
  "job": "backup-db",
  "command": ["./backup.sh", "--full"],
  "shell": false,
  "status": "failed",
  "exitCode": 1,
  "signal": null,
  "error": null,
  "startedAt": "2026-12-23T02:00:00.123Z",
  "finishedAt": "2026-12-23T02:00:14.567Z",
  "durationMs": 14444,
  "stdout": "Starting pg_dump...\n",
  "stdoutTruncated": false,
  "stderr": "pg_dump: error: No space left on device\n",
  "stderrTruncated": false,
  "host": {
    "hostname": "prod-vps-1",
    "platform": "linux",
    "pid": 48219
  },
  "cwd": "/opt/backups",
  "cliVersion": "0.1.0"
}
```

The panel should **deduplicate by `runId`** (`UNIQUE` constraint / `ON CONFLICT (run_id) DO NOTHING`) so automatic queue flushes and retries are idempotent.

---

## Running Tests

On Ubuntu/Linux (Node 24+):

```bash
cd cli
node -v
npm test
```

Runs all 22 tests (including POSIX process-group kill, lingering-FD handling, `$SHELL=/bin/bash`, and `0600`/`0700` permission checks).

---

## Developer

Ahmad Adeel — https://ahmadadeel.com

## License

MIT
