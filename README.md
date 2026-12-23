<p align="center">
  <img src="assets/logo-banner.svg" alt="monitify — cron job run recorder" width="520" />
</p>

# Monitify

Run recorder and self-hosted panel for cron jobs. Wrap any scheduled command on Linux to capture exit status, duration, and output without modifying your scripts.

- **CLI (`cli/`)** — Zero-dependency Node.js 24+ agent (`run`, `history`, `connect`, `import`, `restore`, `flush`, `status`, `doctor`)
- **Panel (`panel/`)** — Express + PostgreSQL dashboard with login, 14-day activity chart, jobs management, full `stdout`/`stderr` viewer, API keys, audit log, light/dark mode, and custom domain settings

## Screenshots

**Overview**
![Monitify Overview Dashboard](assets/screenshots/overview.png)

**Jobs**
![Monitify Jobs Page](assets/screenshots/jobs.png)

## Installation Guide

Read the full step-by-step installation guide, CLI reference, and API docs here:

- **Installation Guide:** https://ahmadadeel.com/docs/monitify/install/
- **Documentation:** https://ahmadadeel.com/docs/monitify/
- **CLI Commands:** https://ahmadadeel.com/docs/monitify/commands/
- **API & Storage:** https://ahmadadeel.com/docs/monitify/api/

## Quick Start

```bash
# Deploy panel + Postgres
cp .env.example .env
docker compose up -d --build

# Install CLI
curl -fsSL https://raw.githubusercontent.com/Ethaniko/monitify/main/install.sh | sudo sh

# Connect & test
monitify connect --url http://localhost:3000 --token mk_your_key
monitify run --verbose --job backup-db -- echo "backup complete"
```

## Developer

Ahmad Adeel — https://ahmadadeel.com

## License

MIT
