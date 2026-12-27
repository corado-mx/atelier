#!/usr/bin/env node
// @ts-check
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sanitizeEnvName } from './alert-webhook.mjs';
import { SEND_DEFAULT_PII, parseSentryDsn, prepareScrubbedEnvelope } from './sentry-scrub.mjs';
import { assertAllowedCiContext, assertSentryBaseUrl } from './setup-sentry.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const EXPECTED_ALERT_NAME = 'patient_search_p95_high';
const EXPECTED_ALERT_REQUIREMENT = 'CLN-1.2';
const DEFAULT_READY_TIMEOUT_S = 300;

/**
 * Validates that a local telemetry endpoint URL targets loopback only (`127.0.0.1`, `localhost`, `[::1]`).
 * @param {string} name Environment variable name for diagnostics.
 * @param {string} rawUrl Candidate URL.
 * @returns {string} Normalized base URL without trailing slashes.
 */
export function assertLoopbackUrl(name, rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `${name} must use http: or https: on loopback (received "${parsed.protocol}").`,
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `${name} must target a loopback host (127.0.0.1, localhost, or [::1]); refused "${host}".`,
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Performs a fetch strictly against a loopback URL with `redirect: 'manual'`, refusing any HTTP
 * redirect so a local server cannot redirect requests to an external host.
 * @param {string} url Candidate local URL.
 * @param {RequestInit} [init] Optional fetch options.
 * @returns {Promise<Response>} Non-redirect HTTP response.
 */
export async function fetchLocal(url, init = {}) {
  assertLoopbackUrl('LOCAL_URL', url);
  const response = await fetch(url, { ...init, redirect: 'manual' });
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    const location = response.headers.get('location') ?? '';
    throw new Error(
      `Refused HTTP redirect (${response.status}${location ? ` -> ${location}` : ''}) on local telemetry endpoint ${url}.`,
    );
  }
  return response;
}

/**
 * Builds the environment map used to launch `docker compose`, passing the real host UID and GID
 * instead of relying on a hardcoded `1000` default.
 * @param {NodeJS.ProcessEnv} [baseEnv] Base environment to extend.
 * @param {number} [uid] Explicit UID override (defaults to `process.getuid()`).
 * @param {number} [gid] Explicit GID override (defaults to `process.getgid()`).
 * @returns {NodeJS.ProcessEnv} Environment with real `UID` and `GID` populated.
 */
export function buildComposeEnv(
  baseEnv = process.env,
  uid = typeof process.getuid === 'function' ? process.getuid() : undefined,
  gid = typeof process.getgid === 'function' ? process.getgid() : undefined,
) {
  if (uid === undefined || gid === undefined) {
    throw new Error('Cannot determine host UID/GID; pass explicit uid/gid on non-POSIX hosts.');
  }
  return {
    ...baseEnv,
    UID: String(uid),
    GID: String(gid),
  };
}

/**
 * Polls an async predicate until it returns a truthy value or times out.
 * @template T
 * @param {string} label Human-readable check name.
 * @param {() => Promise<T | null | undefined>} fn Async probe function.
 * @param {number} timeoutMs Maximum time to wait in milliseconds.
 * @param {number} intervalMs Delay between attempts in milliseconds.
 * @returns {Promise<T>} First non-nullish result returned by `fn`.
 */
async function pollUntil(label, fn, timeoutMs, intervalMs) {
  const deadline = Date.now() + timeoutMs;
  /** @type {unknown} */
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  const suffix = lastError instanceof Error ? ` (last error: ${lastError.message})` : '';
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms${suffix}`);
}

/**
 * Resolves the Grafana/stack readiness timeout in milliseconds from `TELEMETRY_READY_TIMEOUT_S`
 * (defaults to 300 seconds so slow or busy hosts can finish Grafana cold-boot).
 * @param {NodeJS.ProcessEnv} [env] Environment map.
 * @returns {number} Timeout in milliseconds.
 */
export function resolveReadyTimeoutMs(env = process.env) {
  const raw = env['TELEMETRY_READY_TIMEOUT_S']?.trim();
  if (!raw) {
    return DEFAULT_READY_TIMEOUT_S * 1_000;
  }
  if (!/^\d+$/.test(raw)) {
    throw new Error(
      `TELEMETRY_READY_TIMEOUT_S must be a positive integer number of seconds (received "${raw}").`,
    );
  }
  const seconds = Number(raw);
  if (!Number.isSafeInteger(seconds) || seconds < 1) {
    throw new Error(
      `TELEMETRY_READY_TIMEOUT_S must be a positive integer number of seconds (received "${raw}").`,
    );
  }
  return seconds * 1_000;
}

/**
 * Redacts credential/token shapes from diagnostic text before printing to stderr.
 * @param {string} text Raw container status or log text.
 * @returns {string} Scrubbed diagnostic text.
 */
function redactDiagnosticSecrets(text) {
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(
      /\b((?:SENTRY_AUTH_TOKEN|CLINIC_SENTRY_DSN|BWS_ACCESS_TOKEN|API_KEY|PASSWORD|SECRET|TOKEN)\s*=\s*)[^\s'"]+/gi,
      '$1[REDACTED]',
    )
    .replace(/\bsntr[yu]s?_[A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[REDACTED]@');
}

/**
 * Formats container health status and the last 20 Grafana log lines without secrets.
 * @param {string} healthOutput Output from `docker compose ps`.
 * @param {string} grafanaLogs Output from `docker compose logs otel-lgtm`.
 * @returns {string} Redacted diagnostic summary ready for stderr.
 */
export function formatReadinessDiagnostics(healthOutput, grafanaLogs) {
  const safeHealth =
    redactDiagnosticSecrets(healthOutput.trim()) || '(no container status available)';
  const logLines = grafanaLogs.replace(/\r\n/g, '\n').split('\n');
  while (logLines.length > 0 && logLines.at(-1) === '') {
    logLines.pop();
  }
  const tail20 = logLines.slice(-20).join('\n');
  const safeLogs = redactDiagnosticSecrets(tail20) || '(no Grafana log lines available)';
  return [
    '--- Telemetry readiness timeout diagnostics ---',
    'Container health status:',
    safeHealth,
    'Last 20 Grafana (otel-lgtm) log lines:',
    safeLogs,
    '---------------------------------------------',
  ].join('\n');
}

/**
 * Collects container health status and the last 20 Grafana log lines via `docker compose`.
 * @param {string} composePath Path to `compose.yml`.
 * @returns {string} Redacted diagnostic block.
 */
function collectComposeDiagnostics(composePath) {
  /** @type {string} */
  let healthOutput;
  try {
    healthOutput = execFileSync(
      'docker',
      [
        'compose',
        '-f',
        composePath,
        'ps',
        '--all',
        '--format',
        '{{.Service}}\t{{.State}}\t{{.Health}}\t{{.Status}}',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000 },
    );
  } catch (error) {
    healthOutput = `docker compose ps unavailable: ${error instanceof Error ? error.message : String(error)}`;
  }

  /** @type {string} */
  let grafanaLogs;
  try {
    grafanaLogs = execFileSync(
      'docker',
      ['compose', '-f', composePath, 'logs', '--no-color', '--tail', '20', 'otel-lgtm'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000 },
    );
  } catch (error) {
    grafanaLogs = `docker compose logs unavailable: ${error instanceof Error ? error.message : String(error)}`;
  }

  return formatReadinessDiagnostics(healthOutput, grafanaLogs);
}

/**
 * Polls Grafana's `/api/health` endpoint until it returns HTTP 200 with `database: "ok"`.
 * On timeout, prints container health status and the last 20 Grafana log lines without secrets.
 * @param {string} grafanaUrl Validated loopback Grafana base URL.
 * @param {number} [timeoutMs] Maximum wait in milliseconds (default 300s).
 * @param {number} [intervalMs] Poll interval in milliseconds.
 * @param {{ collectDiagnostics?: () => string, log?: (msg: string) => void }} [options] Optional diagnostic hooks.
 * @returns {Promise<Record<string, unknown>>} Grafana health payload.
 */
export async function waitForGrafanaReady(
  grafanaUrl,
  timeoutMs = DEFAULT_READY_TIMEOUT_S * 1_000,
  intervalMs = 1_000,
  options = {},
) {
  const safeBase = assertLoopbackUrl('GRAFANA_URL', grafanaUrl);
  try {
    return await pollUntil(
      'Grafana /api/health',
      async () => {
        const res = await fetchLocal(`${safeBase}/api/health`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) {
          return null;
        }
        const body = /** @type {Record<string, unknown>} */ (await res.json());
        return body['database'] === 'ok' ? body : null;
      },
      timeoutMs,
      intervalMs,
    );
  } catch (error) {
    const collector =
      options.collectDiagnostics ??
      (() => collectComposeDiagnostics(resolve(SCRIPT_DIR, '..', 'compose.yml')));
    const log = options.log ?? ((msg) => console.error(msg));
    log(collector());
    throw error;
  }
}

/**
 * Polls the alert webhook `/healthz` endpoint until it responds 200.
 * @param {string} webhookUrl Validated loopback webhook base URL.
 * @param {number} [timeoutMs] Maximum wait in milliseconds.
 * @param {number} [intervalMs] Poll interval in milliseconds.
 * @returns {Promise<Record<string, unknown>>} Webhook health payload.
 */
async function waitForWebhookReady(webhookUrl, timeoutMs = 30_000, intervalMs = 500) {
  const safeBase = assertLoopbackUrl('ALERT_WEBHOOK_URL', webhookUrl);
  return pollUntil(
    'alert-webhook /healthz',
    async () => {
      const res = await fetchLocal(`${safeBase}/healthz`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        return null;
      }
      return /** @type {Record<string, unknown>} */ (await res.json());
    },
    timeoutMs,
    intervalMs,
  );
}

/**
 * Calls Grafana's HTTP API and returns parsed JSON.
 * @param {string} grafanaUrl Loopback Grafana URL.
 * @param {string} authHeader Authorization header.
 * @param {string} path API path starting with `/`.
 * @returns {Promise<unknown>} Parsed JSON body.
 */
async function grafanaGet(grafanaUrl, authHeader, path) {
  const response = await fetchLocal(`${grafanaUrl}${path}`, {
    headers: { Authorization: authHeader, Accept: 'application/json' },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Grafana GET ${path} failed (${response.status}): ${body}`);
  }
  return response.json();
}

/**
 * Discovers Prometheus and Tempo datasource UIDs configured in Grafana.
 * @param {string} grafanaUrl Loopback Grafana URL.
 * @param {string} authHeader Authorization header.
 * @returns {Promise<{ prometheusUid: string, tempoUid: string }>} Datasource UIDs.
 */
async function discoverDatasources(grafanaUrl, authHeader) {
  const list = /** @type {Array<{ uid: string, type: string }>} */ (
    await grafanaGet(grafanaUrl, authHeader, '/api/datasources')
  );
  const prom = list.find((ds) => ds.type === 'prometheus');
  const tempo = list.find((ds) => ds.type === 'tempo');
  if (!prom || !tempo) {
    throw new Error(
      `Expected prometheus and tempo datasources in Grafana; found: ${list.map((d) => d.type).join(', ')}`,
    );
  }
  return { prometheusUid: prom.uid, tempoUid: tempo.uid };
}

/**
 * Sends one synthetic OTLP/HTTP JSON trace and reads it back through Grafana's Tempo proxy.
 * @param {string} otlpUrl Loopback OTLP base URL.
 * @param {string} grafanaUrl Loopback Grafana base URL.
 * @param {string} authHeader Authorization header.
 * @param {string} tempoUid Grafana Tempo datasource UID.
 * @param {string} targetEnv Sanitized target environment name.
 * @returns {Promise<{ traceId: string, spanName: string }>} Verified trace details.
 */
async function proveTrace(otlpUrl, grafanaUrl, authHeader, tempoUid, targetEnv) {
  const traceId = randomBytes(16).toString('hex');
  const spanId = randomBytes(8).toString('hex');
  const nowNs = BigInt(Date.now()) * 1_000_000n;
  const endNs = nowNs + 42_000_000n;

  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'consultorio' } },
            { key: 'deployment.environment', value: { stringValue: targetEnv } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: 'consultorio.telemetry.proof', version: '0.1.0' },
            spans: [
              {
                traceId,
                spanId,
                name: 'GET /patients/search',
                kind: 2,
                startTimeUnixNano: nowNs.toString(),
                endTimeUnixNano: endNs.toString(),
                attributes: [
                  { key: 'http.request.method', value: { stringValue: 'GET' } },
                  { key: 'http.route', value: { stringValue: '/patients/search' } },
                  { key: 'http.response.status_code', value: { intValue: '200' } },
                  { key: 'clinic.proof', value: { boolValue: true } },
                ],
                status: { code: 1 },
              },
            ],
          },
        ],
      },
    ],
  };

  const response = await fetchLocal(`${otlpUrl}/v1/traces`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`OTLP trace export failed (${response.status}): ${await response.text()}`);
  }

  await pollUntil(
    `Tempo trace ${traceId}`,
    async () => {
      const res = await fetchLocal(
        `${grafanaUrl}/api/datasources/proxy/uid/${tempoUid}/api/traces/${traceId}`,
        { headers: { Authorization: authHeader, Accept: 'application/json' } },
      );
      if (!res.ok) {
        return null;
      }
      const data = /** @type {{ batches?: unknown[] }} */ (await res.json());
      return Array.isArray(data.batches) && data.batches.length > 0 ? data : null;
    },
    30_000,
    1_000,
  );

  return { traceId, spanName: 'GET /patients/search' };
}

/**
 * Builds an OTLP/HTTP JSON metrics payload with all clinic requirement counters and histograms
 * (including CLN-1.5 `consents_withdrawn_total` and CLN-3.1 `logins_total`).
 * @param {string} startNs Cumulative start timestamp in nanoseconds.
 * @param {string} nowNs Current sample timestamp in nanoseconds.
 * @param {number} step Sample step (1 for baseline, 2+ for elevated values).
 * @param {string} [targetEnv] Target environment label.
 * @returns {Record<string, unknown>} OTLP ExportMetricsServiceRequest JSON object.
 */
export function buildClinicMetricsPayload(startNs, nowNs, step, targetEnv = 'candidate') {
  const envAttr = { key: 'env', value: { stringValue: sanitizeEnvName(targetEnv) } };
  const slowCount = step === 1 ? 1 : 20;
  const slowSum = step === 1 ? 0.12 : 16.0;
  const bucketCounts =
    step === 1
      ? ['0', '0', '1', '0', '0', '0', '0', '0']
      : ['0', '0', '1', '0', '0', '19', '0', '0'];

  return {
    resourceMetrics: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'consultorio' } },
            { key: 'deployment.environment', value: { stringValue: sanitizeEnvName(targetEnv) } },
          ],
        },
        scopeMetrics: [
          {
            scope: { name: 'consultorio.telemetry.proof', version: '0.1.0' },
            metrics: [
              {
                name: 'appointments_booked_total',
                unit: '1',
                sum: {
                  aggregationTemporality: 2,
                  isMonotonic: true,
                  dataPoints: [
                    {
                      attributes: [envAttr, { key: 'outcome', value: { stringValue: 'booked' } }],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      asInt: String(step * 10),
                    },
                    {
                      attributes: [envAttr, { key: 'outcome', value: { stringValue: 'conflict' } }],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      asInt: String(step),
                    },
                  ],
                },
              },
              {
                name: 'audit_entries_total',
                unit: '1',
                sum: {
                  aggregationTemporality: 2,
                  isMonotonic: true,
                  dataPoints: [
                    {
                      attributes: [envAttr],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      asInt: String(step * 5),
                    },
                  ],
                },
              },
              {
                name: 'reminders_sent_total',
                unit: '1',
                sum: {
                  aggregationTemporality: 2,
                  isMonotonic: true,
                  dataPoints: [
                    {
                      attributes: [envAttr],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      asInt: String(step * 3),
                    },
                  ],
                },
              },
              {
                name: 'consents_withdrawn_total',
                unit: '1',
                sum: {
                  aggregationTemporality: 2,
                  isMonotonic: true,
                  dataPoints: [
                    {
                      attributes: [envAttr],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      asInt: String(step),
                    },
                  ],
                },
              },
              {
                name: 'logins_total',
                unit: '1',
                sum: {
                  aggregationTemporality: 2,
                  isMonotonic: true,
                  dataPoints: [
                    {
                      attributes: [envAttr, { key: 'outcome', value: { stringValue: 'success' } }],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      asInt: String(step * 2),
                    },
                  ],
                },
              },
              {
                name: 'patient_search_seconds',
                unit: 's',
                histogram: {
                  aggregationTemporality: 2,
                  dataPoints: [
                    {
                      attributes: [envAttr],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      count: String(slowCount),
                      sum: slowSum,
                      explicitBounds: [0.05, 0.1, 0.2, 0.3, 0.5, 1.0, 2.0],
                      bucketCounts,
                    },
                  ],
                },
              },
              {
                name: 'http_server_request_duration_seconds',
                unit: 's',
                histogram: {
                  aggregationTemporality: 2,
                  dataPoints: [
                    {
                      attributes: [
                        envAttr,
                        { key: 'http_route', value: { stringValue: '/patients/search' } },
                        { key: 'http_request_method', value: { stringValue: 'GET' } },
                        { key: 'http_response_status_code', value: { stringValue: '200' } },
                      ],
                      startTimeUnixNano: startNs,
                      timeUnixNano: nowNs,
                      count: String(step * 4),
                      sum: step * 0.4,
                      explicitBounds: [0.05, 0.1, 0.25, 0.5, 1.0, 2.5],
                      bucketCounts: ['0', String(step * 4), '0', '0', '0', '0', '0'],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

/**
 * Queries Prometheus through Grafana's datasource proxy and returns the instant vector result.
 * @param {string} grafanaUrl Loopback Grafana URL.
 * @param {string} authHeader Authorization header.
 * @param {string} prometheusUid Grafana Prometheus datasource UID.
 * @param {string} promql PromQL expression.
 * @returns {Promise<Array<{ metric: Record<string, string>, value: [number, string] }>>} Series values.
 */
async function queryPrometheus(grafanaUrl, authHeader, prometheusUid, promql) {
  const params = new URLSearchParams({ query: promql });
  const data =
    /** @type {{ status: string, data?: { result?: Array<{ metric: Record<string, string>, value: [number, string] }> } }} */ (
      await grafanaGet(
        grafanaUrl,
        authHeader,
        `/api/datasources/proxy/uid/${prometheusUid}/api/v1/query?${params.toString()}`,
      )
    );
  if (data.status !== 'success') {
    throw new Error(`PromQL query failed: ${promql}`);
  }
  return data.data?.result ?? [];
}

/**
 * Sends synthetic clinic metrics over OTLP/HTTP and reads them back via Grafana's Prometheus proxy.
 * @param {string} otlpUrl Loopback OTLP base URL.
 * @param {string} grafanaUrl Loopback Grafana base URL.
 * @param {string} authHeader Authorization header.
 * @param {string} prometheusUid Grafana Prometheus datasource UID.
 * @param {string} targetEnv Sanitized target environment name.
 * @returns {Promise<{ appointmentsBookedTotal: number, patientSearchP95Seconds: number, consentsWithdrawnTotal: number, loginsTotal: number }>} Verified metrics.
 */
async function proveMetrics(otlpUrl, grafanaUrl, authHeader, prometheusUid, targetEnv) {
  const startNs = (BigInt(Date.now() - 5_000) * 1_000_000n).toString();
  for (const step of [1, 2, 3]) {
    const nowNs = (BigInt(Date.now()) * 1_000_000n).toString();
    const response = await fetchLocal(`${otlpUrl}/v1/metrics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildClinicMetricsPayload(startNs, nowNs, step, targetEnv)),
    });
    if (!response.ok) {
      throw new Error(`OTLP metrics export failed (${response.status}): ${await response.text()}`);
    }
    if (step < 3) {
      await delay(2_500);
    }
  }

  /**
   * Polls a single PromQL scalar expression until it returns a positive finite number.
   * @param {string} label Metric label.
   * @param {string} expr PromQL expression.
   * @param {number} minValue Minimum expected value.
   * @returns {Promise<number>} Verified numeric value.
   */
  const pollScalar = (label, expr, minValue) =>
    pollUntil(
      `${label} in Prometheus`,
      async () => {
        const series = await queryPrometheus(grafanaUrl, authHeader, prometheusUid, expr);
        const raw = series[0]?.value[1];
        const num = raw !== undefined ? Number(raw) : Number.NaN;
        return Number.isFinite(num) && num > minValue ? num : null;
      },
      30_000,
      1_500,
    );

  const [bookedValue, p95Value, consentsWithdrawn, loginsValue] = await Promise.all([
    pollScalar(
      'appointments_booked_total',
      `sum(appointments_booked_total{env="${targetEnv}",outcome="booked"})`,
      0,
    ),
    pollScalar(
      'patient_search_seconds p95 > 0.3s',
      `histogram_quantile(0.95, sum by (le) (rate(patient_search_seconds_bucket{env="${targetEnv}"}[15m])))`,
      0.3,
    ),
    pollScalar('consents_withdrawn_total', `sum(consents_withdrawn_total{env="${targetEnv}"})`, 0),
    pollScalar('logins_total', `sum(logins_total{env="${targetEnv}"})`, 0),
  ]);

  return {
    appointmentsBookedTotal: bookedValue,
    patientSearchP95Seconds: Number(p95Value.toFixed(4)),
    consentsWithdrawnTotal: consentsWithdrawn,
    loginsTotal: loginsValue,
  };
}

/**
 * Checks whether a parsed JSONL line is a valid COR-141 `alert.fired` event matching the
 * expected alert name, requirement ID, environment, and `payload` structure.
 * @param {Record<string, unknown>} entry Parsed JSON line from `platform/events/<env>.jsonl`.
 * @param {{ startedAtIso: string, env: string, expectedAlert: string, expectedRequirement: string }} expected Expected fields.
 * @returns {boolean} True when the event matches all schema and alert criteria.
 */
export function matchesExpectedAlertEvent(entry, expected) {
  if (entry['v'] !== 1) {
    return false;
  }
  if (typeof entry['id'] !== 'string' || !entry['id'].startsWith('evt_')) {
    return false;
  }
  if (entry['kind'] !== 'alert.fired') {
    return false;
  }
  if (entry['env'] !== expected.env) {
    return false;
  }
  if (typeof entry['time'] !== 'string' || entry['time'] < expected.startedAtIso) {
    return false;
  }
  const digest = entry['digest'];
  if (
    digest !== null &&
    (typeof digest !== 'string' || digest.trim() === '' || digest === 'unknown')
  ) {
    return false;
  }
  if (
    !Array.isArray(entry['requirements']) ||
    !entry['requirements'].includes(expected.expectedRequirement)
  ) {
    return false;
  }
  const payload = entry['payload'];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  const payloadObj = /** @type {Record<string, unknown>} */ (payload);
  return (
    payloadObj['alert'] === expected.expectedAlert &&
    payloadObj['status'] === 'firing' &&
    typeof payloadObj['metric'] === 'string' &&
    payloadObj['metric'].length > 0
  );
}

/**
 * Waits for Grafana to evaluate `patient_search_p95_high` and write a matching COR-141 `alert.fired` line.
 * @param {string} eventsDir Directory containing per-env JSONL files.
 * @param {string} targetEnv Sanitized target environment name.
 * @param {string} startedAtIso ISO timestamp marking the start of this proof run.
 * @returns {Promise<{ eventsFile: string, event: Record<string, unknown> }>} Matching alert event.
 */
async function proveAlertFired(eventsDir, targetEnv, startedAtIso) {
  const eventsFile = resolve(eventsDir, `${targetEnv}.jsonl`);
  const matched = await pollUntil(
    `alert.fired (${EXPECTED_ALERT_NAME}) in ${eventsFile}`,
    async () => {
      if (!existsSync(eventsFile)) {
        return null;
      }
      const lines = readFileSync(eventsFile, 'utf8')
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (!line) {
          continue;
        }
        const entry = /** @type {Record<string, unknown>} */ (JSON.parse(line));
        if (
          matchesExpectedAlertEvent(entry, {
            startedAtIso,
            env: targetEnv,
            expectedAlert: EXPECTED_ALERT_NAME,
            expectedRequirement: EXPECTED_ALERT_REQUIREMENT,
          })
        ) {
          return entry;
        }
      }
      return null;
    },
    90_000,
    2_000,
  );
  return { eventsFile, event: matched };
}

/**
 * Sends one synthetic error event (starting with canary PII planted across every surface,
 * scrubbed by `beforeSendScrub` with `SEND_DEFAULT_PII = false`) to Sentry, reads it back via
 * Sentry's REST API (`SENTRY_ORG` required), and verifies none of the planted strings arrived.
 * @param {string} targetEnv Sanitized target environment name.
 * @returns {Promise<{ eventId: string, organization: string, project: string, scrubbed: boolean }>} Verified Sentry event.
 */
async function proveSentry(targetEnv) {
  assertAllowedCiContext(process.env);
  const dsn = process.env['CLINIC_SENTRY_DSN']?.trim();
  if (!dsn) {
    throw new Error(
      'CLINIC_SENTRY_DSN is not set. Run setup-sentry.mjs (requires project:write on SENTRY_AUTH_TOKEN) and invoke via bws run.',
    );
  }
  const token = process.env['SENTRY_AUTH_TOKEN']?.trim();
  if (!token) {
    throw new Error('SENTRY_AUTH_TOKEN is not set in environment.');
  }
  const orgSlug = process.env['SENTRY_ORG']?.trim();
  if (!orgSlug) {
    throw new Error(
      'SENTRY_ORG is required for live Sentry proof (for example SENTRY_ORG=corado-mx).',
    );
  }
  const projectSlug = process.env['SENTRY_PROJECT']?.trim() || 'consultorio-demo';

  const { envelopeUrl, authHeader } = parseSentryDsn(dsn);
  const eventId = randomUUID().replace(/-/g, '');
  const requestUuid = randomUUID();
  const nowSeconds = Math.floor(Date.now() / 1000);

  const plantedCanaries = [
    'maria-lopez',
    'vih-positivo',
    'JuanPerezError',
    'tel_55_1234_5678',
    'PROOF_CANARY_USER_EMAIL@example.test',
    'PROOF_CANARY_URL_SLUG',
    'PROOF_CANARY_QUERY_SECRET',
    'PROOF_CANARY_COOKIE',
    'PROOF_CANARY_BODY',
    'PROOF_CANARY_BEARER',
    'PROOF_CANARY_MESSAGE',
    'PROOF_CANARY_LOGENTRY',
    'PROOF_CANARY_EXCEPTION',
    'PROOF_CANARY_FRAME_VAR',
    'PROOF_CANARY_BREADCRUMB',
    'PROOF_CANARY_SPAN_SQL',
    'PROOF_CANARY_TRANSACTION',
    'XXXX800101HDFRRR09',
  ];

  const rawEventPayload = {
    event_id: eventId,
    timestamp: nowSeconds,
    platform: 'rust',
    level: 'error',
    environment: targetEnv,
    logger: 'clinic::telemetry',
    release: 'clinic@0.1.0',
    sdk: { name: 'sentry.rust', version: '0.49.0' },
    transaction: 'GET /pacientes/PROOF_CANARY_TRANSACTION',
    message: { formatted: 'Proof error for PROOF_CANARY_MESSAGE tel_55_1234_5678' },
    logentry: {
      message: 'Proof logentry PROOF_CANARY_LOGENTRY',
      params: ['PROOF_CANARY_LOGENTRY'],
    },
    exception: {
      values: [
        {
          type: 'clinic::telemetry::SyntheticProofError',
          value: 'Failure on PROOF_CANARY_EXCEPTION',
          stacktrace: {
            frames: [
              {
                filename: 'src/telemetry.rs',
                function: 'clinic::telemetry::prove_sentry::{{closure}}',
                lineno: 1,
                in_app: true,
                vars: { local_patient: 'PROOF_CANARY_FRAME_VAR' },
              },
            ],
          },
        },
        {
          type: 'JuanPerezError',
          value: 'must drop',
        },
      ],
    },
    user: {
      email: 'PROOF_CANARY_USER_EMAIL@example.test',
      username: 'maria-lopez',
    },
    request: {
      method: 'GET',
      url: 'http://127.0.0.1:8000/pacientes/PROOF_CANARY_URL_SLUG/notas?q=PROOF_CANARY_QUERY_SECRET',
      query_string: 'q=PROOF_CANARY_QUERY_SECRET',
      cookies: 'session=PROOF_CANARY_COOKIE',
      data: { note: 'PROOF_CANARY_BODY' },
      headers: {
        Authorization: 'Bearer PROOF_CANARY_BEARER',
        Cookie: 'session=PROOF_CANARY_COOKIE',
        'Content-Type': 'application/json',
        'X-Request-Id': requestUuid,
      },
    },
    tags: {
      synthetic: 'true',
      service: 'maria-lopez',
      operation: 'vih-positivo',
      component: 'clinic::telemetry',
      requirement_id: 'CLN-1.2',
    },
    extra: {
      route: '/pacientes/42',
      request_id: requestUuid,
      send_default_pii: SEND_DEFAULT_PII,
      curp: 'XXXX800101HDFRRR09',
      phone: 'tel_55_1234_5678',
    },
    contexts: {
      os: { name: 'Linux' },
      runtime: { name: 'rustc' },
      clinic: {
        service: 'clinic',
        component: 'clinic::telemetry',
        operation: 'vih-positivo',
        curp: 'XXXX800101HDFRRR09',
      },
    },
    breadcrumbs: [
      {
        timestamp: nowSeconds,
        category: 'http',
        message: 'PROOF_CANARY_BREADCRUMB',
        data: {
          status_code: 500,
          reason: 'vih-positivo',
          url: 'http://127.0.0.1:8000/pacientes/PROOF_CANARY_URL_SLUG?q=PROOF_CANARY_QUERY_SECRET',
        },
      },
    ],
    spans: [
      {
        op: 'db.sql.query',
        description: 'PROOF_CANARY_SPAN_SQL',
        timestamp: nowSeconds,
        data: { 'db.system': 'postgresql', query: 'PROOF_CANARY_SPAN_SQL' },
      },
    ],
  };

  const { envelope } = prepareScrubbedEnvelope(rawEventPayload);
  for (const canary of plantedCanaries) {
    if (envelope.includes(canary)) {
      throw new Error(`Outgoing Sentry envelope failed pre-send scrub check: leaked "${canary}"`);
    }
  }

  const ingestResponse = await fetch(envelopeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': authHeader,
    },
    body: envelope,
  });
  if (!ingestResponse.ok) {
    throw new Error(
      `Sentry envelope ingest failed (${ingestResponse.status}): ${await ingestResponse.text()}`,
    );
  }

  const rootUrl = assertSentryBaseUrl(process.env['SENTRY_URL'] ?? 'https://sentry.io');
  const orgsRes = await fetch(`${rootUrl}/api/0/organizations/`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!orgsRes.ok) {
    throw new Error(`Sentry organizations lookup failed (${orgsRes.status})`);
  }
  const orgs = /** @type {Array<{ slug: string, links?: { regionUrl?: string } }>} */ (
    await orgsRes.json()
  );
  const org = orgs.find((item) => item.slug === orgSlug);
  if (!org) {
    throw new Error(`Sentry organization "${orgSlug}" not found for SENTRY_AUTH_TOKEN.`);
  }
  const regionUrl = assertSentryBaseUrl(org.links?.regionUrl ?? rootUrl);

  const fetchedEvent = /** @type {Record<string, unknown>} */ (
    await pollUntil(
      `Sentry event ${eventId} in ${org.slug}/${projectSlug}`,
      async () => {
        const res = await fetch(
          `${regionUrl}/api/0/projects/${org.slug}/${projectSlug}/events/${eventId}/`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!res.ok) {
          return null;
        }
        return res.json();
      },
      45_000,
      2_000,
    )
  );

  const serializedFetched = JSON.stringify(fetchedEvent);
  for (const canary of plantedCanaries) {
    if (serializedFetched.includes(canary)) {
      throw new Error(`Sentry event arrived with unscrubbed canary: "${canary}"`);
    }
  }

  return { eventId, organization: org.slug, project: projectSlug, scrubbed: true };
}

/**
 * Executes the full local Grafana LGTM + alert webhook + Sentry end-to-end proof.
 */
async function main() {
  const startedAtIso = new Date().toISOString();
  const targetEnv = sanitizeEnvName(process.env['ATELIER_ENV'] ?? 'candidate');
  const eventsDir = resolve(
    process.env['ALERT_EVENTS_DIR'] ?? resolve(SCRIPT_DIR, '..', '..', 'events'),
  );
  const grafanaUrl = assertLoopbackUrl(
    'GRAFANA_URL',
    process.env['GRAFANA_URL'] ?? 'http://127.0.0.1:3000',
  );
  const otlpUrl = assertLoopbackUrl(
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] ?? 'http://127.0.0.1:4318',
  );
  const webhookUrl = assertLoopbackUrl(
    'ALERT_WEBHOOK_URL',
    process.env['ALERT_WEBHOOK_URL'] ?? 'http://127.0.0.1:4319',
  );
  const authHeader = `Basic ${Buffer.from(
    `${process.env['GRAFANA_USER'] ?? 'admin'}:${process.env['GRAFANA_PASSWORD'] ?? 'admin'}`,
  ).toString('base64')}`;
  const skipSentry = process.argv.includes('--local-only');
  const startStack = process.argv.includes('--up');

  if (startStack) {
    mkdirSync(eventsDir, { recursive: true });
    const composePath = resolve(SCRIPT_DIR, '..', 'compose.yml');
    execFileSync('docker', ['compose', '-f', composePath, 'up', '-d'], {
      env: buildComposeEnv(process.env),
      stdio: 'inherit',
    });
  }

  /** @type {Record<string, unknown>} */
  const report = {
    startedAt: startedAtIso,
    env: targetEnv,
    checks: {},
  };
  let hasFailure = false;

  // Poll readiness before making the first API call so `compose up -d && prove` works reliably.
  const readyTimeoutMs = resolveReadyTimeoutMs(process.env);
  const [health] = await Promise.all([
    waitForGrafanaReady(grafanaUrl, readyTimeoutMs),
    waitForWebhookReady(webhookUrl, readyTimeoutMs),
  ]);

  const dashboard =
    /** @type {{ dashboard?: { uid?: string, title?: string, panels?: unknown[] } }} */ (
      await grafanaGet(grafanaUrl, authHeader, '/api/dashboards/uid/clinic-overview')
    );
  const alertRules = /** @type {Array<{ uid: string, title: string }>} */ (
    await grafanaGet(grafanaUrl, authHeader, '/api/v1/provisioning/alert-rules')
  );
  const contactPoints = /** @type {Array<{ name: string, type: string }>} */ (
    await grafanaGet(grafanaUrl, authHeader, '/api/v1/provisioning/contact-points')
  );

  report['checks'] = {
    grafanaHealth: health,
    provisionedDashboard: {
      uid: dashboard.dashboard?.uid ?? null,
      title: dashboard.dashboard?.title ?? null,
      panelCount: dashboard.dashboard?.panels?.length ?? 0,
    },
    provisionedAlerts: alertRules.map((rule) => ({ uid: rule.uid, title: rule.title })),
    provisionedContactPoints: contactPoints.map((cp) => ({ name: cp.name, type: cp.type })),
  };

  const { prometheusUid, tempoUid } = await discoverDatasources(grafanaUrl, authHeader);

  const traceProof = await proveTrace(otlpUrl, grafanaUrl, authHeader, tempoUid, targetEnv);
  /** @type {Record<string, unknown>} */ (report['checks'])['trace'] = {
    status: 'green',
    ...traceProof,
  };

  const metricProof = await proveMetrics(otlpUrl, grafanaUrl, authHeader, prometheusUid, targetEnv);
  /** @type {Record<string, unknown>} */ (report['checks'])['metrics'] = {
    status: 'green',
    ...metricProof,
  };

  const alertProof = await proveAlertFired(eventsDir, targetEnv, startedAtIso);
  /** @type {Record<string, unknown>} */ (report['checks'])['alertFired'] = {
    status: 'green',
    ...alertProof,
  };

  if (skipSentry) {
    /** @type {Record<string, unknown>} */ (report['checks'])['sentry'] = {
      status: 'skipped',
      reason: '--local-only flag passed',
    };
  } else {
    try {
      const sentryProof = await proveSentry(targetEnv);
      /** @type {Record<string, unknown>} */ (report['checks'])['sentry'] = {
        status: 'green',
        ...sentryProof,
      };
    } catch (error) {
      hasFailure = true;
      /** @type {Record<string, unknown>} */ (report['checks'])['sentry'] = {
        status: 'red',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  console.log(JSON.stringify(report, null, 2));
  if (hasFailure) {
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
