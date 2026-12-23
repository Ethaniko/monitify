const SECRET_PATTERNS = [
  /(\bBearer\s+)[^\s"'`]+/gi,
  /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|auth[_-]?token|private[_-]?key)\s*[:=]\s*["']?)[^\s"',;}]+/gi,
  /\b(mk_[a-zA-Z0-9_-]{12,}|sk_(?:live|test)_[a-zA-Z0-9]{12,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
];

export function redactText(text) {
  if (!text) return text;
  let result = String(text);

  result = result.replace(SECRET_PATTERNS[3], "[REDACTED_PRIVATE_KEY]");
  result = result.replace(SECRET_PATTERNS[2], "[REDACTED]");
  result = result.replace(SECRET_PATTERNS[0], "$1[REDACTED]");
  result = result.replace(SECRET_PATTERNS[1], "$1[REDACTED]");

  return result;
}

export function redactRecord(record) {
  return {
    ...record,
    stdout: redactText(record.stdout),
    stderr: redactText(record.stderr),
    error: record.error ? redactText(record.error) : record.error,
  };
}
