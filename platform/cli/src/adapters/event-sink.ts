// Tolerant JSONL file adapter for `EventSink`, writing one line per event to
// `platform/events/<env>.jsonl` with schema version `v: 1` and nullable `digest` for `alert.fired`.

import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Notice } from '../cli/notice.ts';
import {
  EVENT_SCHEMA_VERSION,
  isEventKind,
  isValidEnvName,
  type PlatformEvent,
} from '../domain.ts';
import { isObject, readNumber, readString, readStringArray } from '../json.ts';
import type { EventSink } from '../ports.ts';

/**
 * Checks whether a filesystem error indicates a missing file or directory.
 * @param error Thrown error.
 * @returns True for `ENOENT`.
 */
function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

/**
 * Asserts that an environment name is valid and cannot traverse directories.
 * @param env Environment name.
 * @throws {Error} When the environment name is invalid.
 */
function assertEnvName(env: string): void {
  if (!isValidEnvName(env)) {
    throw new Error(`invalid environment name "${env}"`);
  }
}

/** Result of parsing one JSONL line tolerantly. */
type LineParseResult =
  | { readonly event: PlatformEvent; readonly warning: undefined }
  | { readonly event: undefined; readonly warning: Notice };

/**
 * Tolerantly parses and validates one JSONL line into a `PlatformEvent`, returning a warning
 * instead of throwing when a line is malformed or has an unknown event kind.
 * @param line Raw JSON line.
 * @param source File path and line number for diagnostics.
 * @returns Validated event or a skip warning.
 */
function parseEventLine(line: string, source: string): LineParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return {
      event: undefined,
      warning: { code: 'event-malformed', message: `skipped malformed JSON line at ${source}` },
    };
  }
  if (!isObject(parsed)) {
    return {
      event: undefined,
      warning: { code: 'event-malformed', message: `skipped non-object event at ${source}` },
    };
  }
  const kind = readString(parsed, 'kind');
  if (kind === undefined) {
    return {
      event: undefined,
      warning: { code: 'event-malformed', message: `skipped event without kind at ${source}` },
    };
  }
  if (!isEventKind(kind)) {
    return {
      event: undefined,
      warning: {
        code: 'event-unknown-kind',
        message: `skipped unknown event kind "${kind}" at ${source}`,
      },
    };
  }
  const version = readNumber(parsed, 'v');
  const id = readString(parsed, 'id');
  const time = readString(parsed, 'time');
  const env = readString(parsed, 'env');
  const requirements = readStringArray(parsed, 'requirements');
  const rawDigest = parsed['digest'];
  const digest =
    rawDigest === null && kind === 'alert.fired'
      ? null
      : typeof rawDigest === 'string' && rawDigest !== ''
        ? rawDigest
        : undefined;
  if (
    version !== EVENT_SCHEMA_VERSION ||
    id === undefined ||
    time === undefined ||
    env === undefined ||
    digest === undefined ||
    requirements === undefined
  ) {
    return {
      event: undefined,
      warning: {
        code: 'event-malformed',
        message: `skipped malformed event record at ${source}`,
      },
    };
  }
  const payloadRaw = parsed['payload'];
  if (payloadRaw !== undefined && !isObject(payloadRaw)) {
    return {
      event: undefined,
      warning: {
        code: 'event-malformed',
        message: `skipped event with non-object payload at ${source}`,
      },
    };
  }
  const event: PlatformEvent =
    payloadRaw === undefined
      ? { v: EVENT_SCHEMA_VERSION, id, kind, time, env, digest, requirements }
      : { v: EVENT_SCHEMA_VERSION, id, kind, time, env, digest, requirements, payload: payloadRaw };
  return { event, warning: undefined };
}

/**
 * Creates a file-backed `EventSink` storing JSON lines in `<eventsDir>/<env>.jsonl`.
 * @param eventsDir Directory holding per-environment JSONL files.
 * @returns The `EventSink` adapter.
 */
export function fileEventSink(eventsDir: string): EventSink {
  return {
    async append(event) {
      assertEnvName(event.env);
      if (event.digest === null && event.kind !== 'alert.fired') {
        throw new Error(`event kind "${event.kind}" requires a non-null digest`);
      }
      await mkdir(eventsDir, { recursive: true });
      const file = join(eventsDir, `${event.env}.jsonl`);
      await appendFile(file, `${JSON.stringify(event)}\n`, 'utf8');
    },
    async read(env) {
      assertEnvName(env);
      const file = join(eventsDir, `${env}.jsonl`);
      let raw: string;
      try {
        raw = await readFile(file, 'utf8');
      } catch (error) {
        if (isMissing(error)) return { events: [], warnings: [] };
        throw error;
      }
      const events: PlatformEvent[] = [];
      const warnings: Notice[] = [];
      const lines = raw.split('\n');
      for (const [index, line] of lines.entries()) {
        const trimmed = line.trim();
        if (trimmed === '') continue;
        const parsed = parseEventLine(trimmed, `${file}:${String(index + 1)}`);
        if (parsed.event !== undefined) events.push(parsed.event);
        else warnings.push(parsed.warning);
      }
      return { events, warnings };
    },
    async environments() {
      let entries: string[];
      try {
        entries = await readdir(eventsDir);
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
      return entries
        .filter((name) => name.endsWith('.jsonl'))
        .map((name) => name.slice(0, -'.jsonl'.length))
        .filter((env) => isValidEnvName(env))
        .sort();
    },
  };
}
