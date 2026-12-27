// @ts-check
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as alertWebhook from './alert-webhook.mjs';
import * as proveTelemetry from './prove-telemetry.mjs';
import * as setupSentry from './setup-sentry.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const TELEMETRY_DIR = resolve(SCRIPT_DIR, '..');
const DEFAULT_EVENTS_SCHEMA = resolve(TELEMETRY_DIR, '..', 'events', 'schema.json');

/**
 * Validates an event record against the JSON Schema loaded from `platform/events/schema.json`
 * (or `ATELIER_EVENTS_SCHEMA`).
 * @param {Record<string, unknown>} record Event object to validate.
 * @param {Record<string, unknown>} schema Parsed JSON schema object.
 */
function assertMatchesEventsSchema(record, schema) {
  const properties = /** @type {Record<string, Record<string, unknown>>} */ (schema['properties']);
  const required = /** @type {string[]} */ (schema['required'] ?? []);

  for (const key of required) {
    assert.equal(key in record, true, `Schema violation: missing required field "${key}"`);
  }
  if (schema['additionalProperties'] === false) {
    for (const key of Object.keys(record)) {
      assert.equal(key in properties, true, `Schema violation: unexpected field "${key}"`);
    }
  }

  for (const [key, propSchema] of Object.entries(properties)) {
    if (!(key in record)) {
      continue;
    }
    const val = record[key];
    if ('const' in propSchema) {
      assert.equal(
        val,
        propSchema['const'],
        `Schema violation: "${key}" must equal ${String(propSchema['const'])}`,
      );
    }
    if (Array.isArray(propSchema['enum'])) {
      assert.equal(
        propSchema['enum'].includes(val),
        true,
        `Schema violation: "${key}" value "${String(val)}" not in enum`,
      );
    }
    if ('type' in propSchema) {
      const types = Array.isArray(propSchema['type']) ? propSchema['type'] : [propSchema['type']];
      const actualType = val === null ? 'null' : Array.isArray(val) ? 'array' : typeof val;
      assert.equal(
        types.includes(actualType),
        true,
        `Schema violation: "${key}" expected ${types.join('|')}, got ${actualType}`,
      );
    }
    if (typeof val === 'string') {
      if (typeof propSchema['minLength'] === 'number') {
        assert.ok(val.length >= propSchema['minLength'], `Schema violation: "${key}" too short`);
      }
      if (typeof propSchema['pattern'] === 'string') {
        assert.match(val, new RegExp(propSchema['pattern']));
      }
      if (propSchema['format'] === 'date-time') {
        assert.equal(
          Number.isNaN(Date.parse(val)),
          false,
          `Schema violation: "${key}" invalid date-time`,
        );
      }
    }
    if (Array.isArray(val) && propSchema['items'] && typeof propSchema['items'] === 'object') {
      const itemSchema = /** @type {Record<string, unknown>} */ (propSchema['items']);
      for (const item of val) {
        if (itemSchema['type'] === 'string') {
          assert.equal(typeof item, 'string');
          if (typeof itemSchema['minLength'] === 'number') {
            assert.ok(String(item).length >= itemSchema['minLength']);
          }
        }
      }
    }
  }
}

describe('COR-141 alert.fired event contract, file schema validation & webhook dedupe (items 3, 8, 9)', () => {
  it('validates emitted alert.fired events against the loaded events schema file (ATELIER_EVENTS_SCHEMA)', () => {
    const schemaPath = process.env['ATELIER_EVENTS_SCHEMA'] ?? DEFAULT_EVENTS_SCHEMA;
    const sampleAlert = {
      status: 'firing',
      labels: {
        alertname: 'patient_search_p95_high',
        env: 'Candidate_1',
        requirement_id: 'CLN-1.2',
        metric: 'patient_search_seconds',
        service: 'consultorio',
        severity: 'warning',
      },
      annotations: {
        title: 'Patient search p95 > 0.3 s over 15 min',
        summary: 'SLO breach on CLN-1.2',
      },
      values: { A: 0.975, B: 0.975, C: 1 },
      fingerprint: 'fp-123',
      startsAt: '2026-12-27T00:15:00Z',
      dashboardURL: 'http://localhost:3000/d/clinic-overview',
      generatorURL: 'http://localhost:3000/alerting/grafana/clinic-patient-search-p95/view',
    };

    const withoutDigest = alertWebhook.buildAlertEvent(sampleAlert, 'candidate', '');
    assert.equal(withoutDigest.env, 'candidate-1');
    assert.equal(withoutDigest.event['v'], 1);
    assert.match(String(withoutDigest.event['id']), /^evt_[0-9a-f-]{36}$/);
    assert.equal(withoutDigest.event['kind'], 'alert.fired');
    assert.equal(withoutDigest.event['digest'], null);
    assert.equal('detail' in withoutDigest.event, false);

    const withDigest = alertWebhook.buildAlertEvent(
      sampleAlert,
      'candidate',
      'clinic@sha256:deadbeef',
    );
    assert.equal(withDigest.event['digest'], 'clinic@sha256:deadbeef');

    if (process.env['ATELIER_EVENTS_SCHEMA']) {
      assert.equal(
        existsSync(schemaPath),
        true,
        `ATELIER_EVENTS_SCHEMA does not exist: ${schemaPath}`,
      );
    }
    if (existsSync(schemaPath)) {
      const schema = /** @type {Record<string, unknown>} */ (
        JSON.parse(readFileSync(schemaPath, 'utf8'))
      );
      assertMatchesEventsSchema(withoutDigest.event, schema);
      assertMatchesEventsSchema(withDigest.event, schema);
    }
  });

  it('deduplicates repeated webhook deliveries sharing (fingerprint, startsAt)', async () => {
    const tempEvents = mkdtempSync(join(tmpdir(), 'atelier-events-'));
    const server = alertWebhook.createWebhookServer({
      eventsDir: tempEvents,
      defaultEnv: 'candidate',
      defaultDigest: null,
    });

    await new Promise((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        resolveListen(undefined);
      });
    });

    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const url = `http://127.0.0.1:${addr.port}/webhook`;
      const makePayload = (/** @type {string} */ startsAt) => ({
        status: 'firing',
        alerts: [
          {
            status: 'firing',
            fingerprint: 'fp-dup-1',
            startsAt,
            labels: {
              alertname: 'patient_search_p95_high',
              env: 'candidate',
              requirement_id: 'CLN-1.2',
              metric: 'patient_search_seconds',
            },
            annotations: { title: 'p95 high', summary: 'p95 > 0.3s' },
          },
        ],
      });

      assert.equal(
        (
          await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(makePayload('2026-12-27T01:00:00Z')),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(makePayload('2026-12-27T01:00:00Z')),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(makePayload('2026-12-27T02:00:00Z')),
          })
        ).status,
        200,
      );

      const lines = readFileSync(join(tempEvents, 'candidate.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean);
      assert.equal(lines.length, 2);
    } finally {
      await new Promise((resolveClose) => {
        server.close(() => {
          resolveClose(undefined);
        });
      });
      rmSync(tempEvents, { recursive: true, force: true });
    }
  });
});

describe('Loopback URL guard, redirect rejection, compose UID/GID, readiness, and alert matcher', () => {
  it('accepts loopback URLs and refuses non-loopback hosts', () => {
    assert.equal(
      proveTelemetry.assertLoopbackUrl('GRAFANA_URL', 'http://127.0.0.1:3000/'),
      'http://127.0.0.1:3000',
    );
    assert.equal(
      proveTelemetry.assertLoopbackUrl('GRAFANA_URL', 'http://localhost:3000'),
      'http://localhost:3000',
    );
    assert.equal(
      proveTelemetry.assertLoopbackUrl('GRAFANA_URL', 'http://[::1]:3000'),
      'http://[::1]:3000',
    );
    for (const bad of [
      'http://example.com:3000',
      'https://10.0.0.5:4318',
      'http://0.0.0.0:3000',
      'http://localhost.evil.com:3000',
      'file:///etc/passwd',
    ]) {
      assert.throws(() => proveTelemetry.assertLoopbackUrl('GRAFANA_URL', bad), /loopback/i);
    }
  });

  it('rejects HTTP redirects on local fetches (redirect: manual) instead of following to another host', async () => {
    assert.equal(
      typeof proveTelemetry['fetchLocal'],
      'function',
      'prove-telemetry.mjs must export fetchLocal with redirect: manual',
    );
    const server = createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://example.com/steal' });
      res.end();
    });
    await new Promise((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        resolveListen(undefined);
      });
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const fetchLocal = /** @type {(url: string, init?: RequestInit) => Promise<Response>} */ (
        proveTelemetry['fetchLocal']
      );
      await assert.rejects(
        () => fetchLocal(`http://127.0.0.1:${addr.port}/api/health`),
        /redirect/i,
      );
    } finally {
      await new Promise((resolveClose) => {
        server.close(() => {
          resolveClose(undefined);
        });
      });
    }
  });

  it('builds compose env with the real host UID and GID instead of a hardcoded 1000 default', () => {
    assert.equal(
      typeof proveTelemetry['buildComposeEnv'],
      'function',
      'prove-telemetry.mjs must export buildComposeEnv passing real uid/gid',
    );
    const buildComposeEnv =
      /** @type {(baseEnv?: NodeJS.ProcessEnv, uid?: number, gid?: number) => NodeJS.ProcessEnv} */ (
        proveTelemetry['buildComposeEnv']
      );
    const custom = buildComposeEnv({}, 2042, 2099);
    assert.equal(custom['UID'], '2042');
    assert.equal(custom['GID'], '2099');

    if (typeof process.getuid === 'function' && typeof process.getgid === 'function') {
      const hostEnv = buildComposeEnv({});
      assert.equal(hostEnv['UID'], String(process.getuid()));
      assert.equal(hostEnv['GID'], String(process.getgid()));
    }
  });

  it('polls Grafana /api/health until ready before failing', async () => {
    let attempts = 0;
    const server = createServer((_req, res) => {
      attempts += 1;
      if (attempts < 3) {
        res.writeHead(503);
        res.end('starting');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ database: 'ok', version: '13.4.0' }));
    });
    await new Promise((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        resolveListen(undefined);
      });
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const health = await proveTelemetry.waitForGrafanaReady(
        `http://127.0.0.1:${addr.port}`,
        5_000,
        50,
      );
      assert.equal(health['database'], 'ok');
      assert.equal(attempts, 3);
    } finally {
      await new Promise((resolveClose) => {
        server.close(() => {
          resolveClose(undefined);
        });
      });
    }
  });

  it('defaults readiness timeout to 300s and honors TELEMETRY_READY_TIMEOUT_S', () => {
    assert.equal(
      typeof proveTelemetry['resolveReadyTimeoutMs'],
      'function',
      'prove-telemetry.mjs must export resolveReadyTimeoutMs',
    );
    const resolveReadyTimeoutMs = /** @type {(env?: NodeJS.ProcessEnv) => number} */ (
      proveTelemetry['resolveReadyTimeoutMs']
    );
    assert.equal(resolveReadyTimeoutMs({}), 300_000);
    assert.equal(resolveReadyTimeoutMs({ TELEMETRY_READY_TIMEOUT_S: '420' }), 420_000);
    assert.equal(resolveReadyTimeoutMs({ TELEMETRY_READY_TIMEOUT_S: ' 90 ' }), 90_000);
    for (const bad of ['0', '-10', 'abc', '12.5']) {
      assert.throws(
        () => resolveReadyTimeoutMs({ TELEMETRY_READY_TIMEOUT_S: bad }),
        /TELEMETRY_READY_TIMEOUT_S/i,
      );
    }
  });

  it('reports container health status and last 20 Grafana log lines (scrubbed of secrets) on readiness timeout', async () => {
    assert.equal(
      typeof proveTelemetry['formatReadinessDiagnostics'],
      'function',
      'prove-telemetry.mjs must export formatReadinessDiagnostics',
    );
    const formatReadinessDiagnostics =
      /** @type {(healthOutput: string, grafanaLogs: string) => string} */ (
        proveTelemetry['formatReadinessDiagnostics']
      );

    const sampleLogs = Array.from({ length: 25 }, (_, idx) =>
      idx === 23
        ? 'line 24 Authorization: Bearer SECRET_TOKEN_12345 SENTRY_AUTH_TOKEN=sntrys_SECRET https://pubsecret@o1.ingest.sentry.io/42'
        : `grafana log line ${idx + 1}`,
    ).join('\n');
    const formatted = formatReadinessDiagnostics(
      'otel-lgtm\tstarting\tstarting\nalert-webhook\trunning\thealthy',
      sampleLogs,
    );
    assert.equal(formatted.includes('otel-lgtm'), true);
    assert.equal(formatted.includes('alert-webhook'), true);
    assert.equal(formatted.includes('grafana log line 25'), true);
    assert.equal(formatted.includes('grafana log line 6'), true);
    assert.equal(
      formatted.includes('grafana log line 5'),
      false,
      'must keep only last 20 log lines',
    );
    assert.equal(formatted.includes('SECRET_TOKEN_12345'), false, 'must redact Bearer tokens');
    assert.equal(formatted.includes('sntrys_SECRET'), false, 'must redact Sentry tokens');
    assert.equal(formatted.includes('pubsecret'), false, 'must redact DSN credentials');

    const server = createServer((_req, res) => {
      res.writeHead(503);
      res.end('still migrating');
    });
    await new Promise((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        resolveListen(undefined);
      });
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      /** @type {string[]} */
      const printed = [];
      const waitFn =
        /** @type {(url: string, timeoutMs?: number, intervalMs?: number, opts?: { collectDiagnostics?: () => string, log?: (msg: string) => void }) => Promise<Record<string, unknown>>} */ (
          proveTelemetry.waitForGrafanaReady
        );
      await assert.rejects(
        () =>
          waitFn(`http://127.0.0.1:${addr.port}`, 120, 30, {
            collectDiagnostics: () =>
              formatReadinessDiagnostics('otel-lgtm\tstarting', 'grafana boot line 1'),
            log: (msg) => {
              printed.push(msg);
            },
          }),
        /Timed out waiting for Grafana \/api\/health/,
      );
      assert.equal(printed.length, 1);
      assert.equal(printed[0]?.includes('otel-lgtm\tstarting'), true);
      assert.equal(printed[0]?.includes('grafana boot line 1'), true);
    } finally {
      await new Promise((resolveClose) => {
        server.close(() => {
          resolveClose(undefined);
        });
      });
    }
  });

  it('matches alert.fired only when alert name and payload match expectations', () => {
    const baseOpts = {
      startedAtIso: '2026-12-27T00:00:00.000Z',
      env: 'candidate',
      expectedAlert: 'patient_search_p95_high',
      expectedRequirement: 'CLN-1.2',
    };

    assert.equal(
      proveTelemetry.matchesExpectedAlertEvent(
        {
          v: 1,
          id: 'evt_11111111-1111-1111-1111-111111111111',
          kind: 'alert.fired',
          time: '2026-12-27T00:01:00.000Z',
          env: 'candidate',
          digest: null,
          requirements: ['CLN-1.2'],
          payload: {
            alert: 'patient_search_p95_high',
            metric: 'patient_search_seconds',
            status: 'firing',
          },
        },
        baseOpts,
      ),
      true,
    );

    assert.equal(
      proveTelemetry.matchesExpectedAlertEvent(
        {
          v: 1,
          id: 'evt_22222222-2222-2222-2222-222222222222',
          kind: 'alert.fired',
          time: '2026-12-27T00:01:00.000Z',
          env: 'candidate',
          digest: null,
          requirements: ['CLN-2.1'],
          payload: {
            alert: 'booking_conflicts_high',
            metric: 'appointments_booked_total',
            status: 'firing',
          },
        },
        baseOpts,
      ),
      false,
    );
  });

  it('includes CLN-1.5 consents_withdrawn_total and CLN-3.1 logins_total in synthetic proof payload', () => {
    const payload = proveTelemetry.buildClinicMetricsPayload('1000', '2000', 2);
    const json = JSON.stringify(payload);
    assert.equal(json.includes('consents_withdrawn_total'), true);
    assert.equal(json.includes('logins_total'), true);
  });
});

describe('setup-sentry.mjs CI event allowlist and URL/org hardening (item 7)', () => {
  it('runs only outside CI or on workflow_dispatch and refuses pull_request_target and every other CI event', () => {
    const base = {
      SENTRY_AUTH_TOKEN: 'tok',
      SENTRY_ORG: 'corado-mx',
      SENTRY_TEAM: 'corado-mx',
    };

    // Outside CI: allowed.
    const localOk = setupSentry.resolveSetupConfig(base);
    assert.equal(localOk.orgSlug, 'corado-mx');
    assert.equal(localOk.teamSlug, 'corado-mx');

    // CI + workflow_dispatch: allowed.
    const dispatchOk = setupSentry.resolveSetupConfig({
      ...base,
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
    });
    assert.equal(dispatchOk.orgSlug, 'corado-mx');

    // Every other CI event (including pull_request, pull_request_target, push, schedule, unset): refused.
    for (const badEnv of [
      { ...base, GITHUB_EVENT_NAME: 'pull_request' },
      { ...base, GITHUB_EVENT_NAME: 'pull_request_target' },
      { ...base, GITHUB_EVENT_NAME: 'push' },
      { ...base, GITHUB_EVENT_NAME: 'schedule' },
      { ...base, GITHUB_EVENT_NAME: 'issue_comment' },
      { ...base, CI: 'true' },
      { ...base, GITHUB_ACTIONS: 'true' },
    ]) {
      assert.throws(() => setupSentry.resolveSetupConfig(badEnv), /workflow_dispatch|CI/i);
    }

    assert.equal(setupSentry.assertSentryBaseUrl('https://sentry.io'), 'https://sentry.io');
    assert.equal(setupSentry.assertSentryBaseUrl('https://us.sentry.io/'), 'https://us.sentry.io');
    assert.throws(() => setupSentry.assertSentryBaseUrl('http://sentry.io'), /https/i);
    assert.throws(() => setupSentry.assertSentryBaseUrl('https://evil.example'), /sentry\.io/i);

    assert.equal(setupSentry.SERVER_SIDE_SCRUB_SETTINGS.dataScrubber, true);
    assert.equal(setupSentry.SERVER_SIDE_SCRUB_SETTINGS.dataScrubberDefaults, true);
    assert.equal(setupSentry.SERVER_SIDE_SCRUB_SETTINGS.scrubIPAddresses, true);
    for (const field of ['name', 'phone', 'email', 'note', 'consent', 'curp', 'diagnosis']) {
      assert.equal(setupSentry.SERVER_SIDE_SCRUB_SETTINGS.sensitiveFields.includes(field), true);
    }
  });
});

describe('Provisioned configs, compose, and dashboard checks', () => {
  it('dashboard includes consents_withdrawn_total (CLN-1.5) and logins_total (CLN-3.1)', () => {
    const raw = readFileSync(
      resolve(TELEMETRY_DIR, 'grafana', 'dashboards', 'clinic-overview.json'),
      'utf8',
    );
    assert.equal(raw.includes('consents_withdrawn_total'), true);
    assert.equal(raw.includes('logins_total'), true);
  });

  it('alert rules use execErrState: Error', () => {
    const raw = readFileSync(
      resolve(TELEMETRY_DIR, 'grafana', 'provisioning', 'alerting', 'rules.yaml'),
      'utf8',
    );
    assert.equal(raw.includes('execErrState: Alerting'), false);
    assert.equal(raw.includes('execErrState: Error'), true);
  });

  it('compose.yml runs webhook as host user, passes ATELIER_RELEASE_DIGEST, and healthchecks Grafana', () => {
    const raw = readFileSync(resolve(TELEMETRY_DIR, 'compose.yml'), 'utf8');
    assert.match(raw, /user:\s*['"]?\$\{UID:-1000\}:\$\{GID:-1000\}['"]?/);
    assert.equal(raw.includes('ATELIER_RELEASE_DIGEST'), true);
    assert.equal(raw.includes('/api/health'), true);
  });

  it('platform/telemetry/package.json is a private package with test and typecheck scripts', () => {
    const pkg = /** @type {Record<string, unknown>} */ (
      JSON.parse(readFileSync(resolve(TELEMETRY_DIR, 'package.json'), 'utf8'))
    );
    assert.equal(pkg['private'], true);
    const scripts = /** @type {Record<string, string>} */ (pkg['scripts']);
    assert.equal(typeof scripts['test'], 'string');
    assert.equal(typeof scripts['typecheck'], 'string');
  });
});
