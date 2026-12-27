#!/usr/bin/env node
// @ts-check
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_EVENTS_DIR = resolve(SCRIPT_DIR, '..', '..', 'events');
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Normalizes an environment name to match COR-141's `/^[a-z][a-z0-9-]*$/` convention.
 * @param {string} raw Raw environment string.
 * @returns {string} Sanitized environment name.
 */
export function sanitizeEnvName(raw) {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return /^[a-z][a-z0-9-]*$/.test(cleaned) ? cleaned : 'candidate';
}

/**
 * Normalizes a release digest string; returns `null` when unknown or blank.
 * @param {string | null | undefined} raw Candidate digest value.
 * @returns {string | null} Trimmed digest or `null`.
 */
function normalizeDigest(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unknown') {
    return null;
  }
  return trimmed;
}

/**
 * Extracts requirement IDs from Grafana alert labels (`requirement_ids` or `requirement_id`).
 * @param {Record<string, string>} labels Alert labels map.
 * @returns {string[]} Non-empty requirement ID list (or empty array if unlabeled).
 */
function extractRequirements(labels) {
  const raw = labels['requirement_ids'] ?? labels['requirement_id'] ?? '';
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/**
 * Builds the deduplication key for a firing alert using `(env, fingerprint, startsAt)`.
 * @param {string} env Target environment name.
 * @param {string | null} fingerprint Alert fingerprint.
 * @param {string | null} startsAt Alert firing start timestamp.
 * @returns {string | null} Deduplication key, or `null` when either field is absent.
 */
function makeDedupeKey(env, fingerprint, startsAt) {
  if (!fingerprint || !startsAt) {
    return null;
  }
  return `${env}|${fingerprint}|${startsAt}`;
}

/**
 * Converts a single firing Grafana alert object into a COR-141 `PlatformEvent` (`alert.fired`, `v: 1`).
 * @param {Record<string, unknown>} alert Individual alert entry from Grafana's webhook body.
 * @param {string} fallbackEnv Default environment name if the alert has no `env` label.
 * @param {string | null} [fallbackDigest] Default release digest when the alert carries no digest label.
 * @returns {{ env: string, event: Record<string, unknown>, dedupeKey: string | null }} Target env, event, and dedupe key.
 */
export function buildAlertEvent(
  alert,
  fallbackEnv,
  fallbackDigest = normalizeDigest(process.env['ATELIER_RELEASE_DIGEST']),
) {
  const labels =
    alert['labels'] && typeof alert['labels'] === 'object'
      ? /** @type {Record<string, string>} */ (alert['labels'])
      : {};
  const annotations =
    alert['annotations'] && typeof alert['annotations'] === 'object'
      ? /** @type {Record<string, string>} */ (alert['annotations'])
      : {};
  const env = sanitizeEnvName(labels['env'] ?? fallbackEnv);
  const digest =
    normalizeDigest(labels['release_digest']) ??
    normalizeDigest(labels['digest']) ??
    normalizeDigest(fallbackDigest);
  const requirements = extractRequirements(labels);
  const fingerprint = typeof alert['fingerprint'] === 'string' ? alert['fingerprint'] : null;
  const startsAt = typeof alert['startsAt'] === 'string' ? alert['startsAt'] : null;

  const event = {
    v: 1,
    id: `evt_${randomUUID()}`,
    kind: 'alert.fired',
    time: new Date().toISOString(),
    env,
    digest,
    requirements,
    payload: {
      service: labels['service'] ?? 'consultorio',
      alert: labels['alertname'] ?? 'unknown',
      title: annotations['title'] ?? annotations['summary'] ?? labels['alertname'] ?? 'Alert fired',
      metric: labels['metric'] ?? null,
      severity: labels['severity'] ?? 'warning',
      status: 'firing',
      summary: annotations['summary'] ?? annotations['description'] ?? '',
      values: alert['values'] ?? {},
      fingerprint,
      starts_at: startsAt,
      dashboard_url: typeof alert['dashboardURL'] === 'string' ? alert['dashboardURL'] : null,
      generator_url: typeof alert['generatorURL'] === 'string' ? alert['generatorURL'] : null,
    },
  };
  return { env, event, dedupeKey: makeDedupeKey(env, fingerprint, startsAt) };
}

/**
 * Loads existing `(env, fingerprint, starts_at)` keys from `<eventsDir>/<env>.jsonl` so restarts
 * and `repeat_interval` notifications never write duplicate `alert.fired` records.
 * @param {string} eventsDir Directory containing per-env JSONL files.
 * @param {string} env Environment name.
 * @param {Set<string>} seenKeys Shared deduplication key set.
 */
function seedSeenKeysFromDisk(eventsDir, env, seenKeys) {
  const filePath = resolve(eventsDir, `${env}.jsonl`);
  if (!existsSync(filePath)) {
    return;
  }
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    try {
      const parsed = /** @type {Record<string, unknown>} */ (JSON.parse(line));
      if (parsed['kind'] !== 'alert.fired') {
        continue;
      }
      const payload =
        parsed['payload'] && typeof parsed['payload'] === 'object'
          ? /** @type {Record<string, unknown>} */ (parsed['payload'])
          : null;
      const fp =
        payload && typeof payload['fingerprint'] === 'string' ? payload['fingerprint'] : null;
      const startsAt =
        payload && typeof payload['starts_at'] === 'string' ? payload['starts_at'] : null;
      const key = makeDedupeKey(env, fp, startsAt);
      if (key) {
        seenKeys.add(key);
      }
    } catch {
      // Ignore malformed lines from external writers while seeding dedupe state.
    }
  }
}

/**
 * Appends a single JSON line to `<eventsDir>/<env>.jsonl`.
 * @param {string} eventsDir Directory containing per-env JSONL files.
 * @param {string} env Environment name.
 * @param {Record<string, unknown>} event Event object to serialize.
 * @returns {string} Path to the written JSONL file.
 */
function appendEventLine(eventsDir, env, event) {
  mkdirSync(eventsDir, { recursive: true });
  const targetPath = resolve(eventsDir, `${env}.jsonl`);
  appendFileSync(targetPath, `${JSON.stringify(event)}\n`, 'utf8');
  return targetPath;
}

/**
 * Reads an HTTP request body up to MAX_BODY_BYTES.
 * @param {import('node:http').IncomingMessage} req Incoming HTTP request.
 * @returns {Promise<string>} UTF-8 request body.
 */
function readBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      resolveBody(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', rejectBody);
  });
}

/**
 * Writes a JSON response with status code.
 * @param {import('node:http').ServerResponse} res HTTP response object.
 * @param {number} statusCode HTTP status code.
 * @param {Record<string, unknown>} payload JSON response body.
 */
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Creates the HTTP webhook server that appends deduplicated `alert.fired` lines to
 * `<eventsDir>/<env>.jsonl`.
 * @param {{ eventsDir?: string, defaultEnv?: string, defaultDigest?: string | null }} [options] Optional server overrides.
 * @returns {import('node:http').Server} Configured Node HTTP server (not yet listening).
 */
export function createWebhookServer(options = {}) {
  const eventsDir = resolve(
    options.eventsDir ?? process.env['ALERT_EVENTS_DIR'] ?? DEFAULT_EVENTS_DIR,
  );
  const defaultEnv = sanitizeEnvName(
    options.defaultEnv ?? process.env['ATELIER_ENV'] ?? 'candidate',
  );
  const defaultDigest =
    options.defaultDigest !== undefined
      ? normalizeDigest(options.defaultDigest)
      : normalizeDigest(process.env['ATELIER_RELEASE_DIGEST']);
  /** @type {Set<string>} */
  const seenKeys = new Set();
  /** @type {Set<string>} */
  const loadedEnvs = new Set();

  return createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);

    if (req.method === 'GET' && (reqUrl.pathname === '/healthz' || reqUrl.pathname === '/up')) {
      sendJson(res, 200, { ok: true, eventsDir, defaultEnv });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/webhook') {
      try {
        const rawBody = await readBody(req);
        const parsed = /** @type {Record<string, unknown>} */ (JSON.parse(rawBody || '{}'));
        const queryEnv = reqUrl.searchParams.get('env');
        const fallbackEnv = queryEnv ? sanitizeEnvName(queryEnv) : defaultEnv;
        const alerts = Array.isArray(parsed['alerts']) ? parsed['alerts'] : [];
        const topStatus = typeof parsed['status'] === 'string' ? parsed['status'] : '';

        let written = 0;
        let deduped = 0;
        /** @type {string[]} */
        const files = [];
        for (const item of alerts) {
          if (!item || typeof item !== 'object') {
            continue;
          }
          const record = /** @type {Record<string, unknown>} */ (item);
          const itemStatus = typeof record['status'] === 'string' ? record['status'] : topStatus;
          if (itemStatus !== 'firing') {
            continue;
          }
          const { env, event, dedupeKey } = buildAlertEvent(record, fallbackEnv, defaultDigest);
          if (!loadedEnvs.has(env)) {
            seedSeenKeysFromDisk(eventsDir, env, seenKeys);
            loadedEnvs.add(env);
          }
          if (dedupeKey && seenKeys.has(dedupeKey)) {
            deduped += 1;
            continue;
          }
          const filePath = appendEventLine(eventsDir, env, event);
          if (dedupeKey) {
            seenKeys.add(dedupeKey);
          }
          written += 1;
          if (!files.includes(filePath)) {
            files.push(filePath);
          }
        }

        sendJson(res, 200, { ok: true, written, deduped, files });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Invalid webhook payload';
        sendJson(res, 400, { ok: false, error: message });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env['ALERT_WEBHOOK_HOST'] ?? '127.0.0.1';
  const port = Number(process.env['ALERT_WEBHOOK_PORT'] ?? '4319');
  const eventsDir = resolve(process.env['ALERT_EVENTS_DIR'] ?? DEFAULT_EVENTS_DIR);
  const defaultEnv = sanitizeEnvName(process.env['ATELIER_ENV'] ?? 'candidate');
  const server = createWebhookServer({ eventsDir, defaultEnv });
  server.listen(port, host, () => {
    console.log(
      JSON.stringify({
        event: 'alert_webhook.listening',
        host,
        port,
        eventsDir,
        defaultEnv,
      }),
    );
  });
}
