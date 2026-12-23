function supportsColor(stream = process.stdout) {
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
  return Boolean(stream?.isTTY);
}

export function createStyler(stream = process.stdout) {
  const enabled = supportsColor(stream);
  const wrap = (code) => (text) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : String(text));

  return {
    enabled,
    bold: wrap("1"),
    dim: wrap("2"),
    red: wrap("31"),
    green: wrap("32"),
    yellow: wrap("33"),
    blue: wrap("34"),
    cyan: wrap("36"),
    gray: wrap("90"),
  };
}

export function formatDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return "-";
  if (n < 1000) return `${Math.round(n)}ms`;
  const totalSeconds = n / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(totalSeconds < 10 ? 2 : 1)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (minutes < 60) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

export function maskToken(token) {
  if (!token) return "(none)";
  const str = String(token);
  if (str.length <= 6) return "••••••";
  return `${str.slice(0, 3)}••••${str.slice(-3)}`;
}

export function statusBadge(status, s) {
  if (status === "ok") return s.green("✔ OK   ");
  if (status === "timeout") return s.yellow("⏱ TIME ");
  if (status === "error") return s.red("✖ ERR  ");
  return s.red("✖ FAIL ");
}

export function truncate(str, maxLen) {
  const text = String(str || "");
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}
