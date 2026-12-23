const appEl = document.getElementById("app");

const state = {
  user: null,
  needsSetup: false,
  page: "overview",
  theme: localStorage.getItem("monitify_theme") || "dark",
  settings: null,
  overview: null,
  jobs: [],
  runs: [],
  apiKeys: [],
  auditLogs: [],
  newToken: null,
  filters: { q: "", status: "", job: "", hostname: "" },
  selectedRun: null,
  notice: null,
  authForm: { email: "", password: "", showPassword: false, busy: false, error: "" },
  lastUpdated: null,
  showCreateJob: false,
  createdJob: null,
  domainStatus: null,
};

function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  state.theme = next;
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("monitify_theme", next);
}

applyTheme(state.theme);

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return "-";
  if (n < 1000) return `${Math.round(n)}ms`;
  const sec = n / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 2 : 1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function fmtDate(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString();
}

function statusDot(status) {
  const label =
    status === "ok"
      ? "OK"
      : status === "timeout"
        ? "Timeout"
        : status === "error"
          ? "Error"
          : status === "pending"
            ? "Pending"
            : "Failed";
  const cls = status === "pending" ? "muted" : status;
  return `<span class="status ${esc(cls)}"><span class="status-dot"></span>${label}</span>`;
}

function brandMark() {
  return `<span class="brand-mark" aria-hidden="true">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 18V6l8 8 8-8v12"/>
    </svg>
  </span>`;
}

const ICONS = {
  overview: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>`,
  jobs: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  history: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>`,
  keys: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 19 4m-3 3 3 3"/></svg>`,
  audit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  docs: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
};

async function api(url, options = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {}),
    },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function setNotice(type, text) {
  state.notice = { type, text };
  render();
  setTimeout(() => {
    if (state.notice?.text === text) {
      state.notice = null;
      render();
    }
  }, 4500);
}

async function loadPageData(page = state.page) {
  if (!state.user) return;
  try {
    if (page === "overview") {
      state.overview = await api("/api/v1/overview");
    } else if (page === "jobs") {
      const data = await api("/api/v1/jobs");
      state.jobs = data.jobs;
    } else if (page === "history") {
      const qs = new URLSearchParams({ limit: "100" });
      if (state.filters.q) qs.set("q", state.filters.q);
      if (state.filters.status) qs.set("status", state.filters.status);
      if (state.filters.job) qs.set("job", state.filters.job);
      if (state.filters.hostname) qs.set("hostname", state.filters.hostname);
      const data = await api(`/api/v1/runs?${qs.toString()}`);
      state.runs = data.runs;
    } else if (page === "keys") {
      const data = await api("/api/v1/api-keys");
      state.apiKeys = data.keys;
    } else if (page === "audit") {
      const data = await api("/api/v1/settings/audit");
      state.auditLogs = data.logs;
    } else if (page === "settings") {
      const data = await api("/api/v1/settings");
      state.settings = data.settings;
      if (data.settings?.theme) applyTheme(data.settings.theme);
    }
  } catch (err) {
    if (err.status === 401) {
      state.user = null;
    } else {
      setNotice("error", err.message);
    }
  }
  state.lastUpdated = new Date();
  render();
}

async function bootstrap() {
  try {
    const authStatus = await api("/api/v1/auth/status");
    state.needsSetup = authStatus.needsSetup;
    if (!state.needsSetup) {
      try {
        const me = await api("/api/v1/auth/me");
        state.user = me.user;
        const settingsData = await api("/api/v1/settings");
        state.settings = settingsData.settings;
        if (settingsData.settings?.theme) applyTheme(settingsData.settings.theme);
        await loadPageData("overview");
        return;
      } catch {
        state.user = null;
      }
    }
  } catch (err) {
    setNotice("error", err.message);
  }
  render();
}

function renderAuth() {
  const isSetup = state.needsSetup;
  const f = state.authForm;
  return `
    <div class="auth-shell">
      <div class="auth-card">
        <div class="auth-brand">
          ${brandMark()}
          <span>monitify</span>
        </div>
        <h1>${isSetup ? "Create admin account" : "Sign in"}</h1>
        <p>${isSetup ? "First-run setup for your monitify workspace" : "Monitor cron job runs, logs, and settings"}</p>
        <div id="auth-error-slot">
          ${f.error ? `<div class="notice error">${esc(f.error)}</div>` : ""}
        </div>
        <form id="auth-form">
          <div class="field">
            <label for="email">Email</label>
            <input id="email" name="email" type="email" required value="${esc(f.email)}" placeholder="admin@example.com" autocomplete="email" />
          </div>
          <div class="field">
            <label for="password">Password</label>
            <div class="password-wrap">
              <input id="password" name="password" type="${f.showPassword ? "text" : "password"}" required minlength="${isSetup ? 8 : 1}" value="${esc(f.password)}" placeholder="Password" autocomplete="${isSetup ? "new-password" : "current-password"}" />
              <button type="button" class="password-toggle" id="toggle-password-btn">${f.showPassword ? "Hide" : "Show"}</button>
            </div>
          </div>
          <button type="submit" class="btn primary full" id="auth-submit-btn" ${f.busy ? "disabled" : ""}>
            ${f.busy ? (isSetup ? "Creating account…" : "Signing in…") : (isSetup ? "Create account" : "Sign in")}
          </button>
        </form>
        <div class="dev-credit" style="text-align:center;margin-top:20px;">
          Developer: <a href="https://ahmadadeel.com" target="_blank" rel="noreferrer">ahmadadeel.com</a>
        </div>
      </div>
    </div>
  `;
}

function fmtRelative(iso) {
  if (!iso) return "-";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "-";
  const diffSec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diffSec < 15) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const m = Math.floor(diffSec / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function renderActivityChart(daily) {
  if (!Array.isArray(daily) || daily.length === 0) {
    return `<div class="empty-state">No activity yet.</div>`;
  }
  const maxTotal = Math.max(1, ...daily.map((d) => Number(d.ok_runs || 0) + Number(d.failed_runs || 0)));

  const bars = daily
    .map((d) => {
      const ok = Number(d.ok_runs || 0);
      const fail = Number(d.failed_runs || 0);
      const okPct = (ok / maxTotal) * 100;
      const failPct = (fail / maxTotal) * 100;
      const tip = `${d.label}: ${ok} passed, ${fail} failed`;
      return `
        <div class="bar-col" title="${esc(tip)}">
          <div class="bar-track">
            ${fail > 0 ? `<div class="bar-seg fail" style="height:${failPct}%"></div>` : ""}
            ${ok > 0 ? `<div class="bar-seg ok" style="height:${okPct}%"></div>` : ""}
          </div>
        </div>
      `;
    })
    .join("");

  const labels = daily
    .map((d, idx) => {
      const show = idx === 0 || idx === 4 || idx === 9 || idx === daily.length - 1;
      return `<span>${show ? esc(d.label) : ""}</span>`;
    })
    .join("");

  return `<div class="bar-chart">${bars}</div><div class="bar-labels">${labels}</div>`;
}

function renderOverview() {
  const o = state.overview || { summary: {}, hosts: [], recentFailures: [], recentRuns: [], daily: [] };
  const s = o.summary || {};
  const hosts = o.hosts || [];
  const recentRuns = o.recentRuns || [];
  const daily = o.daily || [];

  return `
    <div class="page-header">
      <div>
        <h1>Overview</h1>
        <p>Last 30 days across all connected servers</p>
      </div>
      <div class="row">
        ${state.lastUpdated ? `<span class="topbar-meta">Updated ${esc(state.lastUpdated.toLocaleTimeString())}</span>` : ""}
        <button class="btn" id="refresh-btn">Refresh</button>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Total runs</span>
          <span class="stat-icon">${ICONS.history}</span>
        </div>
        <div class="stat-value">${esc(s.total_runs ?? 0)}</div>
        <div class="stat-meta">${esc(s.total_jobs ?? 0)} active job${s.total_jobs === 1 ? "" : "s"}</div>
      </div>
      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Success rate</span>
          <span class="stat-icon">${ICONS.overview}</span>
        </div>
        <div class="stat-value ${Number(s.failed_runs) > 0 ? "" : "ok"}">${esc(s.success_rate ?? 100)}%</div>
        <div class="stat-meta">${esc(s.ok_runs ?? 0)} passed</div>
      </div>
      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Failures</span>
          <span class="stat-icon">${ICONS.audit}</span>
        </div>
        <div class="stat-value ${Number(s.failed_runs) > 0 ? "fail" : ""}">${esc(s.failed_runs ?? 0)}</div>
        <div class="stat-meta">last 30 days</div>
      </div>
      <div class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Avg duration</span>
          <span class="stat-icon">${ICONS.jobs}</span>
        </div>
        <div class="stat-value">${fmtDuration(s.avg_duration_ms ?? 0)}</div>
        <div class="stat-meta">${esc(s.total_hosts ?? 0)} host${s.total_hosts === 1 ? "" : "s"}</div>
      </div>
    </div>

    <div class="chart-card">
      <div class="card-header">
        <h2>Run activity (14 days)</h2>
        <div class="chart-legend">
          <span class="legend-item"><span class="legend-swatch ok"></span>Passed</span>
          <span class="legend-item"><span class="legend-swatch fail"></span>Failed</span>
        </div>
      </div>
      ${renderActivityChart(daily)}
    </div>

    <div class="overview-split">
      <div class="card">
        <div class="card-header">
          <h2>Recent runs</h2>
          <button class="btn sm" data-nav="history">View all</button>
        </div>
        <div class="table-wrap">
          ${recentRuns.length ? `
            <table>
              <thead>
                <tr><th>Time</th><th>Status</th><th>Job</th><th>Host</th><th>Duration</th><th>Output</th></tr>
              </thead>
              <tbody>
                ${recentRuns.map((r) => {
                  const detail = (r.detail || "").trim().split("\n")[0] || (r.status === "ok" ? "" : `exit ${r.exit_code}`);
                  return `
                    <tr class="clickable" data-run-id="${esc(r.run_id)}">
                      <td class="mono tabular" title="${esc(fmtDate(r.started_at))}">${esc(fmtRelative(r.started_at))}</td>
                      <td>${statusDot(r.status)}</td>
                      <td><strong>${esc(r.job)}</strong></td>
                      <td class="mono">${esc(r.hostname)}</td>
                      <td class="mono tabular">${fmtDuration(r.duration_ms)}</td>
                      <td class="mono" style="color:${r.status === "ok" ? "var(--text-secondary)" : "var(--fail)"};max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(detail)}</td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          ` : `<div class="empty-state">No runs recorded yet. Connect a server to start monitoring.</div>`}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Connected hosts</h2>
          <button class="btn sm" data-nav="keys">API keys</button>
        </div>
        ${hosts.length ? `
          <div class="host-list">
            ${hosts.map((h) => {
              const name = typeof h === "string" ? h : h.hostname;
              const meta = typeof h === "string" ? "" : `${h.total_runs} run${h.total_runs === 1 ? "" : "s"} · ${h.failed_runs} failed · ${fmtRelative(h.last_seen)}`;
              return `
                <div class="host-row">
                  <div class="host-info">
                    <span class="mono"><strong>${esc(name)}</strong></span>
                    ${meta ? `<span class="host-sub">${esc(meta)}</span>` : ""}
                  </div>
                  <span class="status ok"><span class="status-dot"></span>Reporting</span>
                </div>
              `;
            }).join("")}
          </div>
        ` : `<div class="empty-state">No hosts reporting yet.</div>`}
      </div>
    </div>
  `;
}

function renderJobs() {
  const created = state.createdJob;
  const snippetCmd = created
    ? `monitify run --job ${created.name} -- ${created.command || "./your-script.sh"}`
    : "";
  const snippetCron = created && created.schedule ? `${created.schedule} ${snippetCmd}` : "";

  return `
    <div class="page-header">
      <div>
        <h1>Jobs</h1>
        <p>Create jobs here or let them appear automatically on first run</p>
      </div>
      <div class="row">
        <button class="btn" id="refresh-btn">Refresh</button>
        <button class="btn primary" id="open-create-job-btn">New job</button>
      </div>
    </div>

    ${created ? `
      <div class="card">
        <div class="card-header">
          <h2>Job "${esc(created.name)}" created</h2>
          <button class="btn sm" id="dismiss-created-job-btn">Dismiss</button>
        </div>
        <div class="card-body">
          <p style="margin:0 0 10px;color:var(--text-secondary);font-size:13px;">Run this on your server${created.schedule ? " or add it to crontab" : ""}:</p>
          <div class="code-wrap">
            <pre class="code-block" id="created-job-cmd">${esc(snippetCron || snippetCmd)}</pre>
            <button type="button" class="btn sm copy-btn" data-copy-target="created-job-cmd">Copy</button>
          </div>
        </div>
      </div>
    ` : ""}

    <div class="card">
      <div class="table-wrap">
        ${state.jobs.length ? `
          <table>
            <thead>
              <tr><th>Job</th><th>Last status</th><th>Schedule</th><th>Host</th><th>Last run</th><th>Runs</th><th>Failed</th><th>Avg duration</th><th></th></tr>
            </thead>
            <tbody>
              ${state.jobs.map((j) => `
                <tr>
                  <td>
                    <strong>${esc(j.job)}</strong>
                    ${j.description ? `<div style="font-size:12px;color:var(--text-muted);">${esc(j.description)}</div>` : ""}
                  </td>
                  <td>${statusDot(j.last_status)}</td>
                  <td class="mono">${esc(j.schedule || "-")}</td>
                  <td class="mono">${esc(j.hostname || "-")}</td>
                  <td class="mono tabular">${j.last_started_at ? esc(fmtDate(j.last_started_at)) : "-"}</td>
                  <td class="tabular">${esc(j.total_runs)}</td>
                  <td class="tabular" style="color:${j.failed_runs > 0 ? "var(--fail)" : "inherit"}">${esc(j.failed_runs)}</td>
                  <td class="mono tabular">${j.total_runs > 0 ? fmtDuration(j.avg_duration_ms) : "-"}</td>
                  <td style="text-align:right;white-space:nowrap;">
                    <button class="btn sm" data-filter-job="${esc(j.job)}">History</button>
                    <button class="btn sm danger" data-delete-job="${esc(j.job)}">Delete</button>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        ` : `<div class="empty-state">No jobs yet. Click <strong>New job</strong> to create one.</div>`}
      </div>
    </div>
  `;
}

function renderCreateJobModal() {
  if (!state.showCreateJob) return "";
  return `
    <div class="modal-backdrop" id="create-job-backdrop">
      <div class="modal" role="dialog" aria-modal="true" style="max-width:500px;">
        <div class="modal-header">
          <h3>Create job</h3>
          <button class="btn sm" id="close-create-job-btn">Close</button>
        </div>
        <form id="create-job-form" class="modal-body">
          <div class="field">
            <label for="job-name">Job name</label>
            <input id="job-name" name="name" type="text" required pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}" placeholder="backup-db" />
            <div class="field-hint">Letters, numbers, hyphens, and underscores only.</div>
          </div>
          <div class="field">
            <label for="job-command">Command (optional)</label>
            <input id="job-command" name="command" type="text" placeholder="/opt/scripts/backup.sh" />
          </div>
          <div class="field">
            <label for="job-schedule">Cron schedule (optional)</label>
            <input id="job-schedule" name="schedule" type="text" placeholder="0 2 * * *" />
          </div>
          <div class="field">
            <label for="job-description">Description (optional)</label>
            <input id="job-description" name="description" type="text" placeholder="Nightly Postgres dump" />
          </div>
          <div class="row" style="justify-content:flex-end;">
            <button type="button" class="btn" id="cancel-create-job-btn">Cancel</button>
            <button type="submit" class="btn primary">Create job</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderHistory() {
  return `
    <div class="page-header">
      <div>
        <h1>History</h1>
        <p>Click any run to inspect full stdout, stderr, and metadata</p>
      </div>
      <button class="btn" id="refresh-btn">Refresh</button>
    </div>

    <form id="filters-form" class="filters-bar">
      <input type="text" name="q" value="${esc(state.filters.q)}" placeholder="Search" />
      <select name="status">
        <option value="" ${state.filters.status === "" ? "selected" : ""}>All statuses</option>
        <option value="ok" ${state.filters.status === "ok" ? "selected" : ""}>OK</option>
        <option value="failed" ${state.filters.status === "failed" ? "selected" : ""}>Failed</option>
        <option value="timeout" ${state.filters.status === "timeout" ? "selected" : ""}>Timeout</option>
        <option value="error" ${state.filters.status === "error" ? "selected" : ""}>Error</option>
      </select>
      <input type="text" name="job" value="${esc(state.filters.job)}" placeholder="Filter by job…" />
      <button type="submit" class="btn primary">Apply</button>
      <button type="button" class="btn" id="clear-filters-btn">Clear</button>
    </form>

    <div class="card">
      <div class="table-wrap">
        ${state.runs.length ? `
          <table>
            <thead>
              <tr><th>Time</th><th>Status</th><th>Job</th><th>Host</th><th>Duration</th><th>Exit</th><th>Preview</th></tr>
            </thead>
            <tbody>
              ${state.runs.map((r) => {
                const preview = r.status === "ok"
                  ? (r.stdout_preview || "").trim().split("\n")[0]
                  : (r.stderr_preview || r.error || "").trim().split("\n")[0];
                return `
                  <tr class="clickable" data-run-id="${esc(r.run_id)}">
                    <td class="mono">${esc(fmtDate(r.started_at))}</td>
                    <td>${statusDot(r.status)}</td>
                    <td><strong>${esc(r.job)}</strong></td>
                    <td class="mono">${esc(r.hostname)}</td>
                    <td class="mono tabular">${fmtDuration(r.duration_ms)}</td>
                    <td class="mono tabular">${esc(r.exit_code ?? "-")}</td>
                    <td class="mono" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${r.status === "ok" ? "var(--text-secondary)" : "var(--fail)"}">${esc(preview || "")}</td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        ` : `<div class="empty-state">No matching runs found.</div>`}
      </div>
    </div>
  `;
}

function renderKeys() {
  const baseUrl = state.settings?.custom_domain
    ? `https://${state.settings.custom_domain}`
    : window.location.origin;

  return `
    <div class="page-header">
      <div>
        <h1>API Keys</h1>
        <p>Authenticate your VPS CLI agents against <code>/api/v1/runs</code></p>
      </div>
    </div>

    ${state.newToken ? `
      <div class="card">
        <div class="card-header">
          <h2>New API key created (shown once)</h2>
          <button class="btn sm" id="dismiss-token-btn">Dismiss</button>
        </div>
        <div class="card-body">
          <p style="margin:0 0 10px;color:var(--text-secondary);font-size:13px;">Run this on your server to connect:</p>
          <div class="code-wrap">
            <pre class="code-block" id="connect-cmd">monitify connect --url ${esc(baseUrl)} --token ${esc(state.newToken)}</pre>
            <button type="button" class="btn sm copy-btn" data-copy-target="connect-cmd">Copy</button>
          </div>
        </div>
      </div>
    ` : ""}

    <div class="card">
      <div class="card-header"><h2>Create key</h2></div>
      <div class="card-body">
        <form id="create-key-form" class="row">
          <input type="text" name="name" required placeholder="Key name (e.g. prod-vps-01)" style="max-width:320px;" />
          <button type="submit" class="btn primary">Create key</button>
        </form>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        ${state.apiKeys.length ? `
          <table>
            <thead>
              <tr><th>Name</th><th>Prefix</th><th>Last used</th><th>Created</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              ${state.apiKeys.map((k) => `
                <tr>
                  <td><strong>${esc(k.name)}</strong></td>
                  <td class="mono">${esc(k.key_prefix)}…</td>
                  <td class="mono">${esc(fmtDate(k.last_used_at))}</td>
                  <td class="mono">${esc(fmtDate(k.created_at))}</td>
                  <td>${k.revoked_at ? `<span class="status muted"><span class="status-dot"></span>Revoked</span>` : `<span class="status ok"><span class="status-dot"></span>Active</span>`}</td>
                  <td style="text-align:right;">
                    ${k.revoked_at ? "" : `<button class="btn sm danger" data-revoke-key="${esc(k.id)}">Revoke</button>`}
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        ` : `<div class="empty-state">No API keys yet.</div>`}
      </div>
    </div>
  `;
}

function renderAudit() {
  return `
    <div class="page-header">
      <div>
        <h1>Audit Log</h1>
        <p>Security-relevant workspace activity</p>
      </div>
      <button class="btn" id="refresh-btn">Refresh</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        ${state.auditLogs.length ? `
          <table>
            <thead>
              <tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr>
            </thead>
            <tbody>
              ${state.auditLogs.map((l) => `
                <tr>
                  <td class="mono">${esc(fmtDate(l.created_at))}</td>
                  <td>${esc(l.actor_email || "-")}</td>
                  <td class="mono"><strong>${esc(l.action)}</strong></td>
                  <td class="mono">${esc(l.target || "-")}</td>
                  <td class="mono" style="color:var(--text-muted);font-size:12px;">${esc(JSON.stringify(l.details || {}))}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        ` : `<div class="empty-state">No audit events recorded yet.</div>`}
      </div>
    </div>
  `;
}

function renderSettings() {
  const s = state.settings || {
    workspace_name: "Monitify",
    theme: state.theme,
    custom_domain: "",
    retention_days: 30,
    alert_webhook_url: "",
  };
  const domainExample = s.custom_domain || "monitify.yourdomain.com";

  return `
    <div class="page-header">
      <div>
        <h1>Settings</h1>
        <p>Appearance, custom domain, retention, and failure alerts</p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h2>Appearance</h2></div>
      <div class="card-body">
        <div class="field" style="margin-bottom:0;">
          <label>Color theme</label>
          <div class="theme-toggle">
            <button type="button" data-theme-set="light" class="${state.theme === "light" ? "active" : ""}">Light</button>
            <button type="button" data-theme-set="dark" class="${state.theme === "dark" ? "active" : ""}">Dark</button>
          </div>
          <div class="field-hint">Saved to your workspace settings and synced on login.</div>
        </div>
      </div>
    </div>

    <form id="settings-form" class="card">
      <div class="card-header"><h2>Workspace & Custom Domain</h2></div>
      <div class="card-body">
        <div class="field">
          <label for="workspace_name">Workspace name</label>
          <input id="workspace_name" name="workspace_name" type="text" value="${esc(s.workspace_name || "Monitify")}" required />
        </div>

        <div class="field">
          <label for="custom_domain">Custom domain</label>
          <div class="row">
            <input id="custom_domain" name="custom_domain" type="text" value="${esc(s.custom_domain || "")}" placeholder="monitify.yourdomain.com" />
            <button type="button" class="btn" id="check-domain-btn">Check DNS</button>
          </div>
          ${state.domainStatus ? `
            <div class="field-hint" style="color:${state.domainStatus.resolved ? "var(--ok)" : "var(--warn)"};">
              ${state.domainStatus.configured
                ? state.domainStatus.resolved
                  ? `DNS active (${esc(state.domainStatus.records.join(", "))})`
                  : `No DNS records found yet for ${esc(state.domainStatus.domain)}`
                : "Save a domain first to verify DNS."}
            </div>
          ` : `
            <div class="field-hint">Point an A record to your server IP. HTTPS is provisioned automatically once saved.</div>
          `}
        </div>

        <div class="field">
          <label for="retention_days">History retention (days)</label>
          <input id="retention_days" name="retention_days" type="number" min="1" max="3650" value="${esc(s.retention_days ?? 30)}" required />
          <div class="field-hint">Runs older than this are pruned automatically.</div>
        </div>

        <div class="field">
          <label for="alert_webhook_url">Failure alert webhook URL</label>
          <input id="alert_webhook_url" name="alert_webhook_url" type="url" value="${esc(s.alert_webhook_url || "")}" placeholder="https://hooks.slack.com/services/..." />
          <div class="field-hint">Optional HTTP endpoint called on failed, timeout, or error runs.</div>
        </div>

        <button type="submit" class="btn primary">Save settings</button>
      </div>
    </form>
  `;
}

function renderRunModal() {
  const r = state.selectedRun;
  if (!r) return "";
  return `
    <div class="modal-backdrop" id="run-modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div class="row">
            <h3>${esc(r.job)}</h3>
            ${statusDot(r.status)}
          </div>
          <button class="btn sm" id="close-modal-btn">Close</button>
        </div>
        <div class="modal-body">
          <div class="meta-grid">
            <div class="meta-item"><div class="k">Host</div><div class="v mono">${esc(r.hostname)}</div></div>
            <div class="meta-item"><div class="k">Duration</div><div class="v mono">${fmtDuration(r.duration_ms)}</div></div>
            <div class="meta-item"><div class="k">Exit code</div><div class="v mono">${esc(r.exit_code ?? "-")}${r.signal ? ` (${esc(r.signal)})` : ""}</div></div>
            <div class="meta-item"><div class="k">Started</div><div class="v mono">${esc(fmtDate(r.started_at))}</div></div>
            <div class="meta-item"><div class="k">Working dir</div><div class="v mono">${esc(r.cwd || "-")}</div></div>
            <div class="meta-item"><div class="k">Run ID</div><div class="v mono" style="font-size:11px;">${esc(r.run_id)}</div></div>
          </div>

          <div class="log-label">Command</div>
          <pre class="code-block">${esc(Array.isArray(r.command) ? r.command.join(" ") : String(r.command || ""))}</pre>

          ${r.error ? `<div class="log-label">Error</div><pre class="code-block" style="color:var(--fail);">${esc(r.error)}</pre>` : ""}

          <div class="log-label">stderr ${r.stderr_truncated ? `<span class="tag">truncated</span>` : ""}</div>
          <pre class="code-block" style="color:${r.stderr ? "var(--fail)" : "var(--text-muted)"};">${esc(r.stderr || "(empty)")}</pre>

          <div class="log-label">stdout ${r.stdout_truncated ? `<span class="tag">truncated</span>` : ""}</div>
          <pre class="code-block" style="color:${r.stdout ? "var(--text)" : "var(--text-muted)"};">${esc(r.stdout || "(empty)")}</pre>
        </div>
      </div>
    </div>
  `;
}

function render() {
  if (!state.user) {
    appEl.innerHTML = renderAuth();
    bindAuthEvents();
    return;
  }

  const pageMap = {
    overview: renderOverview,
    jobs: renderJobs,
    history: renderHistory,
    keys: renderKeys,
    audit: renderAudit,
    settings: renderSettings,
  };

  const monitorNav = [
    ["overview", "Overview"],
    ["jobs", "Jobs"],
    ["history", "History"],
  ];
  const systemNav = [
    ["keys", "API Keys"],
    ["audit", "Audit Log"],
    ["settings", "Settings"],
  ];

  appEl.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="sidebar-brand">
          ${brandMark()}
          <span>${esc(state.settings?.workspace_name || "monitify")}</span>
        </div>
        <nav class="nav">
          <div class="nav-group-label">Monitoring</div>
          ${monitorNav.map(([id, label]) => `
            <button type="button" class="nav-btn ${state.page === id ? "active" : ""}" data-nav="${id}">${ICONS[id] || ""}<span>${label}</span></button>
          `).join("")}
          <div class="nav-group-label">System</div>
          ${systemNav.map(([id, label]) => `
            <button type="button" class="nav-btn ${state.page === id ? "active" : ""}" data-nav="${id}">${ICONS[id] || ""}<span>${label}</span></button>
          `).join("")}
          <a href="https://ahmadadeel.com/docs/monitify/" target="_blank" rel="noreferrer" class="nav-btn" style="text-decoration:none;">${ICONS.docs}<span>Docs</span></a>
        </nav>
        <div class="sidebar-footer">
          <div class="user-card">
            <span class="user-avatar">${esc((state.user.email || "U")[0].toUpperCase())}</span>
            <div class="user-meta">
              <div class="user-email" title="${esc(state.user.email)}">${esc(state.user.email)}</div>
              <div class="user-role">${esc(state.user.role || "admin")}</div>
            </div>
          </div>
          <div class="footer-actions">
            <button type="button" class="footer-btn" id="quick-theme-btn">
              ${state.theme === "dark" ? "Light" : "Dark"}
            </button>
            <button type="button" class="footer-btn" id="logout-btn">Sign out</button>
          </div>
          <div class="dev-credit">Dev: <a href="https://ahmadadeel.com" target="_blank" rel="noreferrer">ahmadadeel.com</a></div>
        </div>
      </aside>
      <main class="main">
        ${state.notice ? `<div class="notice ${esc(state.notice.type)}">${esc(state.notice.text)}</div>` : ""}
        ${(pageMap[state.page] || renderOverview)()}
      </main>
    </div>
    ${renderRunModal()}
    ${renderCreateJobModal()}
  `;

  bindAppEvents();
}

function bindAuthEvents() {
  const form = document.getElementById("auth-form");
  const emailInput = document.getElementById("email");
  const passwordInput = document.getElementById("password");
  const toggleBtn = document.getElementById("toggle-password-btn");
  if (!form || !emailInput || !passwordInput) return;

  emailInput.addEventListener("input", () => {
    state.authForm.email = emailInput.value;
  });

  passwordInput.addEventListener("input", () => {
    state.authForm.password = passwordInput.value;
  });

  toggleBtn?.addEventListener("click", () => {
    state.authForm.showPassword = !state.authForm.showPassword;
    passwordInput.type = state.authForm.showPassword ? "text" : "password";
    toggleBtn.textContent = state.authForm.showPassword ? "Hide" : "Show";
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    state.authForm.email = email;
    state.authForm.password = password;
    state.authForm.busy = true;
    state.authForm.error = "";

    const submitBtn = document.getElementById("auth-submit-btn");
    const errSlot = document.getElementById("auth-error-slot");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = state.needsSetup ? "Creating account…" : "Signing in…";
    }
    if (errSlot) errSlot.innerHTML = "";

    try {
      const endpoint = state.needsSetup ? "/api/v1/auth/setup" : "/api/v1/auth/login";
      const data = await api(endpoint, { method: "POST", body: { email, password } });
      state.user = data.user;
      state.needsSetup = false;
      state.authForm = { email: "", password: "", showPassword: false, busy: false, error: "" };
      state.notice = null;
      const settingsData = await api("/api/v1/settings");
      state.settings = settingsData.settings;
      if (settingsData.settings?.theme) applyTheme(settingsData.settings.theme);
      await loadPageData("overview");
    } catch (err) {
      state.authForm.busy = false;
      state.authForm.error = err.message;
      if (errSlot) {
        errSlot.innerHTML = `<div class="notice error">${esc(err.message)}</div>`;
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = state.needsSetup ? "Create account" : "Sign in";
      }
      passwordInput.focus();
    }
  });
}

function bindAppEvents() {
  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.page = btn.getAttribute("data-nav");
      await loadPageData(state.page);
    });
  });

  document.getElementById("refresh-btn")?.addEventListener("click", () => loadPageData());

  document.getElementById("quick-theme-btn")?.addEventListener("click", async () => {
    const next = state.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    render();
    try {
      const data = await api("/api/v1/settings", { method: "PATCH", body: { theme: next } });
      state.settings = data.settings;
    } catch {}
  });

  document.querySelectorAll("[data-theme-set]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = btn.getAttribute("data-theme-set");
      applyTheme(next);
      try {
        const data = await api("/api/v1/settings", { method: "PATCH", body: { theme: next } });
        state.settings = data.settings;
        setNotice("ok", `Theme set to ${next}.`);
      } catch (err) {
        setNotice("error", err.message);
      }
    });
  });

  document.getElementById("logout-btn")?.addEventListener("click", async () => {
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
    } catch {}
    state.user = null;
    state.selectedRun = null;
    render();
  });

  document.querySelectorAll("[data-run-id]").forEach((row) => {
    row.addEventListener("click", async () => {
      const runId = row.getAttribute("data-run-id");
      try {
        const data = await api(`/api/v1/runs/${encodeURIComponent(runId)}`);
        state.selectedRun = data.run;
        render();
      } catch (err) {
        setNotice("error", err.message);
      }
    });
  });

  document.getElementById("close-modal-btn")?.addEventListener("click", () => {
    state.selectedRun = null;
    render();
  });

  document.getElementById("run-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "run-modal-backdrop") {
      state.selectedRun = null;
      render();
    }
  });

  document.getElementById("open-create-job-btn")?.addEventListener("click", () => {
    state.showCreateJob = true;
    render();
    document.getElementById("job-name")?.focus();
  });

  document.getElementById("close-create-job-btn")?.addEventListener("click", () => {
    state.showCreateJob = false;
    render();
  });

  document.getElementById("cancel-create-job-btn")?.addEventListener("click", () => {
    state.showCreateJob = false;
    render();
  });

  document.getElementById("create-job-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "create-job-backdrop") {
      state.showCreateJob = false;
      render();
    }
  });

  document.getElementById("dismiss-created-job-btn")?.addEventListener("click", () => {
    state.createdJob = null;
    render();
  });

  document.getElementById("create-job-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      name: String(fd.get("name") || "").trim(),
      command: String(fd.get("command") || "").trim() || null,
      schedule: String(fd.get("schedule") || "").trim() || null,
      description: String(fd.get("description") || "").trim() || null,
    };
    try {
      const data = await api("/api/v1/jobs", { method: "POST", body: payload });
      state.showCreateJob = false;
      state.createdJob = data.job;
      setNotice("ok", `Created job "${data.job.name}".`);
      await loadPageData("jobs");
    } catch (err) {
      setNotice("error", err.message);
    }
  });

  document.querySelectorAll("[data-filter-job]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.filters.job = btn.getAttribute("data-filter-job");
      state.page = "history";
      await loadPageData("history");
    });
  });

  document.querySelectorAll("[data-delete-job]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const job = btn.getAttribute("data-delete-job");
      if (!confirm(`Delete all recorded runs for "${job}"?`)) return;
      try {
        await api(`/api/v1/jobs/${encodeURIComponent(job)}`, { method: "DELETE" });
        setNotice("ok", `Deleted job "${job}".`);
        await loadPageData("jobs");
      } catch (err) {
        setNotice("error", err.message);
      }
    });
  });

  document.getElementById("filters-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    state.filters.q = String(fd.get("q") || "").trim();
    state.filters.status = String(fd.get("status") || "").trim();
    state.filters.job = String(fd.get("job") || "").trim();
    await loadPageData("history");
  });

  document.getElementById("clear-filters-btn")?.addEventListener("click", async () => {
    state.filters = { q: "", status: "", job: "", hostname: "" };
    await loadPageData("history");
  });

  document.getElementById("create-key-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const name = String(fd.get("name") || "").trim();
    try {
      const data = await api("/api/v1/api-keys", { method: "POST", body: { name } });
      state.newToken = data.token;
      await loadPageData("keys");
    } catch (err) {
      setNotice("error", err.message);
    }
  });

  document.getElementById("dismiss-token-btn")?.addEventListener("click", () => {
    state.newToken = null;
    render();
  });

  document.querySelectorAll("[data-revoke-key]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-revoke-key");
      if (!confirm("Revoke this API key? Agents using it will stop authenticating.")) return;
      try {
        await api(`/api/v1/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
        setNotice("ok", "API key revoked.");
        await loadPageData("keys");
      } catch (err) {
        setNotice("error", err.message);
      }
    });
  });

  document.querySelectorAll("[data-copy-target]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = document.getElementById(btn.getAttribute("data-copy-target"));
      if (!target) return;
      try {
        await navigator.clipboard.writeText(target.textContent || "");
        const prev = btn.textContent;
        btn.textContent = "Copied";
        setTimeout(() => {
          btn.textContent = prev;
        }, 1500);
      } catch {
        setNotice("error", "Could not copy to clipboard.");
      }
    });
  });

  document.getElementById("check-domain-btn")?.addEventListener("click", async () => {
    try {
      state.domainStatus = await api("/api/v1/settings/domain-status");
      render();
    } catch (err) {
      setNotice("error", err.message);
    }
  });

  document.getElementById("settings-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      workspace_name: String(fd.get("workspace_name") || "Monitify").trim(),
      custom_domain: String(fd.get("custom_domain") || "").trim(),
      retention_days: Number(fd.get("retention_days") || 30),
      alert_webhook_url: String(fd.get("alert_webhook_url") || "").trim(),
      theme: state.theme,
    };
    try {
      const data = await api("/api/v1/settings", { method: "PATCH", body: payload });
      state.settings = data.settings;
      setNotice("ok", "Settings saved.");
    } catch (err) {
      setNotice("error", err.message);
    }
  });
}

bootstrap();
