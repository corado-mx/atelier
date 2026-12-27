# Atelier Platform Events

Platform facts are appended as newline-delimited JSON (JSONL), one file per environment:

```text
platform/events/<env>.jsonl
```

Machine-readable JSON Schema: [`schema.json`](./schema.json).

Ownership: `platform/events/**` is shared by `platform/cli` (COR-141) and `platform/telemetry`
(COR-143), which appends `alert.fired` lines to the same per-environment files. Runtime `*.jsonl`
streams are git-ignored; only this README and `schema.json` are tracked.

## Event line schema (`v: 1`)

Every line is one JSON object conforming to [`schema.json`](./schema.json):

| Field          | Type                      | Required | Description                                                                        |
| -------------- | ------------------------- | -------- | ---------------------------------------------------------------------------------- |
| `v`            | `1`                       | yes      | Schema version (`1`).                                                              |
| `id`           | `string`                  | yes      | Unique event identifier (e.g. `evt_a1b2c3d4e5f6`).                                 |
| `time`         | `string`                  | yes      | UTC timestamp in ISO-8601 format (e.g. `2026-12-26T18:00:00.000Z`).                |
| `env`          | `string`                  | yes      | Environment name matching `/^[a-z][a-z0-9-]*$/` (e.g. `candidate`).                |
| `kind`         | `string`                  | yes      | One of the 7 event kinds listed below.                                             |
| `digest`       | `string \| null`          | yes      | Release image digest (`name@sha256:...`). Nullable only for `alert.fired`.         |
| `requirements` | `string[]`                | yes      | Requirement IDs covered by the release (e.g. `["CLN-1.1"]`), or `[]` when unknown. |
| `payload`      | `Record<string, unknown>` | no       | Structured non-secret event metadata (never contains secret values).               |

### Tolerant reading

Readers tolerate forward evolution and partial writes: malformed JSON lines, records with missing
required fields, or unknown future `kind` values are skipped with non-fatal warnings rather than
aborting the read.

### Event kinds

| Kind                  | Producer             | Meaning                                                                              |
| --------------------- | -------------------- | ------------------------------------------------------------------------------------ |
| `release.built`       | Atelier (build)      | A release image and manifest were produced.                                          |
| `deploy.succeeded`    | `atelier-platform`   | Release migrated, passed `/up` and `/ready`, and swapped (or `payload.reset: true`). |
| `deploy.failed`       | `atelier-platform`   | Migration, staging, `/up`, `/ready`, or swap failed; previous container stays up.    |
| `release.promoted`    | `atelier-platform`   | A release was promoted between environments.                                         |
| `release.rolled_back` | `atelier-platform`   | Previous release image passed `/up` and `/ready` and was restored.                   |
| `flag.changed`        | `atelier-platform`   | A feature flag was flipped through the app console and audited.                      |
| `alert.fired`         | `platform/telemetry` | An alert fired for the environment (`digest` may be `null`).                         |

### Example lines

```json
{"v":1,"id":"evt_0001","kind":"deploy.succeeded","time":"2026-12-26T18:00:00.000Z","env":"candidate","digest":"clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111","requirements":["CLN-1.1"],"payload":{"app":"clinic","version":"0.1.0","health":"/up","ready":"/ready","url":"http://127.0.0.1:49152","migrations":true}}
{"v":1,"id":"evt_0002","kind":"flag.changed","time":"2026-12-26T18:01:00.000Z","env":"candidate","digest":"clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111","requirements":["CLN-1.1"],"payload":{"app":"clinic","flag":"appointment-reminders","state":"on","audit":"2026-12-26T18:01:00.000Z env=candidate app=clinic flag=appointment-reminders state=on"}}
{"v":1,"id":"evt_0003","kind":"deploy.succeeded","time":"2026-12-26T18:02:00.000Z","env":"candidate","digest":"clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111","requirements":["CLN-1.1"],"payload":{"app":"clinic","version":"0.1.0","health":"/up","ready":"/ready","url":"http://127.0.0.1:49152","reset":true,"flagsReapplied":["appointment-reminders=on"]}}
{"v":1,"id":"evt_0004","kind":"release.rolled_back","time":"2026-12-26T18:03:00.000Z","env":"candidate","digest":"clinic@sha256:0000000000000000000000000000000000000000000000000000000000000000","requirements":["CLN-1.0"],"payload":{"app":"clinic","version":"0.0.9","fromDigest":"clinic@sha256:1111111111111111111111111111111111111111111111111111111111111111","toDigest":"clinic@sha256:0000000000000000000000000000000000000000000000000000000000000000","health":"/up","ready":"/ready","url":"http://127.0.0.1:49153"}}
{"v":1,"id":"evt_0005","kind":"alert.fired","time":"2026-12-26T18:04:00.000Z","env":"candidate","digest":null,"requirements":["CLN-1.0"],"payload":{"alert":"high-error-rate","severity":"critical"}}
```

## Candidate vs. production reactions

`candidate` is a local, production-like environment running the release image (the release image
ships without `scenario:load`). On `candidate` deploy and flag events, Atelier (build) runs every
scenario targeting `candidate` through public routes, starting clean via `ap reset --env candidate`.
A production-safe scenario filter applies only to a real production environment, which v1 does not
have.
