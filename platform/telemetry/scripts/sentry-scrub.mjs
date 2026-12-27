// @ts-check

/** Never send default PII (user IP, cookies, headers, request bodies) to Sentry. */
export const SEND_DEFAULT_PII = false;

/** Closed set of safe HTTP headers allowed through the scrubber. */
export const ALLOWED_HEADERS = new Set(['accept', 'content-type', 'traceparent', 'x-request-id']);

const ALLOWED_ENVIRONMENTS = new Set(['candidate', 'local']);
const ALLOWED_PLATFORMS = new Set(['javascript', 'node', 'rust']);
const ALLOWED_EVENT_TYPES = new Set(['default', 'error', 'event', 'transaction']);
const ALLOWED_LEVELS = new Set(['debug', 'error', 'fatal', 'info', 'log', 'warning']);
const ALLOWED_HTTP_METHODS = new Set(['DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT']);
const ALLOWED_SERVICES = new Set(['clinic', 'consultorio']);
const ALLOWED_COMPONENTS = new Set([
  'clinic',
  'clinic::agenda',
  'clinic::audit',
  'clinic::auth',
  'clinic::http',
  'clinic::patients',
  'clinic::reminders',
  'clinic::telemetry',
]);
const ALLOWED_LOGGERS = new Set([
  'clinic',
  'clinic::agenda',
  'clinic::audit',
  'clinic::auth',
  'clinic::http',
  'clinic::patients',
  'clinic::reminders',
  'clinic::telemetry',
]);
const ALLOWED_OPERATIONS = new Set([
  'appointment.book',
  'appointment.cancel',
  'appointment.reschedule',
  'audit.write',
  'auth.deny',
  'auth.login',
  'consent.withdraw',
  'patient.read',
  'patient.register',
  'patient.search',
  'reminder.send',
]);
const ALLOWED_REQUIREMENT_IDS = new Set([
  'CLN-1.1',
  'CLN-1.2',
  'CLN-1.3',
  'CLN-1.4',
  'CLN-1.5',
  'CLN-2.1',
  'CLN-2.2',
  'CLN-2.3',
  'CLN-3.1',
]);
const ALLOWED_MECHANISM_TYPES = new Set(['anyhow', 'db', 'generic', 'http', 'panic', 'tracing']);
const ALLOWED_SENTRY_OPS = new Set([
  'db',
  'db.redis',
  'db.sql.query',
  'function',
  'http.client',
  'http.server',
  'middleware',
  'queue.process',
  'queue.publish',
  'queue.task',
  'serialize',
  'task',
  'template.render',
]);
const ALLOWED_SPAN_STATUSES = new Set([
  'aborted',
  'already_exists',
  'cancelled',
  'data_loss',
  'deadline_exceeded',
  'failed_precondition',
  'internal_error',
  'invalid_argument',
  'not_found',
  'ok',
  'out_of_range',
  'permission_denied',
  'resource_exhausted',
  'unauthenticated',
  'unavailable',
  'unimplemented',
  'unknown',
]);
const ALLOWED_DB_SYSTEMS = new Set(['postgres', 'postgresql', 'redis', 'sqlite']);
const ALLOWED_BREADCRUMB_TYPES = new Set([
  'debug',
  'default',
  'error',
  'http',
  'info',
  'navigation',
  'query',
  'transaction',
  'ui',
  'user',
]);
const ALLOWED_BREADCRUMB_CATEGORIES = new Set([
  'agenda',
  'audit',
  'auth',
  'console',
  'db',
  'db.query',
  'http',
  'navigation',
  'patients',
  'reminders',
  'telemetry',
]);
const ALLOWED_BREADCRUMB_REASONS = new Set([
  'consent_required',
  'db_error',
  'forbidden',
  'not_found',
  'rate_limited',
  'slot_taken',
  'timeout',
  'unauthorized',
  'validation_failed',
]);
const ALLOWED_ACCEPT_HEADERS = new Set(['*/*', 'application/json', 'text/html', 'text/plain']);
const ALLOWED_CONTENT_TYPE_HEADERS = new Set([
  'application/json',
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/html',
  'text/plain',
]);
const ALLOWED_SDK_NAMES = new Set(['sentry.javascript.node', 'sentry.rust']);
/** @type {Record<string, string>} */
const ALLOWED_OS_NAMES = {
  'alpine linux': 'Alpine Linux',
  darwin: 'Darwin',
  debian: 'Debian',
  freebsd: 'FreeBSD',
  linux: 'Linux',
  macos: 'macOS',
  ubuntu: 'Ubuntu',
  windows: 'Windows',
};
/** @type {Record<string, string>} */
const ALLOWED_RUNTIME_NAMES = {
  axum: 'axum',
  node: 'node',
  rust: 'rust',
  rustc: 'rustc',
  tokio: 'tokio',
};

/** Allowed Rust crate/std prefixes for code-derived exception types and frame functions. */
const ALLOWED_CODE_PREFIXES = [
  'app::',
  'clinic::',
  'agenda_core::',
  'std::',
  'core::',
  'alloc::',
  'tokio::',
  'axum::',
];

const RELEASE_PATTERN = /^clinic@\d{1,3}\.\d{1,3}\.\d{1,3}(?:-(?:alpha|beta|rc)\.\d{1,3})?$/;
const SEMVER_PATTERN = /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/;
const HEX_32_PATTERN = /^[0-9a-f]{32}$/;
const HEX_16_PATTERN = /^[0-9a-f]{16}$/;
const REQUEST_ID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;
const W3C_TRACEPARENT_PATTERN = /^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const FRAME_FILENAME_PATTERN = /^(?:src|crates)\/[a-z0-9_/-]+\.rs$/;
const CODE_SYMBOL_CHARS_PATTERN =
  /^[A-Za-z0-9_:<>(){},&'*+[\]#-]+(?: (?:as) [A-Za-z0-9_:<>(){},&'*+[\]#-]+|, [A-Za-z0-9_:<>(){},&'*+[\]#-]+)*$/;
const ONE_DAY_MS = 86_400_000;

/**
 * Validates a value against a closed set of strings.
 * @param {unknown} value Candidate value.
 * @param {Set<string>} allowed Closed set of permitted values.
 * @param {'exact' | 'lower' | 'upper'} [normalize] Optional case normalization.
 * @returns {string | undefined} Validated value or `undefined`.
 */
function pickClosed(value, allowed, normalize = 'exact') {
  if (typeof value !== 'string') {
    return undefined;
  }
  const candidate =
    normalize === 'lower'
      ? value.toLowerCase()
      : normalize === 'upper'
        ? value.toUpperCase()
        : value;
  return allowed.has(candidate) ? candidate : undefined;
}

/**
 * Validates a bounded integer (used only for HTTP status codes and stack frame line/column).
 * @param {unknown} value Candidate numeric value.
 * @param {number} min Minimum inclusive integer.
 * @param {number} max Maximum inclusive integer.
 * @returns {number | undefined} Validated integer or `undefined`.
 */
function pickInt(value, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return undefined;
  }
  return value >= min && value <= max ? value : undefined;
}

/**
 * Validates an exact lowercase hex string (`event_id`, `trace_id`, `span_id`, `parent_span_id`).
 * @param {unknown} value Candidate hex string.
 * @param {16 | 32} length Expected hex length.
 * @returns {string | undefined} Validated lowercase hex string or `undefined`.
 */
function pickHex(value, length) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const lower = value.toLowerCase();
  return (length === 32 ? HEX_32_PATTERN : HEX_16_PATTERN).test(lower) ? lower : undefined;
}

/**
 * Validates a request ID as an exact UUID or 32-char hex string (skips any phone pattern check).
 * @param {unknown} value Candidate request ID.
 * @returns {string | undefined} Validated lowercase UUID/32-hex or `undefined`.
 */
function pickRequestId(value) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim().toLowerCase();
  return REQUEST_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

/**
 * Validates `release` strictly against `clinic@<semver>`, checked before any e-mail logic.
 * @param {unknown} value Candidate release string.
 * @returns {string | undefined} Validated release string or `undefined`.
 */
function pickRelease(value) {
  if (typeof value !== 'string') {
    return undefined;
  }
  return RELEASE_PATTERN.test(value) ? value : undefined;
}

/**
 * Validates a timestamp within ±1 day of `nowMs` (Unix seconds or strict ISO-8601 UTC).
 * @param {unknown} value Candidate timestamp.
 * @param {number} nowMs Reference wall-clock time in milliseconds.
 * @returns {number | string | undefined} Validated timestamp or `undefined`.
 */
function pickTimestamp(value, nowMs) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value * 1000;
    return Math.abs(ms - nowMs) <= ONE_DAY_MS ? value : undefined;
  }
  if (typeof value === 'string' && ISO_UTC_PATTERN.test(value)) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && Math.abs(ms - nowMs) <= ONE_DAY_MS ? value : undefined;
  }
  return undefined;
}

/**
 * Normalizes a raw URL or path to one of the clinic app's known route templates, or `{unknown}`.
 * Known templates: `/`, `/login`, `/pacientes`, `/pacientes/nuevo`, `/pacientes/{id}`,
 * `/pacientes/{id}/notas`, `/agenda`, `/citas/{id}`, `/recordatorios`, `/up`, `/ready`.
 * @param {string} raw Raw URL or pathname.
 * @returns {string} Known route template or `'{unknown}'`.
 */
export function normalizeKnownRoute(raw) {
  let pathname = raw.trim();
  if (/^https?:\/\//i.test(pathname)) {
    try {
      pathname = new URL(pathname).pathname;
    } catch {
      return '{unknown}';
    }
  } else {
    pathname = pathname.split(/[?#]/, 1)[0] ?? '';
  }
  if (!pathname.startsWith('/')) {
    return '{unknown}';
  }
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (trimmed === '/') return '/';
  const parts = trimmed.slice(1).split('/');
  if (parts.length === 1) {
    const first = parts[0]?.toLowerCase() ?? '';
    if (
      first === 'login' ||
      first === 'pacientes' ||
      first === 'agenda' ||
      first === 'recordatorios' ||
      first === 'up' ||
      first === 'ready'
    ) {
      return `/${first}`;
    }
    return '{unknown}';
  }
  if (parts.length === 2) {
    const first = parts[0]?.toLowerCase() ?? '';
    const second = parts[1] ?? '';
    if (!second) return '{unknown}';
    if (first === 'pacientes') {
      return second.toLowerCase() === 'nuevo' ? '/pacientes/nuevo' : '/pacientes/{id}';
    }
    if (first === 'citas') {
      return '/citas/{id}';
    }
    return '{unknown}';
  }
  if (parts.length === 3) {
    const first = parts[0]?.toLowerCase() ?? '';
    const second = parts[1] ?? '';
    const third = parts[2]?.toLowerCase() ?? '';
    if (first === 'pacientes' && second && third === 'notas') {
      return '/pacientes/{id}/notas';
    }
    return '{unknown}';
  }
  return '{unknown}';
}

/**
 * Normalizes a transaction string to `<METHOD> <route template>` or `<METHOD> {unknown}`.
 * @param {unknown} rawTransaction Raw transaction string.
 * @param {string | undefined} fallbackMethod Validated request HTTP method if transaction omits one.
 * @returns {string | undefined} Normalized transaction string or `undefined`.
 */
function scrubTransaction(rawTransaction, fallbackMethod) {
  if (typeof rawTransaction !== 'string') {
    return undefined;
  }
  const trimmed = rawTransaction.trim();
  const spaceIdx = trimmed.indexOf(' ');
  if (spaceIdx > 0) {
    const maybeMethod = pickClosed(trimmed.slice(0, spaceIdx), ALLOWED_HTTP_METHODS, 'upper');
    if (maybeMethod) {
      const route = normalizeKnownRoute(trimmed.slice(spaceIdx + 1).trim());
      return `${maybeMethod} ${route}`;
    }
  }
  if (fallbackMethod) {
    return `${fallbackMethod} ${normalizeKnownRoute(trimmed)}`;
  }
  return undefined;
}

/**
 * Validates a Rust code-derived exception type or frame function name:
 * must start with one of our crate prefixes (`app::`, `clinic::`, `agenda_core::`) or
 * Rust std/core/alloc/tokio/axum paths, allowing `{{closure}}`, generics `<…>`, and `::`.
 *
 * Residual risk: because symbols under our own crate prefixes are preserved for error grouping,
 * a developer could still leak personal data if they named a type or function after a patient.
 * @param {unknown} value Candidate symbol string.
 * @returns {string | undefined} Validated symbol or `undefined`.
 */
function pickCodeSymbol(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 160) {
    return undefined;
  }
  if (value.includes('..') || !CODE_SYMBOL_CHARS_PATTERN.test(value)) {
    return undefined;
  }
  const probe = value.startsWith('<') ? value.slice(1) : value;
  if (!ALLOWED_CODE_PREFIXES.some((prefix) => probe.startsWith(prefix))) {
    return undefined;
  }
  return value;
}

/**
 * Validates a stacktrace filename: must live under `src/` or `crates/` and end in `.rs`.
 * @param {unknown} value Candidate filename.
 * @returns {string | undefined} Validated filename or `undefined`.
 */
function pickFrameFilename(value) {
  if (typeof value !== 'string' || value.length > 128 || value.includes('..')) {
    return undefined;
  }
  return FRAME_FILENAME_PATTERN.test(value) ? value : undefined;
}

/**
 * Filters and validates HTTP headers against `ALLOWED_HEADERS` (dropping host, user-agent,
 * tracestate, content-length, cookies, authorization, and any unknown header).
 * @param {unknown} headers Raw headers map or `[name, value]` list.
 * @returns {Record<string, string>} Validated safe headers.
 */
function scrubHeaders(headers) {
  /** @type {Record<string, string>} */
  const safe = {};
  /** @type {Array<[string, unknown]>} */
  const entries = [];
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (Array.isArray(pair) && pair.length >= 2) {
        entries.push([String(pair[0]), pair[1]]);
      }
    }
  } else if (headers && typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      entries.push([k, v]);
    }
  }
  for (const [key, rawVal] of entries) {
    const lower = key.toLowerCase();
    if (!ALLOWED_HEADERS.has(lower) || rawVal === undefined || rawVal === null) {
      continue;
    }
    const str = String(rawVal).trim();
    if (lower === 'accept') {
      const ok = pickClosed(str.split(';', 1)[0]?.trim(), ALLOWED_ACCEPT_HEADERS, 'lower');
      if (ok) safe[lower] = ok;
    } else if (lower === 'content-type') {
      const ok = pickClosed(str.split(';', 1)[0]?.trim(), ALLOWED_CONTENT_TYPE_HEADERS, 'lower');
      if (ok) safe[lower] = ok;
    } else if (lower === 'traceparent') {
      const candidate = str.toLowerCase();
      if (W3C_TRACEPARENT_PATTERN.test(candidate)) safe[lower] = candidate;
    } else if (lower === 'x-request-id') {
      const ok = pickRequestId(str);
      if (ok) safe[lower] = ok;
    }
  }
  return safe;
}

/**
 * Scrubs a Sentry `request` section strictly from closed sets (`method`, known route `url`,
 * and validated `ALLOWED_HEADERS`).
 * @param {Record<string, unknown>} request Raw Sentry request payload.
 * @returns {Record<string, unknown>} Scrubbed request payload.
 */
function scrubRequest(request) {
  /** @type {Record<string, unknown>} */
  const cleaned = {};
  const method = pickClosed(request['method'], ALLOWED_HTTP_METHODS, 'upper');
  if (method) cleaned['method'] = method;
  if (typeof request['url'] === 'string') {
    cleaned['url'] = normalizeKnownRoute(request['url']);
  }
  if ('headers' in request) {
    cleaned['headers'] = scrubHeaders(request['headers']);
  }
  return cleaned;
}

/**
 * Scrubs a single stacktrace frame, keeping only `src/`/`crates/` `.rs` filenames, allowed crate/std
 * functions, `lineno`/`colno`, and `in_app` (omitting `vars` and source lines).
 * @param {Record<string, unknown>} frame Raw frame object.
 * @returns {Record<string, unknown>} Validated frame object.
 */
function scrubFrame(frame) {
  /** @type {Record<string, unknown>} */
  const out = {};
  const filename = pickFrameFilename(frame['filename']);
  if (filename) out['filename'] = filename;
  const fnName = pickCodeSymbol(frame['function']);
  if (fnName) out['function'] = fnName;
  const mod = pickCodeSymbol(frame['module']);
  if (mod) out['module'] = mod;
  const lineno = pickInt(frame['lineno'], 1, 1_000_000);
  if (lineno !== undefined) out['lineno'] = lineno;
  const colno = pickInt(frame['colno'], 1, 1_000_000);
  if (colno !== undefined) out['colno'] = colno;
  if (typeof frame['in_app'] === 'boolean') out['in_app'] = frame['in_app'];
  return out;
}

/**
 * Scrubs a Sentry `stacktrace` section.
 * @param {unknown} stacktrace Raw stacktrace object.
 * @returns {Record<string, unknown> | undefined} Scrubbed stacktrace.
 */
function scrubStacktrace(stacktrace) {
  if (!stacktrace || typeof stacktrace !== 'object' || Array.isArray(stacktrace)) {
    return undefined;
  }
  const st = /** @type {Record<string, unknown>} */ (stacktrace);
  if (!Array.isArray(st['frames'])) {
    return undefined;
  }
  const frames = st['frames']
    .filter((frame) => frame && typeof frame === 'object' && !Array.isArray(frame))
    .map((frame) => scrubFrame(/** @type {Record<string, unknown>} */ (frame)))
    .filter((frame) => Object.keys(frame).length > 0);
  return { frames };
}

/**
 * Scrubs Sentry `exception` entries: allows only crate/std `type`/`module`, closed `mechanism.type`,
 * and validated frames without `vars`; replaces `value` with a fixed template.
 * @param {unknown} exception Raw Sentry exception section.
 * @returns {Record<string, unknown> | undefined} Scrubbed exception section.
 */
function scrubException(exception) {
  if (!exception || typeof exception !== 'object' || Array.isArray(exception)) {
    return undefined;
  }
  const exc = /** @type {Record<string, unknown>} */ (exception);
  if (!Array.isArray(exc['values'])) {
    return undefined;
  }
  const values = exc['values']
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((rawItem) => {
      const item = /** @type {Record<string, unknown>} */ (rawItem);
      /** @type {Record<string, unknown>} */
      const out = { value: '[redacted exception]' };
      const excType = pickCodeSymbol(item['type']);
      if (excType) out['type'] = excType;
      const mod = pickClosed(item['module'], ALLOWED_COMPONENTS) ?? pickCodeSymbol(item['module']);
      if (mod) out['module'] = mod;
      if (
        item['mechanism'] &&
        typeof item['mechanism'] === 'object' &&
        !Array.isArray(item['mechanism'])
      ) {
        const mechRaw = /** @type {Record<string, unknown>} */ (item['mechanism']);
        /** @type {Record<string, unknown>} */
        const mech = {};
        const mechType = pickClosed(mechRaw['type'], ALLOWED_MECHANISM_TYPES, 'lower');
        if (mechType) mech['type'] = mechType;
        if (typeof mechRaw['handled'] === 'boolean') mech['handled'] = mechRaw['handled'];
        if (typeof mechRaw['synthetic'] === 'boolean') mech['synthetic'] = mechRaw['synthetic'];
        if (Object.keys(mech).length > 0) out['mechanism'] = mech;
      }
      const stacktrace = scrubStacktrace(item['stacktrace']);
      if (stacktrace) out['stacktrace'] = stacktrace;
      return out;
    });
  return { values };
}

/**
 * Scrubs Sentry `threads` entries, keeping only boolean flags and validated frames (no free `id`).
 * @param {unknown} threads Raw Sentry threads section.
 * @returns {Record<string, unknown> | undefined} Scrubbed threads section.
 */
function scrubThreads(threads) {
  if (!threads || typeof threads !== 'object' || Array.isArray(threads)) {
    return undefined;
  }
  const thr = /** @type {Record<string, unknown>} */ (threads);
  if (!Array.isArray(thr['values'])) {
    return undefined;
  }
  const values = thr['values']
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((rawItem) => {
      const item = /** @type {Record<string, unknown>} */ (rawItem);
      /** @type {Record<string, unknown>} */
      const out = {};
      for (const flag of ['crashed', 'current', 'daemon']) {
        if (typeof item[flag] === 'boolean') out[flag] = item[flag];
      }
      const stacktrace = scrubStacktrace(item['stacktrace']);
      if (stacktrace) out['stacktrace'] = stacktrace;
      return out;
    })
    .filter((item) => Object.keys(item).length > 0);
  return values.length > 0 ? { values } : undefined;
}

/**
 * Rebuilds a single breadcrumb strictly from closed sets (`category`, `type`, `level`, `reason`,
 * `method`, `status_code`, known route `url`/`route`, timestamp within ±1 day, fixed `message`).
 * @param {Record<string, unknown>} crumb Raw breadcrumb entry.
 * @param {number} [nowMs] Reference wall-clock time in milliseconds.
 * @returns {Record<string, unknown>} Scrubbed breadcrumb entry.
 */
export function beforeBreadcrumbScrub(crumb, nowMs = Date.now()) {
  /** @type {Record<string, unknown>} */
  const out = {};
  const ts = pickTimestamp(crumb['timestamp'], nowMs);
  if (ts !== undefined) out['timestamp'] = ts;
  const type = pickClosed(crumb['type'], ALLOWED_BREADCRUMB_TYPES, 'lower');
  if (type) out['type'] = type;
  const category = pickClosed(crumb['category'], ALLOWED_BREADCRUMB_CATEGORIES, 'lower');
  if (category) out['category'] = category;
  const level = pickClosed(crumb['level'], ALLOWED_LEVELS, 'lower');
  if (level) out['level'] = level;
  if ('message' in crumb && crumb['message'] !== undefined) {
    out['message'] = '[redacted breadcrumb]';
  }
  if (crumb['data'] && typeof crumb['data'] === 'object' && !Array.isArray(crumb['data'])) {
    const raw = /** @type {Record<string, unknown>} */ (crumb['data']);
    /** @type {Record<string, unknown>} */
    const data = {};
    const status = pickInt(raw['status_code'], 100, 599);
    if (status !== undefined) data['status_code'] = status;
    const method = pickClosed(raw['method'], ALLOWED_HTTP_METHODS, 'upper');
    if (method) data['method'] = method;
    const httpMethod = pickClosed(raw['http_method'], ALLOWED_HTTP_METHODS, 'upper');
    if (httpMethod) data['http_method'] = httpMethod;
    const dataCat = pickClosed(raw['category'], ALLOWED_BREADCRUMB_CATEGORIES, 'lower');
    if (dataCat) data['category'] = dataCat;
    const reason = pickClosed(raw['reason'], ALLOWED_BREADCRUMB_REASONS, 'lower');
    if (reason) data['reason'] = reason;
    if (typeof raw['url'] === 'string') data['url'] = normalizeKnownRoute(raw['url']);
    if (typeof raw['route'] === 'string') data['route'] = normalizeKnownRoute(raw['route']);
    out['data'] = data;
  }
  return out;
}

/**
 * Scrubs Sentry `spans` using closed sets (`op`, `status`, `db.system`, `http.request.method`),
 * exact hex IDs, known `http.route`, ±1 day timestamps, and fixed `description` template.
 * @param {unknown} spans Raw spans array.
 * @param {number} nowMs Reference wall-clock time in milliseconds.
 * @returns {Array<Record<string, unknown>> | undefined} Scrubbed spans array.
 */
function scrubSpans(spans, nowMs) {
  if (!Array.isArray(spans)) {
    return undefined;
  }
  return spans
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .map((rawItem) => {
      const item = /** @type {Record<string, unknown>} */ (rawItem);
      /** @type {Record<string, unknown>} */
      const out = {};
      const spanId = pickHex(item['span_id'], 16);
      if (spanId) out['span_id'] = spanId;
      const parentId = pickHex(item['parent_span_id'], 16);
      if (parentId) out['parent_span_id'] = parentId;
      const traceId = pickHex(item['trace_id'], 32);
      if (traceId) out['trace_id'] = traceId;
      const op = pickClosed(item['op'], ALLOWED_SENTRY_OPS, 'lower');
      if (op) out['op'] = op;
      const status = pickClosed(item['status'], ALLOWED_SPAN_STATUSES, 'lower');
      if (status) out['status'] = status;
      const startTs = pickTimestamp(item['start_timestamp'], nowMs);
      if (startTs !== undefined) out['start_timestamp'] = startTs;
      const ts = pickTimestamp(item['timestamp'], nowMs);
      if (ts !== undefined) out['timestamp'] = ts;
      if ('description' in item && item['description'] !== undefined) {
        out['description'] = '[redacted span]';
      }
      if (item['data'] && typeof item['data'] === 'object' && !Array.isArray(item['data'])) {
        const raw = /** @type {Record<string, unknown>} */ (item['data']);
        /** @type {Record<string, unknown>} */
        const data = {};
        const dbSystem = pickClosed(raw['db.system'], ALLOWED_DB_SYSTEMS, 'lower');
        if (dbSystem) data['db.system'] = dbSystem;
        const method = pickClosed(raw['http.request.method'], ALLOWED_HTTP_METHODS, 'upper');
        if (method) data['http.request.method'] = method;
        const statusCode = pickInt(raw['http.response.status_code'], 100, 599);
        if (statusCode !== undefined) data['http.response.status_code'] = statusCode;
        if (typeof raw['http.route'] === 'string') {
          data['http.route'] = normalizeKnownRoute(raw['http.route']);
        }
        const codeNs = pickCodeSymbol(raw['code.namespace']);
        if (codeNs) data['code.namespace'] = codeNs;
        out['data'] = data;
      }
      return out;
    });
}

/**
 * Scrubs `tags`, keeping only listed keys with closed-set values.
 * @param {Record<string, unknown>} raw Raw tags map.
 * @returns {Record<string, string>} Scrubbed tags map.
 */
function scrubTags(raw) {
  /** @type {Record<string, string>} */
  const out = {};
  const service = pickClosed(raw['service'], ALLOWED_SERVICES, 'lower');
  if (service) out['service'] = service;
  const env = pickClosed(raw['env'], ALLOWED_ENVIRONMENTS, 'lower');
  if (env) out['env'] = env;
  const component = pickClosed(raw['component'], ALLOWED_COMPONENTS);
  if (component) out['component'] = component;
  const operation = pickClosed(raw['operation'], ALLOWED_OPERATIONS, 'lower');
  if (operation) out['operation'] = operation;
  const logger = pickClosed(raw['logger'], ALLOWED_LOGGERS);
  if (logger) out['logger'] = logger;
  const level = pickClosed(raw['level'], ALLOWED_LEVELS, 'lower');
  if (level) out['level'] = level;
  const httpMethod = pickClosed(raw['http_method'], ALLOWED_HTTP_METHODS, 'upper');
  if (httpMethod) out['http_method'] = httpMethod;
  const reqId = pickClosed(raw['requirement_id'], ALLOWED_REQUIREMENT_IDS, 'upper');
  if (reqId) out['requirement_id'] = reqId;
  const mechanism = pickClosed(raw['mechanism'], ALLOWED_MECHANISM_TYPES, 'lower');
  if (mechanism) out['mechanism'] = mechanism;
  const release = pickRelease(raw['release']);
  if (release) out['release'] = release;
  if (typeof raw['route'] === 'string') out['route'] = normalizeKnownRoute(raw['route']);
  if (
    raw['synthetic'] === 'true' ||
    raw['synthetic'] === 'false' ||
    typeof raw['synthetic'] === 'boolean'
  ) {
    out['synthetic'] = String(raw['synthetic']);
  }
  if (
    raw['handled'] === 'true' ||
    raw['handled'] === 'false' ||
    typeof raw['handled'] === 'boolean'
  ) {
    out['handled'] = String(raw['handled']);
  }
  const statusNum =
    typeof raw['status_code'] === 'string' && /^\d{3}$/.test(raw['status_code'])
      ? Number(raw['status_code'])
      : raw['status_code'];
  const status = pickInt(statusNum, 100, 599);
  if (status !== undefined) out['status_code'] = String(status);
  return out;
}

/**
 * Scrubs `extra`, keeping only listed keys with closed-set values, exact UUID/32-hex `request_id`,
 * HTTP `status_code`, known `route`, and boolean `send_default_pii` (drops all numeric free fields).
 * @param {Record<string, unknown>} raw Raw extra map.
 * @returns {Record<string, unknown>} Scrubbed extra map.
 */
function scrubExtra(raw) {
  /** @type {Record<string, unknown>} */
  const out = {};
  const service = pickClosed(raw['service'], ALLOWED_SERVICES, 'lower');
  if (service) out['service'] = service;
  const env = pickClosed(raw['env'], ALLOWED_ENVIRONMENTS, 'lower');
  if (env) out['env'] = env;
  const component = pickClosed(raw['component'], ALLOWED_COMPONENTS);
  if (component) out['component'] = component;
  const operation = pickClosed(raw['operation'], ALLOWED_OPERATIONS, 'lower');
  if (operation) out['operation'] = operation;
  const reqId = pickClosed(raw['requirement_id'], ALLOWED_REQUIREMENT_IDS, 'upper');
  if (reqId) out['requirement_id'] = reqId;
  const httpMethod = pickClosed(raw['http_method'], ALLOWED_HTTP_METHODS, 'upper');
  if (httpMethod) out['http_method'] = httpMethod;
  const status = pickInt(raw['status_code'], 100, 599);
  if (status !== undefined) out['status_code'] = status;
  const requestId = pickRequestId(raw['request_id']);
  if (requestId) out['request_id'] = requestId;
  if (typeof raw['send_default_pii'] === 'boolean') {
    out['send_default_pii'] = raw['send_default_pii'];
  }
  if (typeof raw['route'] === 'string') out['route'] = normalizeKnownRoute(raw['route']);
  return out;
}

/**
 * Scrubs `contexts` strictly from closed sets (`os`, `runtime`, `trace`, `clinic`).
 * @param {unknown} contexts Raw contexts object.
 * @returns {Record<string, unknown> | undefined} Scrubbed contexts object.
 */
function scrubContexts(contexts) {
  if (!contexts || typeof contexts !== 'object' || Array.isArray(contexts)) {
    return undefined;
  }
  const rawContexts = /** @type {Record<string, unknown>} */ (contexts);
  /** @type {Record<string, unknown>} */
  const out = {};

  if (
    rawContexts['os'] &&
    typeof rawContexts['os'] === 'object' &&
    !Array.isArray(rawContexts['os'])
  ) {
    const raw = /** @type {Record<string, unknown>} */ (rawContexts['os']);
    /** @type {Record<string, unknown>} */
    const os = {};
    if (typeof raw['name'] === 'string') {
      const normalized = ALLOWED_OS_NAMES[raw['name'].toLowerCase()];
      if (normalized) os['name'] = normalized;
    }
    if (typeof raw['version'] === 'string' && SEMVER_PATTERN.test(raw['version'])) {
      os['version'] = raw['version'];
    }
    if (Object.keys(os).length > 0) out['os'] = os;
  }

  if (
    rawContexts['runtime'] &&
    typeof rawContexts['runtime'] === 'object' &&
    !Array.isArray(rawContexts['runtime'])
  ) {
    const raw = /** @type {Record<string, unknown>} */ (rawContexts['runtime']);
    /** @type {Record<string, unknown>} */
    const runtime = {};
    if (typeof raw['name'] === 'string') {
      const normalized = ALLOWED_RUNTIME_NAMES[raw['name'].toLowerCase()];
      if (normalized) runtime['name'] = normalized;
    }
    if (typeof raw['version'] === 'string' && SEMVER_PATTERN.test(raw['version'])) {
      runtime['version'] = raw['version'];
    }
    if (Object.keys(runtime).length > 0) out['runtime'] = runtime;
  }

  if (
    rawContexts['trace'] &&
    typeof rawContexts['trace'] === 'object' &&
    !Array.isArray(rawContexts['trace'])
  ) {
    const raw = /** @type {Record<string, unknown>} */ (rawContexts['trace']);
    /** @type {Record<string, unknown>} */
    const trace = {};
    const traceId = pickHex(raw['trace_id'], 32);
    if (traceId) trace['trace_id'] = traceId;
    const spanId = pickHex(raw['span_id'], 16);
    if (spanId) trace['span_id'] = spanId;
    const parentSpanId = pickHex(raw['parent_span_id'], 16);
    if (parentSpanId) trace['parent_span_id'] = parentSpanId;
    const op = pickClosed(raw['op'], ALLOWED_SENTRY_OPS, 'lower');
    if (op) trace['op'] = op;
    const status = pickClosed(raw['status'], ALLOWED_SPAN_STATUSES, 'lower');
    if (status) trace['status'] = status;
    if (Object.keys(trace).length > 0) out['trace'] = trace;
  }

  if (
    rawContexts['clinic'] &&
    typeof rawContexts['clinic'] === 'object' &&
    !Array.isArray(rawContexts['clinic'])
  ) {
    const raw = /** @type {Record<string, unknown>} */ (rawContexts['clinic']);
    /** @type {Record<string, unknown>} */
    const clinic = {};
    const service = pickClosed(raw['service'], ALLOWED_SERVICES, 'lower');
    if (service) clinic['service'] = service;
    const env = pickClosed(raw['env'], ALLOWED_ENVIRONMENTS, 'lower');
    if (env) clinic['env'] = env;
    const component = pickClosed(raw['component'], ALLOWED_COMPONENTS);
    if (component) clinic['component'] = component;
    const operation = pickClosed(raw['operation'], ALLOWED_OPERATIONS, 'lower');
    if (operation) clinic['operation'] = operation;
    const reqId = pickClosed(raw['requirement_id'], ALLOWED_REQUIREMENT_IDS, 'upper');
    if (reqId) clinic['requirement_id'] = reqId;
    const httpMethod = pickClosed(raw['http_method'], ALLOWED_HTTP_METHODS, 'upper');
    if (httpMethod) clinic['http_method'] = httpMethod;
    const status = pickInt(raw['status_code'], 100, 599);
    if (status !== undefined) clinic['status_code'] = status;
    if (typeof raw['route'] === 'string') clinic['route'] = normalizeKnownRoute(raw['route']);
    if (Object.keys(clinic).length > 0) out['clinic'] = clinic;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Scrubs Sentry `sdk` metadata strictly from closed `ALLOWED_SDK_NAMES` + semver; drops `integrations`.
 * @param {unknown} sdk Raw sdk object.
 * @returns {Record<string, unknown> | undefined} Scrubbed sdk object.
 */
function scrubSdk(sdk) {
  if (!sdk || typeof sdk !== 'object' || Array.isArray(sdk)) {
    return undefined;
  }
  const raw = /** @type {Record<string, unknown>} */ (sdk);
  /** @type {Record<string, unknown>} */
  const out = {};
  const name = pickClosed(raw['name'], ALLOWED_SDK_NAMES);
  if (name) out['name'] = name;
  if (typeof raw['version'] === 'string' && SEMVER_PATTERN.test(raw['version'])) {
    out['version'] = raw['version'];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Rebuilds a Sentry event strictly from closed sets of allowed values:
 * - Drops `user`, `server_name`, `dist`, `fingerprint`, `sdk.integrations`, `host`, `user-agent`,
 *   `tracestate`, numeric free fields, and every free-text field.
 * - Keeps `release` matching exact `clinic@<semver>`, `environment` in `{local, candidate}`,
 *   exact UUID/32-hex request IDs, timestamps within ±1 day of `nowMs`, known route templates
 *   (or `{unknown}`), and Rust crate/std code symbols & `src/`/`crates/` `.rs` filenames.
 * @param {Record<string, unknown>} event Outgoing Sentry event payload.
 * @param {number} [nowMs] Reference wall-clock time in milliseconds.
 * @returns {Record<string, unknown>} Newly built scrubbed event safe to send to Sentry.
 */
export function beforeSendScrub(event, nowMs = Date.now()) {
  /** @type {Record<string, unknown>} */
  const out = {};

  const eventId = pickHex(event['event_id'], 32);
  if (eventId) out['event_id'] = eventId;
  const timestamp = pickTimestamp(event['timestamp'], nowMs);
  if (timestamp !== undefined) out['timestamp'] = timestamp;
  const startTimestamp = pickTimestamp(event['start_timestamp'], nowMs);
  if (startTimestamp !== undefined) out['start_timestamp'] = startTimestamp;
  const platform = pickClosed(event['platform'], ALLOWED_PLATFORMS, 'lower');
  if (platform) out['platform'] = platform;
  const level = pickClosed(event['level'], ALLOWED_LEVELS, 'lower');
  if (level) out['level'] = level;
  const eventType = pickClosed(event['type'], ALLOWED_EVENT_TYPES, 'lower');
  if (eventType) out['type'] = eventType;
  const logger = pickClosed(event['logger'], ALLOWED_LOGGERS);
  if (logger) out['logger'] = logger;
  const environment = pickClosed(event['environment'], ALLOWED_ENVIRONMENTS, 'lower');
  if (environment) out['environment'] = environment;
  const release = pickRelease(event['release']);
  if (release) out['release'] = release;

  const sdk = scrubSdk(event['sdk']);
  if (sdk) out['sdk'] = sdk;

  /** @type {Record<string, unknown> | undefined} */
  let scrubbedRequest;
  if (
    event['request'] &&
    typeof event['request'] === 'object' &&
    !Array.isArray(event['request'])
  ) {
    scrubbedRequest = scrubRequest(/** @type {Record<string, unknown>} */ (event['request']));
    out['request'] = scrubbedRequest;
  }
  const reqMethod =
    scrubbedRequest && typeof scrubbedRequest['method'] === 'string'
      ? scrubbedRequest['method']
      : undefined;

  const transaction = scrubTransaction(event['transaction'], reqMethod);
  if (transaction) out['transaction'] = transaction;

  if ('message' in event && event['message'] !== undefined) {
    out['message'] =
      typeof event['message'] === 'string'
        ? '[redacted message]'
        : { formatted: '[redacted message]' };
  }
  if ('logentry' in event && event['logentry'] !== undefined) {
    out['logentry'] = {
      message: '[redacted logentry]',
      formatted: '[redacted logentry]',
    };
  }

  const exception = scrubException(event['exception']);
  if (exception) out['exception'] = exception;

  const threads = scrubThreads(event['threads']);
  if (threads) out['threads'] = threads;

  if (event['tags'] && typeof event['tags'] === 'object' && !Array.isArray(event['tags'])) {
    out['tags'] = scrubTags(/** @type {Record<string, unknown>} */ (event['tags']));
  }

  if (event['extra'] && typeof event['extra'] === 'object' && !Array.isArray(event['extra'])) {
    out['extra'] = scrubExtra(/** @type {Record<string, unknown>} */ (event['extra']));
  }

  const contexts = scrubContexts(event['contexts']);
  if (contexts) out['contexts'] = contexts;

  if (Array.isArray(event['breadcrumbs'])) {
    out['breadcrumbs'] = event['breadcrumbs']
      .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
      .map((item) => beforeBreadcrumbScrub(/** @type {Record<string, unknown>} */ (item), nowMs));
  } else if (
    event['breadcrumbs'] &&
    typeof event['breadcrumbs'] === 'object' &&
    Array.isArray(/** @type {Record<string, unknown>} */ (event['breadcrumbs'])['values'])
  ) {
    const values = /** @type {unknown[]} */ (
      /** @type {Record<string, unknown>} */ (event['breadcrumbs'])['values']
    );
    out['breadcrumbs'] = {
      values: values
        .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => beforeBreadcrumbScrub(/** @type {Record<string, unknown>} */ (item), nowMs)),
    };
  }

  const spans = scrubSpans(event['spans'], nowMs);
  if (spans) out['spans'] = spans;

  return out;
}

/**
 * Parses a Sentry DSN into its envelope URL and auth header without logging credentials.
 * @param {string} dsn Sentry public DSN.
 * @returns {{ envelopeUrl: string, authHeader: string }} Envelope endpoint and auth header.
 */
export function parseSentryDsn(dsn) {
  const parsed = new URL(dsn);
  const publicKey = parsed.username;
  const projectId = parsed.pathname.replace(/^\/+/, '');
  if (!publicKey || !projectId) {
    throw new Error('CLINIC_SENTRY_DSN is missing public key or project ID.');
  }
  return {
    envelopeUrl: `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/`,
    authHeader: `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=atelier-telemetry-proof/0.1.0`,
  };
}

/**
 * Runs `beforeSendScrub` and serializes a Sentry envelope.
 * @param {Record<string, unknown>} rawEvent Candidate Sentry event before scrubbing.
 * @param {number} [nowMs] Reference wall-clock time in milliseconds.
 * @returns {{ event: Record<string, unknown>, envelope: string }} Scrubbed event and wire envelope.
 */
export function prepareScrubbedEnvelope(rawEvent, nowMs = Date.now()) {
  if (SEND_DEFAULT_PII) {
    throw new Error('SEND_DEFAULT_PII must remain false.');
  }
  const event = beforeSendScrub(rawEvent, nowMs);
  const eventId = typeof event['event_id'] === 'string' ? event['event_id'] : '';
  const itemBody = JSON.stringify(event);
  const envelope =
    `${JSON.stringify({ event_id: eventId, sent_at: new Date(nowMs).toISOString() })}\n` +
    `${JSON.stringify({ type: 'event', length: Buffer.byteLength(itemBody, 'utf8') })}\n` +
    `${itemBody}\n`;
  return { event, envelope };
}
