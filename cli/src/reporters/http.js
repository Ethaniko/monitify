import { DEFAULT_HTTP_TIMEOUT_MS, DEFAULT_MAX_QUEUE_ITEMS } from "../config.js";
import { enqueueRecord, flushQueue } from "../queue.js";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function postRunRecord({
  url,
  token = null,
  record,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  retries = 2,
  retryBaseMs = 200,
  fetchImpl = globalThis.fetch,
}) {
  const endpoint = `${url.replace(/\/+$/, "")}/api/v1/runs`;
  const headers = {
    "content-type": "application/json",
    "user-agent": `monitify-cli/${record.cliVersion || "0.1.0"}`,
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  const body = JSON.stringify(record);
  let lastError = null;
  let lastStatus = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.ok) {
        return { ok: true, status: res.status };
      }

      lastStatus = res.status;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        return { ok: false, status: res.status, retryable: false, error: `HTTP ${res.status}` };
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = String(err?.message || err);
    }

    if (attempt < retries) {
      await sleep(retryBaseMs * (attempt + 1));
    }
  }

  return { ok: false, status: lastStatus, retryable: true, error: lastError };
}

export async function reportRun({
  url,
  token = null,
  record,
  queueDir,
  queueEnabled = true,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  maxQueueItems = DEFAULT_MAX_QUEUE_ITEMS,
  retries = 2,
  retryBaseMs = 200,
  fetchImpl = globalThis.fetch,
  onWarn = null,
  onInfo = null,
}) {
  const sendOutcome = await postRunRecord({
    url,
    token,
    record,
    timeoutMs,
    retries,
    retryBaseMs,
    fetchImpl,
  });

  if (sendOutcome.ok) {
    onInfo?.(`Reported run ${record.runId} (${record.status}) to ${url}`);
    let flushResult = null;
    if (queueEnabled && queueDir) {
      flushResult = await flushQueue(
        queueDir,
        (queuedRecord) =>
          postRunRecord({
            url,
            token,
            record: queuedRecord,
            timeoutMs,
            retries: 0,
            fetchImpl,
          }),
        { onWarn }
      );
      if (flushResult.sent > 0) {
        onInfo?.(`Flushed ${flushResult.sent} queued run(s)`);
      }
    }
    return { sent: true, queued: false, flushResult };
  }

  if (sendOutcome.retryable && queueEnabled && queueDir) {
    await enqueueRecord(queueDir, record, { maxItems: maxQueueItems });
    onWarn?.(`Could not reach ${url} (${sendOutcome.error}); queued run ${record.runId} for later retry.`);
    return { sent: false, queued: true, error: sendOutcome.error };
  }

  onWarn?.(`Failed to report run ${record.runId} to ${url} (${sendOutcome.error}).`);
  return { sent: false, queued: false, error: sendOutcome.error };
}
