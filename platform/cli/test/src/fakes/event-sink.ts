// In-memory fake for the `EventSink` port with tolerant JSONL line parsing, verified by the
// shared `eventSinkContract` suite.

import type { Notice } from '../../../src/cli/notice.ts';
import {
  EVENT_SCHEMA_VERSION,
  isEventKind,
  isValidEnvName,
  type PlatformEvent,
} from '../../../src/domain.ts';
import { isObject, readNumber, readString, readStringArray } from '../../../src/json.ts';
import type { EventSink } from '../../../src/ports.ts';

/** In-memory fake `EventSink` with a hook to inject raw lines for tolerant-read tests. */
export interface FakeEventSink extends EventSink {
  /** Appends a raw text line (possibly malformed or unknown kind) to an environment's stream. */
  injectRawLine(env: string, rawLine: string): void;
}

/**
 * Creates an in-memory `FakeEventSink` matching the file adapter's tolerant reading behavior.
 * @returns The fake event sink.
 */
export function fakeEventSink(): FakeEventSink {
  const rawStreams = new Map<string, string[]>();

  return {
    injectRawLine(env, rawLine) {
      const lines = rawStreams.get(env) ?? [];
      lines.push(rawLine);
      rawStreams.set(env, lines);
    },
    append(event) {
      if (!isValidEnvName(event.env)) {
        return Promise.reject(new Error(`invalid environment name "${event.env}"`));
      }
      if (event.digest === null && event.kind !== 'alert.fired') {
        return Promise.reject(new Error(`event kind "${event.kind}" requires a non-null digest`));
      }
      const lines = rawStreams.get(event.env) ?? [];
      lines.push(JSON.stringify(event));
      rawStreams.set(event.env, lines);
      return Promise.resolve();
    },
    read(env) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      const lines = rawStreams.get(env) ?? [];
      const events: PlatformEvent[] = [];
      const warnings: Notice[] = [];
      for (const [index, line] of lines.entries()) {
        const trimmed = line.trim();
        if (trimmed === '') continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          warnings.push({
            code: 'event-malformed',
            message: `skipped malformed JSON line at ${env}:${String(index + 1)}`,
          });
          continue;
        }
        if (!isObject(parsed)) {
          warnings.push({
            code: 'event-malformed',
            message: `skipped non-object event at ${env}:${String(index + 1)}`,
          });
          continue;
        }
        const kind = readString(parsed, 'kind');
        if (kind === undefined) {
          warnings.push({
            code: 'event-malformed',
            message: `skipped event without kind at ${env}:${String(index + 1)}`,
          });
          continue;
        }
        if (!isEventKind(kind)) {
          warnings.push({
            code: 'event-unknown-kind',
            message: `skipped unknown event kind "${kind}" at ${env}:${String(index + 1)}`,
          });
          continue;
        }
        const version = readNumber(parsed, 'v');
        const id = readString(parsed, 'id');
        const time = readString(parsed, 'time');
        const evEnv = readString(parsed, 'env');
        const requirements = readStringArray(parsed, 'requirements');
        const rawDigest = parsed['digest'];
        const digest =
          rawDigest === null && kind === 'alert.fired'
            ? null
            : typeof rawDigest === 'string' && rawDigest !== ''
              ? rawDigest
              : undefined;
        const payloadRaw = parsed['payload'];
        if (
          version !== EVENT_SCHEMA_VERSION ||
          id === undefined ||
          time === undefined ||
          evEnv === undefined ||
          digest === undefined ||
          requirements === undefined ||
          (payloadRaw !== undefined && !isObject(payloadRaw))
        ) {
          warnings.push({
            code: 'event-malformed',
            message: `skipped malformed event record at ${env}:${String(index + 1)}`,
          });
          continue;
        }
        events.push(
          payloadRaw === undefined
            ? { v: EVENT_SCHEMA_VERSION, id, kind, time, env: evEnv, digest, requirements }
            : {
                v: EVENT_SCHEMA_VERSION,
                id,
                kind,
                time,
                env: evEnv,
                digest,
                requirements,
                payload: payloadRaw,
              },
        );
      }
      return Promise.resolve({ events, warnings });
    },
    environments() {
      return Promise.resolve([...rawStreams.keys()].sort());
    },
  };
}
