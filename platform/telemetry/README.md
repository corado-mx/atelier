# Clinic Telemetry Stack (`platform/telemetry`)

Local observability stack and Sentry wiring for the Consultorio clinic app (`apps/clinic`).

- **Traces, metrics, logs:** local Grafana LGTM stack (`grafana/otel-lgtm`, pinned by digest) exposing OTLP/HTTP on `127.0.0.1:4318` and Grafana on `127.0.0.1:3000`.
- **Alert event bridge:** local webhook receiver (`platform/telemetry/scripts/alert-webhook.mjs`, also run inside `compose.yml` on `127.0.0.1:4319`) that appends one deduplicated `alert.fired` JSON line per firing Grafana alert to `platform/events/<env>.jsonl`.
- **Errors:** real Sentry project `consultorio-demo` (platform `rust`) in the `corado-mx` organization, with its DSN stored only in Bitwarden (`dev-test` → `CLINIC_SENTRY_DSN`).

## Ownership & boundaries

- `platform/telemetry/**` owns the local Grafana LGTM stack, dashboard and alert provisioning, the alert webhook receiver, and the Sentry setup/scrubbing/proof scripts.
- `platform/cli` and `platform/events/README.md` belong to COR-141 (`atelier-platform`). The alert webhook appends `alert.fired` lines to `platform/events/<env>.jsonl` using COR-141's `PlatformEvent` schema (`v: 1`, `id: evt_<uuid>`, `kind: "alert.fired"`, `time`, `env`, `digest`, `requirements`, `payload`), where `digest` comes from `ATELIER_RELEASE_DIGEST` (or `null` when unknown).
- Turning an `alert.fired` event into a Linear issue belongs to the build side (`atelier`), not `platform/telemetry`: telemetry's responsibility ends once the `alert.fired` line is written.

## 1. Start and stop the local stack

Create `platform/events` as your user and pass the real host `UID`/`GID` (or let `prove-telemetry.mjs --up` pass `process.getuid()`/`process.getgid()` automatically) so the `alert-webhook` container never creates root-owned event files:

```sh
mkdir -p platform/events
env UID="$(id -u)" GID="$(id -g)" ATELIER_RELEASE_DIGEST="${ATELIER_RELEASE_DIGEST:-}" \
  docker compose -f platform/telemetry/compose.yml up -d
```

Stop and remove containers (volumes are ephemeral):

```sh
docker compose -f platform/telemetry/compose.yml down -v
```

### Localhost endpoints

| Service        | URL                     | Notes                                                       |
| -------------- | ----------------------- | ----------------------------------------------------------- |
| Grafana UI/API | `http://127.0.0.1:3000` | Default credentials `admin` / `admin` (anonymous enabled)   |
| OTLP/HTTP      | `http://127.0.0.1:4318` | `/v1/traces`, `/v1/metrics`, `/v1/logs`                     |
| Alert webhook  | `http://127.0.0.1:4319` | `GET /healthz`, `POST /webhook` → `platform/events/*.jsonl` |

Ports bind to `127.0.0.1` only. `prove-telemetry.mjs` refuses any `GRAFANA_URL`, `ALERT_WEBHOOK_URL`, or `OTEL_EXPORTER_OTLP_ENDPOINT` outside `127.0.0.1`, `localhost`, or `[::1]`.

## 2. Provisioned dashboard and alerts

Grafana loads provisioning files from `platform/telemetry/grafana/provisioning/` on startup:

- **Dashboard (`clinic-overview` — Consultorio Clinic Telemetry):**
  - Bookings per hour: `appointments_booked_total{outcome!="conflict"}`
  - Booking conflicts rate (% over 1 h): `appointments_booked_total{outcome="conflict"}` over `appointments_booked_total`
  - Patient search p95 latency: `patient_search_seconds_bucket` (0.3 s SLO threshold)
  - Audit entries rate & count: `audit_entries_total`
  - Reminders sent rate & count: `reminders_sent_total`
  - HTTP latency (p50 / p95) by route: `http_server_request_duration_seconds_bucket`
  - HTTP errors (4xx / 5xx) by route: `http_server_request_duration_seconds_count`
  - Clinic activity counters: `patients_registered_total`, `consents_withdrawn_total`, `appointments_cancelled_total`, `authorization_denied_total`, `logins_total`
- **Alert rules (`clinic-alerts`, `execErrState: Error`):**
  - `patient_search_p95_high` (`CLN-1.2`): `patient_search_seconds` p95 `> 0.3 s` over `15m`
  - `booking_conflicts_high` (`CLN-2.1`): booking conflicts `> 5%` over `1h`
- **Contact point & routing (`atelier-events-webhook`):**
  - Posts firing alerts to `http://alert-webhook:4319/webhook`
  - Deduplicates on `(fingerprint, startsAt)` so `repeat_interval` never writes duplicate lines
  - Appends one `alert.fired` `PlatformEvent` JSONL record (`v: 1`, `id: evt_<uuid>`, `kind`, `time`, `env`, `digest`, `requirements`, `payload`) per firing alert to `platform/events/<env>.jsonl` (default `env=candidate`, overridden by alert label `env` or `ATELIER_ENV`).

### Expected clinic metric contract

Emit these OTLP metric names and attributes from `apps/clinic` so the dashboard and alert rules match out of the box:

| Requirement | Metric name                            | Type      | Key attributes / labels                                          |
| ----------- | -------------------------------------- | --------- | ---------------------------------------------------------------- |
| `CLN-1.1`   | `patients_registered_total`            | Counter   | `env`                                                            |
| `CLN-1.2`   | `patient_search_seconds`               | Histogram | `env` (unit `s`, buckets covering `0.05..2.0`)                   |
| `CLN-1.3`   | `authorization_denied_total`           | Counter   | `env`, `resource`                                                |
| `CLN-1.4`   | `audit_entries_total`                  | Counter   | `env`, `action`                                                  |
| `CLN-1.5`   | `consents_withdrawn_total`             | Counter   | `env`                                                            |
| `CLN-2.1`   | `appointments_booked_total`            | Counter   | `env`, `outcome` (`"booked"` or `"conflict"`)                    |
| `CLN-2.2`   | `appointments_cancelled_total`         | Counter   | `env`                                                            |
| `CLN-2.3`   | `reminders_sent_total`                 | Counter   | `env`, `channel`                                                 |
| `CLN-3.1`   | `logins_total`                         | Counter   | `env`, `outcome` (`"success"` or `"failed"`)                     |
| HTTP        | `http_server_request_duration_seconds` | Histogram | `http_route`, `http_request_method`, `http_response_status_code` |

## 3. Environment variables & secrets policy

### Secrets & CI policy

- **Never use Sentry, Linear, or Bitwarden tokens in `pull_request`, `pull_request_target`, or fork jobs.** Any task that requires `SENTRY_AUTH_TOKEN`, `CLINIC_SENTRY_DSN`, Linear tokens, or `BWS_ACCESS_TOKEN` runs locally (via `bws run`) or later in a protected `workflow_dispatch` environment on `main`. Both `setup-sentry.mjs` and the Sentry phase of `prove-telemetry.mjs` refuse to run in CI unless `GITHUB_EVENT_NAME=workflow_dispatch`.
- Never commit DSNs or tokens to git and never echo them to logs.

### Local app environment

Set these non-secret OpenTelemetry variables in the clinic app's local environment (`.env` or compose):

```dotenv
OTEL_SERVICE_NAME=consultorio
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_RESOURCE_ATTRIBUTES=deployment.environment=candidate
```

Inject `CLINIC_SENTRY_DSN` from Bitwarden via `bws run`:

```sh
set -a
. ~/.local/share/corado-mx/pending-secrets/bws.env
set +a
bws run -- ./scripts/run-clinic.sh
```

> `bws run` passes arguments through `sh`; always invoke a script file rather than an inline command string with shell quoting.

To provision (or refresh) the Sentry project `consultorio-demo`, apply server-side scrubbing (`dataScrubber`, `dataScrubberDefaults`, `scrubIPAddresses`, `sensitiveFields`), and store `CLINIC_SENTRY_DSN` in Bitwarden `dev-test`:

```sh
set -a
. ~/.local/share/corado-mx/pending-secrets/bws.env
set +a
SENTRY_ORG=corado-mx SENTRY_TEAM=corado-mx \
  bws run -- platform/telemetry/scripts/setup-sentry.mjs
```

`setup-sentry.mjs` requires an `https:` `sentry.io` host, explicit `SENTRY_ORG` and `SENTRY_TEAM` (no fallback), and a `SENTRY_AUTH_TOKEN` with `project:write` (or `project:admin`).

## 4. Sketch: initialising Sentry in a Laravel Rust app (closed-set PII scrubbing)

> **Sketch only:** `apps/clinic` is built in a parallel ticket. Apply and adapt this snippet there; keep `#![forbid(unsafe_code)]` and zero `unwrap`/`expect`.

Because `consultorio-demo` is a real Sentry project, **no personal or clinical data may leave the app**:

- Set `send_default_pii: false`.
- Rebuild every event and breadcrumb from **closed sets of allowed values** (`before_send` + `before_breadcrumb`) — anything not in its closed set is dropped:
  - `environment` ∈ `{local, candidate}`; `level` ∈ Sentry levels; HTTP `method` ∈ standard methods; `status_code` ∈ `100..=599`; `service`, `component`, `logger`, `operation`, `requirement_id`, `op`, breadcrumb `category`/`reason`, `sdk.name`, `os.name`, `runtime.name` from fixed lists only.
  - Drop `server_name`, `dist`, `user-agent`, `tracestate`, `host`, `fingerprint`, `sdk.integrations`, numeric free fields, and every free-text field.
  - `release` matches exact `clinic@<semver>` (checked before any e-mail logic).
  - Transactions normalize to `<METHOD> <route template>` from the app's known routes (`/`, `/login`, `/pacientes`, `/pacientes/nuevo`, `/pacientes/{id}`, `/pacientes/{id}/notas`, `/agenda`, `/citas/{id}`, `/recordatorios`, `/up`, `/ready`), or `<METHOD> {unknown}`.
  - Request IDs keep exact UUIDs or 32-hex only (skipping any phone pattern check).
  - Timestamps must fall within ±1 day of `now`.
  - Code-derived exception types and frame functions are kept only under our crate prefixes (`app::`, `clinic::`, `agenda_core::`) or Rust `std::`/`core::`/`alloc::`/`tokio::`/`axum::` (allowing `{{closure}}`, generics `<…>`, and `::`); frame filenames are kept only under `src/` or `crates/` ending in `.rs`.
- **Residual risk:** because exception types and frame function names under `app::`, `clinic::`, and `agenda_core::` are preserved for grouping, a developer could still leak personal data if they named a Rust type or function after a patient.
- Configure `sentry::integrations::tracing::layer()` with `event_mapper` so raw `tracing` event fields are never forwarded to Sentry.

Add the `opentelemetry` feature on `laravel-rust` and the `sentry` crate (`0.49` with `tracing`) in `apps/clinic/Cargo.toml`:

```toml
[dependencies]
laravel-rust = { version = "0.6", features = ["database-postgres", "redis", "sqs", "opentelemetry"] }
sentry = { version = "0.49", features = ["tracing"] }
```

Initialise Sentry once as a process-wide singleton after `.env` has loaded (for example in `apps/clinic/src/telemetry.rs`, called right before `app::configure().run()` in `apps/clinic/src/main.rs`):

```rust
#![forbid(unsafe_code)]

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime};

use sentry::integrations::tracing as sentry_tracing;
use sentry::protocol::{
    Breadcrumb, ClientSdkInfo, Context, Event, Exception, Frame, Level, LogEntry, Map, Mechanism,
    OsContext, Request, RuntimeContext, Stacktrace, TraceContext, Value,
};

static SENTRY_GUARD: OnceLock<sentry::ClientInitGuard> = OnceLock::new();

const ONE_DAY: Duration = Duration::from_secs(86_400);

const ALLOWED_ENVIRONMENTS: &[&str] = &["local", "candidate"];
const ALLOWED_HTTP_METHODS: &[&str] = &["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"];
const ALLOWED_SERVICES: &[&str] = &["clinic", "consultorio"];
const ALLOWED_COMPONENTS: &[&str] = &[
    "clinic", "clinic::agenda", "clinic::audit", "clinic::auth",
    "clinic::http", "clinic::patients", "clinic::reminders", "clinic::telemetry",
];
const ALLOWED_LOGGERS: &[&str] = ALLOWED_COMPONENTS;
const ALLOWED_OPERATIONS: &[&str] = &[
    "appointment.book", "appointment.cancel", "appointment.reschedule",
    "audit.write", "auth.deny", "auth.login", "consent.withdraw",
    "patient.read", "patient.register", "patient.search", "reminder.send",
];
const ALLOWED_REQUIREMENT_IDS: &[&str] = &[
    "CLN-1.1", "CLN-1.2", "CLN-1.3", "CLN-1.4", "CLN-1.5",
    "CLN-2.1", "CLN-2.2", "CLN-2.3", "CLN-3.1",
];
const ALLOWED_SENTRY_OPS: &[&str] = &[
    "db", "db.redis", "db.sql.query", "function", "http.client", "http.server",
    "middleware", "queue.process", "queue.publish", "queue.task",
    "serialize", "task", "template.render",
];
const ALLOWED_BREADCRUMB_CATEGORIES: &[&str] = &[
    "agenda", "audit", "auth", "console", "db", "db.query",
    "http", "navigation", "patients", "reminders", "telemetry",
];
const ALLOWED_BREADCRUMB_REASONS: &[&str] = &[
    "consent_required", "db_error", "forbidden", "not_found",
    "rate_limited", "slot_taken", "timeout", "unauthorized", "validation_failed",
];
const ALLOWED_ACCEPT: &[&str] = &["*/*", "application/json", "text/html", "text/plain"];
const ALLOWED_CONTENT_TYPE: &[&str] = &[
    "application/json", "application/x-www-form-urlencoded",
    "multipart/form-data", "text/html", "text/plain",
];
const ALLOWED_SDK_NAMES: &[&str] = &["sentry.rust"];
const ALLOWED_OS_NAMES: &[&str] = &[
    "Alpine Linux", "Darwin", "Debian", "FreeBSD", "Linux", "macOS", "Ubuntu", "Windows",
];
const ALLOWED_RUNTIME_NAMES: &[&str] = &["axum", "rust", "rustc", "tokio"];
const ALLOWED_MECHANISMS: &[&str] = &["anyhow", "db", "generic", "http", "panic", "tracing"];
const ALLOWED_CODE_PREFIXES: &[&str] = &[
    "app::", "clinic::", "agenda_core::", "std::", "core::", "alloc::", "tokio::", "axum::",
];

fn is_semver(s: &str) -> bool {
    let mut parts = s.split('.');
    let Some(major) = parts.next() else { return false };
    let Some(minor) = parts.next() else { return false };
    let patch = parts.next();
    if parts.next().is_some() {
        return false;
    }
    let ok_num = |p: &str| !p.is_empty() && p.len() <= 3 && p.bytes().all(|b| b.is_ascii_digit());
    ok_num(major) && ok_num(minor) && patch.map_or(true, ok_num)
}

fn is_valid_release(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("clinic@") else {
        return false;
    };
    let (core, pre) = match rest.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (rest, None),
    };
    let mut nums = core.split('.');
    let (Some(a), Some(b), Some(c), None) = (nums.next(), nums.next(), nums.next(), nums.next()) else {
        return false;
    };
    let ok_num = |p: &str| !p.is_empty() && p.len() <= 3 && p.bytes().all(|x| x.is_ascii_digit());
    if !(ok_num(a) && ok_num(b) && ok_num(c)) {
        return false;
    }
    match pre {
        None => true,
        Some(tag) => {
            let Some((kind, num)) = tag.split_once('.') else { return false };
            matches!(kind, "alpha" | "beta" | "rc") && ok_num(num)
        }
    }
}

fn is_request_id(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() == 32 {
        return bytes.iter().all(u8::is_ascii_hexdigit);
    }
    if bytes.len() == 36 {
        return bytes.iter().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => *b == b'-',
            _ => b.is_ascii_hexdigit(),
        });
    }
    false
}

fn is_traceparent(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 55
        && b.iter().enumerate().all(|(i, ch)| match i {
            2 | 35 | 52 => *ch == b'-',
            _ => ch.is_ascii_hexdigit(),
        })
}

fn is_within_one_day(ts: SystemTime, now: SystemTime) -> bool {
    match now.duration_since(ts) {
        Ok(d) => d <= ONE_DAY,
        Err(e) => e.duration() <= ONE_DAY,
    }
}

/// Maps any raw URL/path to one of the clinic app's known route templates, or `{unknown}`.
pub fn normalize_known_route(raw: &str) -> &'static str {
    let trimmed = raw.trim();
    let path = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let after = trimmed.find("://").map_or(0, |i| i + 3);
        let rest = trimmed.get(after..).unwrap_or("");
        rest.find('/').and_then(|i| rest.get(i..)).unwrap_or("")
    } else {
        trimmed
    };
    let path = path.split(['?', '#']).next().unwrap_or("");
    let path = if path.len() > 1 { path.trim_end_matches('/') } else { path };
    if path == "/" {
        return "/";
    }
    let Some(stripped) = path.strip_prefix('/') else {
        return "{unknown}";
    };
    let parts: Vec<&str> = stripped.split('/').collect();
    match parts.as_slice() {
        ["login"] => "/login",
        ["pacientes"] => "/pacientes",
        ["agenda"] => "/agenda",
        ["recordatorios"] => "/recordatorios",
        ["up"] => "/up",
        ["ready"] => "/ready",
        ["pacientes", "nuevo"] => "/pacientes/nuevo",
        ["pacientes", id] if !id.is_empty() => "/pacientes/{id}",
        ["citas", id] if !id.is_empty() => "/citas/{id}",
        ["pacientes", id, "notas"] if !id.is_empty() => "/pacientes/{id}/notas",
        _ => "{unknown}",
    }
}

fn is_allowed_code_symbol(s: &str) -> bool {
    if s.is_empty() || s.len() > 160 || s.contains("..") {
        return false;
    }
    let probe = s.strip_prefix('<').unwrap_or(s);
    if !ALLOWED_CODE_PREFIXES.iter().any(|p| probe.starts_with(p)) {
        return false;
    }
    let allowed_token_byte = |b: u8| {
        b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'_' | b':' | b'<' | b'>' | b'(' | b')' | b'{' | b'}' | b',' | b'&' | b'\'' | b'*' | b'+' | b'[' | b']' | b'#' | b'-'
            )
    };
    let mut parts = s.split(' ').peekable();
    while let Some(part) = parts.next() {
        if part.is_empty() || !part.bytes().all(allowed_token_byte) {
            return false;
        }
        if let Some(&next) = parts.peek() {
            let valid_space = part.ends_with(',') || part == "as" || next == "as";
            if !valid_space {
                return false;
            }
        }
    }
    true
}

fn is_allowed_frame_filename(s: &str) -> bool {
    s.len() <= 128
        && !s.contains("..")
        && (s.starts_with("src/") || s.starts_with("crates/"))
        && s.ends_with(".rs")
        && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'/' | b'-' | b'.'))
}

fn pick_closed<'a>(val: &str, allowed: &'a [&'a str]) -> Option<&'a str> {
    allowed.iter().copied().find(|entry| entry.eq_ignore_ascii_case(val))
}

/// Sentry `before_breadcrumb` hook: rebuilds a fresh breadcrumb strictly from closed sets.
pub fn scrub_breadcrumb(crumb: Breadcrumb) -> Option<Breadcrumb> {
    let now = SystemTime::now();
    let mut data = Map::new();
    for (k, v) in &crumb.data {
        match (k.as_str(), v) {
            ("status_code", Value::Number(n)) => {
                if let Some(code) = n.as_u64().filter(|c| (100..=599).contains(c)) {
                    data.insert(k.clone(), Value::Number(code.into()));
                }
            }
            ("method" | "http_method", Value::String(s)) => {
                if let Some(m) = pick_closed(s, ALLOWED_HTTP_METHODS) {
                    data.insert(k.clone(), Value::String(m.to_owned()));
                }
            }
            ("category", Value::String(s)) => {
                if let Some(c) = pick_closed(s, ALLOWED_BREADCRUMB_CATEGORIES) {
                    data.insert(k.clone(), Value::String(c.to_owned()));
                }
            }
            ("reason", Value::String(s)) => {
                if let Some(r) = pick_closed(s, ALLOWED_BREADCRUMB_REASONS) {
                    data.insert(k.clone(), Value::String(r.to_owned()));
                }
            }
            ("url" | "route", Value::String(s)) => {
                data.insert(k.clone(), Value::String(normalize_known_route(s).to_owned()));
            }
            _ => {}
        }
    }
    Some(Breadcrumb {
        timestamp: if is_within_one_day(crumb.timestamp, now) { crumb.timestamp } else { now },
        ty: if matches!(crumb.ty.as_str(), "default" | "debug" | "error" | "http" | "info" | "navigation" | "query" | "transaction" | "ui" | "user") {
            crumb.ty
        } else {
            "default".to_owned()
        },
        category: crumb.category.as_deref().and_then(|c| pick_closed(c, ALLOWED_BREADCRUMB_CATEGORIES)).map(str::to_owned),
        level: crumb.level,
        message: crumb.message.map(|_| "[redacted breadcrumb]".to_owned()),
        data,
    })
}

/// Sentry `before_send` hook: rebuilds a fresh `Event` strictly from closed sets of allowed values.
pub fn scrub_event(event: Event<'static>) -> Option<Event<'static>> {
    let now = SystemTime::now();
    let mut rebuilt = Event::new();
    rebuilt.event_id = event.event_id;
    rebuilt.timestamp = if is_within_one_day(event.timestamp, now) { event.timestamp } else { now };
    rebuilt.level = event.level;
    rebuilt.platform = "rust".into();
    rebuilt.environment = event
        .environment
        .as_deref()
        .and_then(|e| pick_closed(e, ALLOWED_ENVIRONMENTS))
        .map(Cow::Borrowed);
    rebuilt.logger = event
        .logger
        .as_deref()
        .and_then(|l| pick_closed(l, ALLOWED_LOGGERS))
        .map(str::to_owned);
    rebuilt.release = event
        .release
        .filter(|r| is_valid_release(r))
        .map(|r| Cow::Owned(r.into_owned()));

    // Rebuild SDK from closed set only; drop sdk.integrations and sdk.packages.
    rebuilt.sdk = event.sdk.and_then(|sdk| {
        let name = pick_closed(&sdk.name, ALLOWED_SDK_NAMES)?;
        if !is_semver(&sdk.version) {
            return None;
        }
        Some(Cow::Owned(ClientSdkInfo {
            name: name.to_owned(),
            version: sdk.version,
            integrations: Vec::new(),
            packages: Vec::new(),
        }))
    });

    // Drop server_name, dist, fingerprint, user.
    rebuilt.message = event.message.map(|_| "[redacted message]".to_owned());
    rebuilt.logentry = event.logentry.map(|_| LogEntry {
        message: "[redacted logentry]".to_owned(),
        params: Vec::new(),
    });

    let mut req_method: Option<&'static str> = None;
    if let Some(req) = event.request {
        req_method = req.method.as_deref().and_then(|m| pick_closed(m, ALLOWED_HTTP_METHODS));
        let mut headers = BTreeMap::new();
        for (k, v) in req.headers {
            match k.to_ascii_lowercase().as_str() {
                "accept" => {
                    let base = v.split(';').next().unwrap_or("").trim();
                    if let Some(ok) = pick_closed(base, ALLOWED_ACCEPT) {
                        headers.insert("accept".to_owned(), ok.to_owned());
                    }
                }
                "content-type" => {
                    let base = v.split(';').next().unwrap_or("").trim();
                    if let Some(ok) = pick_closed(base, ALLOWED_CONTENT_TYPE) {
                        headers.insert("content-type".to_owned(), ok.to_owned());
                    }
                }
                "traceparent" if is_traceparent(&v) => {
                    headers.insert("traceparent".to_owned(), v.to_ascii_lowercase());
                }
                "x-request-id" if is_request_id(v.trim()) => {
                    headers.insert("x-request-id".to_owned(), v.trim().to_ascii_lowercase());
                }
                _ => {}
            }
        }
        rebuilt.request = Some(Request {
            method: req_method.map(str::to_owned),
            url: req.url.and_then(|u| {
                let route = normalize_known_route(u.path());
                let path = if route.starts_with('/') { route } else { "/{unknown}" };
                format!("http://local{path}").parse().ok()
            }),
            headers,
            ..Default::default()
        });
    }

    rebuilt.transaction = event.transaction.as_deref().and_then(|tx| {
        if let Some((m, path)) = tx.trim().split_once(' ') {
            if let Some(method) = pick_closed(m, ALLOWED_HTTP_METHODS) {
                return Some(format!("{method} {}", normalize_known_route(path)));
            }
        }
        req_method.map(|m| format!("{m} {}", normalize_known_route(tx)))
    });

    rebuilt.exception.values = event
        .exception
        .values
        .into_iter()
        .map(|exc| {
            let stacktrace = exc.stacktrace.map(|st| Stacktrace {
                frames: st
                    .frames
                    .into_iter()
                    .map(|f| Frame {
                        filename: f.filename.filter(|p| is_allowed_frame_filename(p)),
                        function: f.function.filter(|n| is_allowed_code_symbol(n)),
                        module: f.module.filter(|m| is_allowed_code_symbol(m)),
                        lineno: f.lineno.filter(|n| (1..=1_000_000).contains(n)),
                        colno: f.colno.filter(|n| (1..=1_000_000).contains(n)),
                        in_app: f.in_app,
                        ..Default::default()
                    })
                    .collect(),
                ..Default::default()
            });
            Exception {
                ty: if is_allowed_code_symbol(&exc.ty) { exc.ty } else { "clinic::RedactedError".to_owned() },
                value: Some("[redacted exception]".to_owned()),
                module: exc.module.filter(|m| is_allowed_code_symbol(m)),
                mechanism: exc.mechanism.map(|m| Mechanism {
                    ty: pick_closed(&m.ty, ALLOWED_MECHANISMS).unwrap_or("generic").to_owned(),
                    handled: m.handled,
                    synthetic: m.synthetic,
                    ..Default::default()
                }),
                stacktrace,
                ..Default::default()
            }
        })
        .collect();

    for (k, v) in event.tags {
        match k.as_str() {
            "service" => if let Some(ok) = pick_closed(&v, ALLOWED_SERVICES) { rebuilt.tags.insert(k, ok.to_owned()); },
            "env" => if let Some(ok) = pick_closed(&v, ALLOWED_ENVIRONMENTS) { rebuilt.tags.insert(k, ok.to_owned()); },
            "component" => if let Some(ok) = pick_closed(&v, ALLOWED_COMPONENTS) { rebuilt.tags.insert(k, ok.to_owned()); },
            "operation" => if let Some(ok) = pick_closed(&v, ALLOWED_OPERATIONS) { rebuilt.tags.insert(k, ok.to_owned()); },
            "requirement_id" => if let Some(ok) = pick_closed(&v, ALLOWED_REQUIREMENT_IDS) { rebuilt.tags.insert(k, ok.to_owned()); },
            "http_method" => if let Some(ok) = pick_closed(&v, ALLOWED_HTTP_METHODS) { rebuilt.tags.insert(k, ok.to_owned()); },
            "status_code" => if v.parse::<u16>().is_ok_and(|c| (100..=599).contains(&c)) { rebuilt.tags.insert(k, v); },
            "route" => { rebuilt.tags.insert(k, normalize_known_route(&v).to_owned()); }
            _ => {}
        }
    }

    for (k, v) in event.extra {
        match (k.as_str(), v) {
            ("service", Value::String(s)) => if let Some(ok) = pick_closed(&s, ALLOWED_SERVICES) { rebuilt.extra.insert(k, Value::String(ok.to_owned())); },
            ("component", Value::String(s)) => if let Some(ok) = pick_closed(&s, ALLOWED_COMPONENTS) { rebuilt.extra.insert(k, Value::String(ok.to_owned())); },
            ("operation", Value::String(s)) => if let Some(ok) = pick_closed(&s, ALLOWED_OPERATIONS) { rebuilt.extra.insert(k, Value::String(ok.to_owned())); },
            ("route", Value::String(s)) => { rebuilt.extra.insert(k, Value::String(normalize_known_route(&s).to_owned())); }
            ("request_id", Value::String(s)) if is_request_id(s.trim()) => { rebuilt.extra.insert(k, Value::String(s.trim().to_ascii_lowercase())); }
            ("status_code", Value::Number(n)) => if let Some(c) = n.as_u64().filter(|c| (100..=599).contains(c)) { rebuilt.extra.insert(k, Value::Number(c.into())); },
            _ => {}
        }
    }

    // Rebuild OS, runtime, trace, and clinic contexts from closed sets only (never copy unchecked).
    for (name, ctx) in event.contexts {
        match (name.as_str(), ctx) {
            ("os", Context::Os(os)) => {
                let checked_name = os.name.as_deref().and_then(|n| pick_closed(n, ALLOWED_OS_NAMES)).map(str::to_owned);
                let checked_ver = os.version.filter(|v| is_semver(v));
                if checked_name.is_some() || checked_ver.is_some() {
                    rebuilt.contexts.insert(name, Context::Os(Box::new(OsContext {
                        name: checked_name,
                        version: checked_ver,
                        ..Default::default()
                    })));
                }
            }
            ("runtime", Context::Runtime(rt)) => {
                let checked_name = rt.name.as_deref().and_then(|n| pick_closed(n, ALLOWED_RUNTIME_NAMES)).map(str::to_owned);
                let checked_ver = rt.version.filter(|v| is_semver(v));
                if checked_name.is_some() || checked_ver.is_some() {
                    rebuilt.contexts.insert(name, Context::Runtime(Box::new(RuntimeContext {
                        name: checked_name,
                        version: checked_ver,
                        ..Default::default()
                    })));
                }
            }
            ("trace", Context::Trace(tr)) => {
                let checked = TraceContext {
                    trace_id: tr.trace_id,
                    span_id: tr.span_id,
                    parent_span_id: tr.parent_span_id,
                    op: tr.op.as_deref().and_then(|o| pick_closed(o, ALLOWED_SENTRY_OPS)).map(str::to_owned),
                    status: tr.status,
                    ..Default::default()
                };
                rebuilt.contexts.insert(name, Context::Trace(Box::new(checked)));
            }
            ("clinic", Context::Other(map)) => {
                let mut filtered = Map::new();
                for (k, v) in map {
                    match (k.as_str(), v) {
                        ("service", Value::String(s)) => if let Some(ok) = pick_closed(&s, ALLOWED_SERVICES) { filtered.insert(k, Value::String(ok.to_owned())); },
                        ("component", Value::String(s)) => if let Some(ok) = pick_closed(&s, ALLOWED_COMPONENTS) { filtered.insert(k, Value::String(ok.to_owned())); },
                        ("operation", Value::String(s)) => if let Some(ok) = pick_closed(&s, ALLOWED_OPERATIONS) { filtered.insert(k, Value::String(ok.to_owned())); },
                        ("route", Value::String(s)) => { filtered.insert(k, Value::String(normalize_known_route(&s).to_owned())); }
                        ("status_code", Value::Number(n)) => if let Some(c) = n.as_u64().filter(|c| (100..=599).contains(c)) { filtered.insert(k, Value::Number(c.into())); },
                        _ => {}
                    }
                }
                if !filtered.is_empty() {
                    rebuilt.contexts.insert(name, Context::Other(filtered));
                }
            }
            _ => {}
        }
    }

    rebuilt.breadcrumbs = event.breadcrumbs.into_iter().filter_map(scrub_breadcrumb).collect::<Vec<_>>().into();
    Some(rebuilt)
}

/// Builds a `sentry_tracing` layer that never forwards raw tracing field values to Sentry.
pub fn sentry_tracing_layer<S>() -> sentry_tracing::SentryLayer<S>
where
    S: tracing::Subscriber + for<'a> tracing_subscriber::registry::LookupSpan<'a>,
{
    sentry_tracing::layer()
        .event_filter(|md| match *md.level() {
            tracing::Level::ERROR => sentry_tracing::EventFilter::Event,
            _ => sentry_tracing::EventFilter::Ignore,
        })
        .event_mapper(|event, _ctx| {
            let mut sentry_event = Event::new();
            sentry_event.level = Level::Error;
            sentry_event.logger = pick_closed(event.metadata().target(), ALLOWED_LOGGERS).map(str::to_owned);
            sentry_event.message = Some("[redacted tracing error]".to_owned());
            sentry_event
        })
}

/// Initialises the Sentry SDK once after `.env` has loaded.
/// No-ops when `CLINIC_SENTRY_DSN` is absent or blank (e.g. offline tests).
pub fn init_sentry() {
    let Ok(dsn) = std::env::var("CLINIC_SENTRY_DSN") else { return };
    let trimmed = dsn.trim();
    if trimmed.is_empty() {
        return;
    }
    let environment = std::env::var("APP_ENV")
        .ok()
        .and_then(|v| pick_closed(v.trim(), ALLOWED_ENVIRONMENTS))
        .map(Cow::Borrowed);

    let _ = SENTRY_GUARD.get_or_init(|| {
        sentry::init((
            trimmed.to_owned(),
            sentry::ClientOptions {
                release: sentry::release_name!(),
                environment,
                send_default_pii: false,
                before_send: Some(Arc::new(scrub_event)),
                before_breadcrumb: Some(Arc::new(scrub_breadcrumb)),
                traces_sample_rate: 0.0,
                ..Default::default()
            },
        ))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_format_valid_canaries_and_keeps_valid_release_route_uuid_and_closure() {
        let canaries = [
            "maria-lopez",
            "vih-positivo",
            "JuanPerezError",
            "tel_55_1234_5678",
            "juanperez",
            "juanperez.example.com",
            "KzUyNTUxMjM0NTY3OA",
            "anVhbi5wZXJlekBjbGluaWNhLm14",
            "MariaOS",
            "maria-rt",
            "MariaIntegration",
            "sentry.maria",
            "maria-agent",
            "98765",
            "1700000000",
        ];
        let mut probe = Event::new();
        probe.timestamp = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        probe.environment = Some("juanperez".into());
        probe.logger = Some("maria-lopez".to_owned());
        probe.release = Some("maria-lopez@1.0.0".into());
        probe.server_name = Some("juanperez.example.com".into());
        probe.dist = Some("tel_55_1234_5678".into());
        probe.fingerprint = Cow::Owned(vec!["juanperez".into(), "maria-lopez".into()]);
        probe.sdk = Some(Cow::Owned(ClientSdkInfo {
            name: "sentry.maria".to_owned(),
            version: "0.49.0".to_owned(),
            integrations: vec!["MariaIntegration".to_owned()],
            packages: Vec::new(),
        }));
        probe.transaction = Some("GET /pacientes/maria-lopez/secreto".to_owned());
        probe.request = Some(Request {
            method: Some("POST".to_owned()),
            headers: BTreeMap::from([
                ("Host".to_owned(), "maria-lopez.local".to_owned()),
                ("User-Agent".to_owned(), "maria-agent/1.0".to_owned()),
                ("Tracestate".to_owned(), "maria-lopez=1".to_owned()),
                ("X-Request-Id".to_owned(), "req-maria-lopez".to_owned()),
            ]),
            ..Default::default()
        });
        probe.tags.insert("service".into(), "maria-lopez".into());
        probe.tags.insert("operation".into(), "vih-positivo".into());
        probe.extra.insert("count".into(), Value::Number(98765_u64.into()));
        probe.contexts.insert("os".into(), Context::Os(Box::new(OsContext {
            name: Some("MariaOS".to_owned()),
            ..Default::default()
        })));
        probe.contexts.insert("runtime".into(), Context::Runtime(Box::new(RuntimeContext {
            name: Some("maria-rt".to_owned()),
            ..Default::default()
        })));
        probe.contexts.insert("trace".into(), Context::Trace(Box::new(TraceContext {
            op: Some("vih-positivo".to_owned()),
            ..Default::default()
        })));
        probe.breadcrumbs.values.push(Breadcrumb {
            category: Some("maria-lopez".to_owned()),
            message: Some("tel_55_1234_5678".to_owned()),
            data: Map::from_iter([("reason".to_owned(), Value::String("juanperez".to_owned()))]),
            ..Default::default()
        });
        probe.exception.values.push(Exception {
            ty: "JuanPerezError".to_owned(),
            value: Some("tel_55_1234_5678".to_owned()),
            stacktrace: Some(Stacktrace {
                frames: vec![
                    Frame {
                        filename: Some("src/patients.rs".to_owned()),
                        function: Some("KzUyNTUxMjM0NTY3OA".to_owned()),
                        ..Default::default()
                    },
                    Frame {
                        filename: Some("src/patients.rs".to_owned()),
                        function: Some("anVhbi5wZXJlekBjbGluaWNhLm14".to_owned()),
                        ..Default::default()
                    },
                ],
                ..Default::default()
            }),
            ..Default::default()
        });
        probe.exception.values.push(Exception {
            ty: "KzUyNTUxMjM0NTY3OA".to_owned(),
            ..Default::default()
        });
        probe.exception.values.push(Exception {
            ty: "anVhbi5wZXJlekBjbGluaWNhLm14".to_owned(),
            ..Default::default()
        });
        let scrubbed = scrub_event(probe);
        assert!(scrubbed.is_some());
        if let Some(ev) = scrubbed {
            let wire = serde_json::to_string(&ev).unwrap_or_default();
            for canary in canaries {
                assert!(!wire.contains(canary), "leaked canary: {canary}");
            }
            assert_eq!(ev.transaction.as_deref(), Some("GET {unknown}"));
            assert!(ev.sdk.is_none());
            assert!(ev.server_name.is_none());
            assert!(ev.dist.is_none());
            assert!(ev.fingerprint.is_empty());
        }

        let mut valid = Event::new();
        valid.environment = Some("candidate".into());
        valid.release = Some("clinic@0.1.0".into());
        valid.transaction = Some("POST /pacientes/42/notas".to_owned());
        valid.extra.insert(
            "request_id".into(),
            Value::String("55123456-7890-4abc-8def-0123456789ab".into()),
        );
        valid.exception.values.push(Exception {
            ty: "clinic::agenda::SlotConflictError".to_owned(),
            stacktrace: Some(Stacktrace {
                frames: vec![Frame {
                    filename: Some("src/agenda/book.rs".to_owned()),
                    function: Some("clinic::agenda::book::{{closure}}".to_owned()),
                    lineno: Some(42),
                    ..Default::default()
                }],
                ..Default::default()
            }),
            ..Default::default()
        });
        let kept = scrub_event(valid);
        assert!(kept.is_some());
        if let Some(ev) = kept {
            assert_eq!(ev.release.as_deref(), Some("clinic@0.1.0"));
            assert_eq!(ev.transaction.as_deref(), Some("POST /pacientes/{id}/notas"));
            assert_eq!(
                ev.extra.get("request_id"),
                Some(&Value::String("55123456-7890-4abc-8def-0123456789ab".into()))
            );
            let frame = ev.exception.values.first().and_then(|e| e.stacktrace.as_ref()).and_then(|s| s.frames.first());
            assert_eq!(frame.and_then(|f| f.function.as_deref()), Some("clinic::agenda::book::{{closure}}"));
        }
    }
}
```

And in `apps/clinic/src/main.rs`:

```rust
fn main() -> std::process::ExitCode {
    let _ = dotenvy::dotenv();
    app::telemetry::init_sentry();
    app::configure().run()
}
```

## 5. Tests & end-to-end verification

Run the secret-free unit tests and typecheck (used by CI via `platform/telemetry/package.json`):

```sh
node --test platform/telemetry/scripts/*.test.mjs
./node_modules/.bin/tsc --noEmit -p platform/telemetry/tsconfig.json
```

With the local stack running, run the end-to-end proof (synthetic trace, metrics including `CLN-1.5` and `CLN-3.1`, synthetic alert firing, and scrubbed Sentry error — no clinic booking code required):

```sh
mkdir -p platform/events
env UID="$(id -u)" GID="$(id -g)" docker compose -f platform/telemetry/compose.yml up -d
set -a
. ~/.local/share/corado-mx/pending-secrets/bws.env
set +a
SENTRY_ORG=corado-mx bws run -- platform/telemetry/scripts/prove-telemetry.mjs
```

To start the local stack (passing real host UID/GID automatically) and run the local Grafana/OTLP/alert proof without Sentry (override readiness timeout via `TELEMETRY_READY_TIMEOUT_S`, default `300` seconds; on timeout, container health and the last 20 Grafana log lines are printed without secrets):

```sh
TELEMETRY_READY_TIMEOUT_S=300 node platform/telemetry/scripts/prove-telemetry.mjs --up --local-only
```
