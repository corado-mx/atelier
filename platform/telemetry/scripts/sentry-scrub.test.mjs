// @ts-check
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import {
  ALLOWED_HEADERS,
  SEND_DEFAULT_PII,
  beforeBreadcrumbScrub,
  beforeSendScrub,
  normalizeKnownRoute,
  parseSentryDsn,
  prepareScrubbedEnvelope,
} from './sentry-scrub.mjs';

const NOW_SECONDS = Math.floor(Date.now() / 1000);
const VALID_UUID_REQUEST_ID = '55123456-7890-4abc-8def-0123456789ab';
const VALID_HEX32_REQUEST_ID = '5512345678904abc8def0123456789ab';

const BASE64_PHONE_UNPADDED = Buffer.from('+525512345678').toString('base64').replace(/=+$/, '');
const BASE64_EMAIL_UNPADDED = Buffer.from('juan.perez@clinica.mx')
  .toString('base64')
  .replace(/=+$/, '');

/** Format-valid personal/clinical canaries planted in every kept field; none may reach the wire. */
const FORMAT_VALID_CANARIES = {
  serviceSlug: 'maria-lopez',
  operationSlug: 'vih-positivo',
  exceptionType: 'JuanPerezError',
  phoneSlug: 'tel_55_1234_5678',
  juanperezSlug: 'juanperez',
  juanperezHost: 'juanperez.example.com',
  base64Phone: BASE64_PHONE_UNPADDED,
  base64Email: BASE64_EMAIL_UNPADDED,
  envFree: 'maria-env',
  loggerFree: 'maria.lopez.logger',
  componentFree: 'paciente-maria',
  releaseBad: 'maria-lopez@1.0.0',
  serverName: 'clinic-maria-lopez.local',
  distVal: 'dist-maria-01',
  fingerprintVal: 'fp-maria-lopez',
  sdkIntegration: 'MariaIntegration',
  sdkNameBad: 'sentry.maria-lopez',
  osNameBad: 'MariaOS',
  runtimeNameBad: 'maria-rt',
  hostHeader: 'maria-clinic.local',
  userAgentHeader: 'maria-agent/1.0.0',
  tracestateHeader: 'maria=lopez',
  contentLengthVal: '774499',
  requestIdNonUuid: 'req-maria-lopez',
  acceptBad: 'application/vnd.maria-lopez',
  contentTypeBad: 'application/vnd.vih-positivo',
  unknownRoute: '/pacientes/maria-lopez/secreto',
  frameFilenameBad: 'vendor/maria-lopez.rs',
  frameFunctionBad: 'maria_lopez::read_notes',
  crumbCategoryBad: 'maria-category',
  crumbReasonBad: 'vih_positivo',
  spanOpBad: 'maria.op',
  freeNumericExtra: '98765',
  staleTimestamp: '1700000000',
  userEmail: 'maria.lopez@clinica.mx',
  messageVal: 'Maria Lopez diagnosticada',
  logentryVal: 'Logentry Maria Lopez',
  exceptionVal: 'Exception Maria Lopez',
  frameVarVal: 'local_maria_lopez',
  breadcrumbMsg: 'Breadcrumb Maria Lopez',
  spanDesc: 'SELECT * FROM pacientes WHERE nombre = Maria',
  curpVal: 'XXXX800101HDFRRR09',
  unicodeEmail: 'josé.pérez@clínica-probe.mx',
  percentEmail: 'juan.perez%40clinica-probe.mx',
};

/**
 * Builds a probe event with format-valid personal/clinical canaries planted in every kept field.
 * @returns {Record<string, unknown>} Unscrubbed probe event.
 */
function sampleClosedSetLeakProbe() {
  return {
    event_id: '0123456789abcdef0123456789abcdef',
    timestamp: NOW_SECONDS,
    start_timestamp: 1_700_000_000, // stale (>1 day old), must be dropped
    platform: 'rust',
    level: 'error',
    environment: FORMAT_VALID_CANARIES.juanperezSlug,
    logger: FORMAT_VALID_CANARIES.loggerFree,
    release: FORMAT_VALID_CANARIES.releaseBad,
    server_name: FORMAT_VALID_CANARIES.juanperezHost,
    dist: FORMAT_VALID_CANARIES.distVal,
    fingerprint: [
      FORMAT_VALID_CANARIES.juanperezSlug,
      FORMAT_VALID_CANARIES.fingerprintVal,
      '{{ default }}',
    ],
    sdk: {
      name: FORMAT_VALID_CANARIES.sdkNameBad,
      version: '0.49.0',
      integrations: [FORMAT_VALID_CANARIES.sdkIntegration],
    },
    transaction: `GET ${FORMAT_VALID_CANARIES.unknownRoute}`,
    message: { formatted: FORMAT_VALID_CANARIES.messageVal },
    logentry: {
      message: FORMAT_VALID_CANARIES.logentryVal,
      params: [FORMAT_VALID_CANARIES.curpVal],
    },
    exception: {
      values: [
        {
          type: FORMAT_VALID_CANARIES.exceptionType,
          value: FORMAT_VALID_CANARIES.exceptionVal,
          module: FORMAT_VALID_CANARIES.serviceSlug,
          stacktrace: {
            frames: [
              {
                filename: FORMAT_VALID_CANARIES.frameFilenameBad,
                function: FORMAT_VALID_CANARIES.frameFunctionBad,
                lineno: 42,
                in_app: true,
                vars: { patient: FORMAT_VALID_CANARIES.frameVarVal },
              },
              {
                filename: 'src/patients.rs',
                function: FORMAT_VALID_CANARIES.exceptionType,
                lineno: 43,
              },
              {
                filename: 'src/patients.rs',
                function: FORMAT_VALID_CANARIES.base64Phone,
                lineno: 44,
              },
              {
                filename: 'src/patients.rs',
                function: FORMAT_VALID_CANARIES.base64Email,
                lineno: 45,
              },
            ],
          },
        },
        {
          type: FORMAT_VALID_CANARIES.base64Phone,
          value: 'b64 phone exception',
        },
        {
          type: FORMAT_VALID_CANARIES.base64Email,
          value: 'b64 email exception',
        },
      ],
    },
    user: {
      id: 'user-1',
      email: FORMAT_VALID_CANARIES.userEmail,
    },
    request: {
      method: 'POST',
      url: `https://clinic.local${FORMAT_VALID_CANARIES.unknownRoute}?q=${FORMAT_VALID_CANARIES.phoneSlug}`,
      query_string: `q=${FORMAT_VALID_CANARIES.phoneSlug}`,
      cookies: 'session=secret',
      data: { diagnosis: FORMAT_VALID_CANARIES.operationSlug },
      headers: {
        Host: FORMAT_VALID_CANARIES.hostHeader,
        'User-Agent': FORMAT_VALID_CANARIES.userAgentHeader,
        Tracestate: FORMAT_VALID_CANARIES.tracestateHeader,
        'Content-Length': FORMAT_VALID_CANARIES.contentLengthVal,
        Accept: FORMAT_VALID_CANARIES.acceptBad,
        'Content-Type': FORMAT_VALID_CANARIES.contentTypeBad,
        'X-Request-Id': FORMAT_VALID_CANARIES.requestIdNonUuid,
      },
    },
    tags: {
      service: FORMAT_VALID_CANARIES.serviceSlug,
      component: FORMAT_VALID_CANARIES.componentFree,
      operation: FORMAT_VALID_CANARIES.operationSlug,
      logger: FORMAT_VALID_CANARIES.loggerFree,
      route: FORMAT_VALID_CANARIES.unknownRoute,
      ticket: FORMAT_VALID_CANARIES.phoneSlug,
      env: FORMAT_VALID_CANARIES.envFree,
      email_leak: FORMAT_VALID_CANARIES.unicodeEmail,
    },
    extra: {
      service: FORMAT_VALID_CANARIES.serviceSlug,
      component: FORMAT_VALID_CANARIES.componentFree,
      operation: FORMAT_VALID_CANARIES.operationSlug,
      route: FORMAT_VALID_CANARIES.unknownRoute,
      request_id: FORMAT_VALID_CANARIES.requestIdNonUuid,
      count: 98765,
      retry_count: 98765,
      duration_ms: 98765,
      phone_tag: FORMAT_VALID_CANARIES.phoneSlug,
      percent_email: FORMAT_VALID_CANARIES.percentEmail,
    },
    contexts: {
      os: { name: FORMAT_VALID_CANARIES.osNameBad, version: '6.8.1' },
      runtime: { name: FORMAT_VALID_CANARIES.runtimeNameBad, version: '1.100.0' },
      trace: {
        trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
        span_id: '00f067aa0ba902b7',
        op: FORMAT_VALID_CANARIES.spanOpBad,
        status: 'ok',
      },
      clinic: {
        service: FORMAT_VALID_CANARIES.serviceSlug,
        component: FORMAT_VALID_CANARIES.componentFree,
        operation: FORMAT_VALID_CANARIES.operationSlug,
        route: FORMAT_VALID_CANARIES.unknownRoute,
      },
    },
    breadcrumbs: [
      {
        timestamp: 1_700_000_000, // stale, must be dropped
        category: FORMAT_VALID_CANARIES.crumbCategoryBad,
        level: 'info',
        message: FORMAT_VALID_CANARIES.breadcrumbMsg,
        data: {
          reason: FORMAT_VALID_CANARIES.crumbReasonBad,
          url: `https://clinic.local${FORMAT_VALID_CANARIES.unknownRoute}`,
          duration_ms: 98765,
        },
      },
      {
        timestamp: NOW_SECONDS,
        category: 'http',
        level: 'info',
        message: 'crumb 2',
        data: {
          reason: FORMAT_VALID_CANARIES.juanperezSlug,
        },
      },
    ],
    spans: [
      {
        span_id: '00f067aa0ba902b7',
        trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
        op: FORMAT_VALID_CANARIES.spanOpBad,
        description: FORMAT_VALID_CANARIES.spanDesc,
        status: 'ok',
        timestamp: 1_700_000_000, // stale, must be dropped
        data: {
          'http.route': FORMAT_VALID_CANARIES.unknownRoute,
          'code.namespace': FORMAT_VALID_CANARIES.frameFunctionBad,
        },
      },
      {
        span_id: '00f067aa0ba902b8',
        trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
        op: 'function',
        timestamp: NOW_SECONDS,
        data: {
          'code.namespace': FORMAT_VALID_CANARIES.exceptionType,
        },
      },
      {
        span_id: '00f067aa0ba902b9',
        trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
        op: 'function',
        timestamp: NOW_SECONDS,
        data: {
          'code.namespace': FORMAT_VALID_CANARIES.base64Phone,
        },
      },
      {
        span_id: '00f067aa0ba902ba',
        trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
        op: 'function',
        timestamp: NOW_SECONDS,
        data: {
          'code.namespace': FORMAT_VALID_CANARIES.base64Email,
        },
      },
    ],
  };
}

describe('Sentry closed-set scrubbing (round 4)', () => {
  it('enforces send_default_pii = false', () => {
    assert.equal(SEND_DEFAULT_PII, false);
  });

  it('drops every format-valid canary (maria-lopez, vih-positivo, JuanPerezError, tel_55_1234_5678, etc.) from the wire', async () => {
    /** @type {string[]} */
    const receivedBodies = [];
    const server = createServer((req, res) => {
      /** @type {Buffer[]} */
      const chunks = [];
      req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      req.on('end', () => {
        receivedBodies.push(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: '0123456789abcdef0123456789abcdef' }));
      });
    });

    await new Promise((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        resolveListen(undefined);
      });
    });

    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const dsn = `http://testpublickey@127.0.0.1:${address.port}/42`;
      const { envelopeUrl, authHeader } = parseSentryDsn(dsn);
      const { envelope } = prepareScrubbedEnvelope(sampleClosedSetLeakProbe());

      const response = await fetch(envelopeUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': authHeader,
        },
        body: envelope,
      });
      assert.equal(response.status, 200);
      assert.equal(receivedBodies.length, 1);

      const wireBody = receivedBodies[0] ?? '';

      for (const [label, canary] of Object.entries(FORMAT_VALID_CANARIES)) {
        assert.equal(
          wireBody.includes(canary),
          false,
          `Wire envelope leaked format-valid canary "${label}": ${canary}`,
        );
      }

      const envelopeLines = wireBody.trim().split('\n');
      const arrived = /** @type {Record<string, unknown>} */ (JSON.parse(envelopeLines[2] ?? '{}'));

      // Explicitly dropped top-level fields.
      assert.equal('server_name' in arrived, false);
      assert.equal('dist' in arrived, false);
      assert.equal('fingerprint' in arrived, false);
      assert.equal('start_timestamp' in arrived, false);
      // Unknown transaction becomes `<METHOD> {unknown}`.
      assert.equal(arrived['transaction'], 'GET {unknown}');
    } finally {
      await new Promise((resolveClose) => {
        server.close(() => {
          resolveClose(undefined);
        });
      });
    }
  });

  it('preserves valid clinic@semver release, known route/transaction, UUID/32-hex request id, and Rust async {{closure}} frame', () => {
    const scrubbed = beforeSendScrub({
      event_id: '0123456789abcdef0123456789abcdef',
      timestamp: NOW_SECONDS,
      platform: 'rust',
      level: 'error',
      environment: 'candidate',
      logger: 'clinic::agenda',
      release: 'clinic@0.1.0',
      sdk: { name: 'sentry.rust', version: '0.49.0', integrations: ['tracing'] },
      transaction: 'POST /pacientes/42/notas',
      exception: {
        values: [
          {
            type: 'clinic::agenda::SlotConflictError',
            value: 'sensitive detail',
            module: 'clinic::agenda',
            mechanism: { type: 'generic', handled: true },
            stacktrace: {
              frames: [
                {
                  filename: 'src/agenda/book.rs',
                  function: 'clinic::agenda::book::{{closure}}',
                  lineno: 88,
                  in_app: true,
                  vars: { patient: 'Maria Lopez' },
                },
                {
                  filename: 'crates/agenda-core/src/slots.rs',
                  function: 'agenda_core::slots::Slot<core::time::Duration>::overlaps',
                  lineno: 19,
                  in_app: true,
                },
                {
                  filename: 'src/http/server.rs',
                  function: 'tokio::runtime::task::raw::poll<app::http::serve::{{closure}}>',
                  lineno: 12,
                  in_app: false,
                },
                {
                  filename: 'src/agenda/service.rs',
                  function: '<app::agenda::Service as core::future::Future>::poll::{{closure}}',
                  lineno: 55,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
      request: {
        method: 'POST',
        url: 'https://clinic.local/pacientes/42/notas?q=maria',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Request-Id': VALID_UUID_REQUEST_ID,
          Traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
          'User-Agent': 'clinic-web/1.0.0',
          Host: 'clinic.local',
          Tracestate: 'vendor=ok',
        },
      },
      tags: {
        service: 'clinic',
        env: 'candidate',
        component: 'clinic::agenda',
        operation: 'appointment.book',
        requirement_id: 'CLN-2.1',
        http_method: 'POST',
        status_code: '409',
        route: '/citas/998877',
      },
      extra: {
        service: 'clinic',
        component: 'clinic::agenda',
        route: '/pacientes/42',
        request_id: VALID_HEX32_REQUEST_ID,
        status_code: 409,
        send_default_pii: false,
      },
      contexts: {
        os: { name: 'Linux', version: '6.8.12' },
        runtime: { name: 'rustc', version: '1.100.0' },
        trace: {
          trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
          span_id: '00f067aa0ba902b7',
          op: 'http.server',
          status: 'already_exists',
        },
        clinic: {
          service: 'clinic',
          component: 'clinic::agenda',
          operation: 'appointment.book',
          route: '/pacientes/nuevo',
          status_code: 409,
        },
      },
      breadcrumbs: [
        {
          timestamp: NOW_SECONDS,
          category: 'agenda',
          level: 'info',
          message: 'raw secret',
          data: {
            method: 'POST',
            status_code: 409,
            reason: 'slot_taken',
            url: 'https://clinic.local/citas/550e8400-e29b-41d4-a716-446655440000',
          },
        },
      ],
    });

    // Valid release survives (checked before any e-mail logic).
    assert.equal(scrubbed['release'], 'clinic@0.1.0');
    assert.equal(scrubbed['environment'], 'candidate');
    assert.equal(scrubbed['logger'], 'clinic::agenda');
    // Transaction becomes `<METHOD> <route template>`.
    assert.equal(scrubbed['transaction'], 'POST /pacientes/{id}/notas');

    // SDK keeps name/version only; drops integrations.
    const sdk = /** @type {Record<string, unknown>} */ (scrubbed['sdk']);
    assert.deepEqual(sdk, { name: 'sentry.rust', version: '0.49.0' });

    // UUID and 32-hex request IDs survive (skipping phone check even though they start with 55123456).
    const req = /** @type {Record<string, unknown>} */ (scrubbed['request']);
    assert.equal(req['url'], '/pacientes/{id}/notas');
    const headers = /** @type {Record<string, string>} */ (req['headers']);
    assert.deepEqual(headers, {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-request-id': VALID_UUID_REQUEST_ID,
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    });
    for (const h of Object.keys(headers)) {
      assert.equal(ALLOWED_HEADERS.has(h), true);
    }

    const extra = /** @type {Record<string, unknown>} */ (scrubbed['extra']);
    assert.equal(extra['request_id'], VALID_HEX32_REQUEST_ID);
    assert.equal(extra['route'], '/pacientes/{id}');

    // Async {{closure}}, generics <...>, ::, src/ and crates/ .rs filenames survive; vars dropped.
    const exc = /** @type {{ values: Array<Record<string, unknown>> }} */ (scrubbed['exception']);
    assert.equal(exc.values[0]?.['type'], 'clinic::agenda::SlotConflictError');
    const st = /** @type {{ frames: Array<Record<string, unknown>> }} */ (
      exc.values[0]?.['stacktrace']
    );
    assert.equal(st.frames.length, 4);
    assert.equal(st.frames[0]?.['filename'], 'src/agenda/book.rs');
    assert.equal(st.frames[0]?.['function'], 'clinic::agenda::book::{{closure}}');
    assert.equal('vars' in (st.frames[0] ?? {}), false);
    assert.equal(st.frames[1]?.['filename'], 'crates/agenda-core/src/slots.rs');
    assert.equal(
      st.frames[1]?.['function'],
      'agenda_core::slots::Slot<core::time::Duration>::overlaps',
    );
    assert.equal(
      st.frames[2]?.['function'],
      'tokio::runtime::task::raw::poll<app::http::serve::{{closure}}>',
    );
    assert.equal(
      st.frames[3]?.['function'],
      '<app::agenda::Service as core::future::Future>::poll::{{closure}}',
    );

    const crumbs = /** @type {Array<Record<string, unknown>>} */ (scrubbed['breadcrumbs']);
    assert.deepEqual(crumbs[0]?.['data'], {
      method: 'POST',
      status_code: 409,
      reason: 'slot_taken',
      url: '/citas/{id}',
    });
  });

  it('maps every known app route template and normalizes unknown routes to {unknown}', () => {
    assert.equal(normalizeKnownRoute('/'), '/');
    assert.equal(normalizeKnownRoute('/login'), '/login');
    assert.equal(normalizeKnownRoute('/pacientes'), '/pacientes');
    assert.equal(normalizeKnownRoute('/pacientes/nuevo'), '/pacientes/nuevo');
    assert.equal(normalizeKnownRoute('/pacientes/42'), '/pacientes/{id}');
    assert.equal(normalizeKnownRoute('/pacientes/maria-lopez/notas'), '/pacientes/{id}/notas');
    assert.equal(normalizeKnownRoute('/agenda'), '/agenda');
    assert.equal(normalizeKnownRoute('/citas/998877'), '/citas/{id}');
    assert.equal(normalizeKnownRoute('/recordatorios'), '/recordatorios');
    assert.equal(normalizeKnownRoute('/up'), '/up');
    assert.equal(normalizeKnownRoute('/ready'), '/ready');
    assert.equal(normalizeKnownRoute('/pacientes/42/extra'), '{unknown}');
    assert.equal(normalizeKnownRoute('/maria-lopez'), '{unknown}');

    const crumb = beforeBreadcrumbScrub({
      timestamp: NOW_SECONDS,
      category: 'http',
      message: 'secret',
      data: { reason: 'vih-positivo', url: 'https://clinic.local/pacientes/42' },
    });
    assert.equal(crumb['message'], '[redacted breadcrumb]');
    assert.deepEqual(crumb['data'], { url: '/pacientes/{id}' });
  });

  it('rejects timestamps more than 1 day in the past or future', () => {
    const fixedNowMs = Date.UTC(2026, 11, 26, 12, 0, 0);
    const fixedNowSec = Math.floor(fixedNowMs / 1000);
    const ok = beforeSendScrub(
      { event_id: '0123456789abcdef0123456789abcdef', timestamp: fixedNowSec - 3600 },
      fixedNowMs,
    );
    assert.equal(ok['timestamp'], fixedNowSec - 3600);

    const tooOld = beforeSendScrub(
      { event_id: '0123456789abcdef0123456789abcdef', timestamp: fixedNowSec - 90_000 },
      fixedNowMs,
    );
    assert.equal('timestamp' in tooOld, false);

    const tooFuture = beforeSendScrub(
      { event_id: '0123456789abcdef0123456789abcdef', timestamp: fixedNowSec + 90_000 },
      fixedNowMs,
    );
    assert.equal('timestamp' in tooFuture, false);
  });
});
