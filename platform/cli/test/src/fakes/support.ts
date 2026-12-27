// Supporting fakes for unit tests: SecretsProvider, HttpProbe, StateStore, Clock, and Context.

import type { Context } from '../../../src/cli/command.ts';
import {
  isCanonicalEndpointPath,
  isValidEnvName,
  type EndpointCheck,
} from '../../../src/domain.ts';
import { isReservedSecretName } from '../../../src/manifest.ts';
import type {
  Clock,
  EnvironmentRecord,
  HttpProbe,
  SecretsProvider,
  StateStore,
} from '../../../src/ports.ts';
import { fakeAppConsole, type FakeAppConsole } from './app-console.ts';
import { fakeEventSink, type FakeEventSink } from './event-sink.ts';
import { fakeRuntime, type FakeRuntime } from './runtime.ts';

/**
 * Creates a deterministic clock whose `now()` and `nextId()` increment predictably.
 * @param startMs Initial epoch milliseconds.
 * @returns Deterministic `Clock`.
 */
export function fakeClock(startMs = Date.parse('2026-12-26T18:00:00.000Z')): Clock {
  let tick = 0;
  let idSeq = 0;
  return {
    now() {
      const value = new Date(startMs + tick * 1000).toISOString();
      tick += 1;
      return value;
    },
    nextId(prefix) {
      idSeq += 1;
      return `${prefix}_${String(idSeq).padStart(4, '0')}`;
    },
  };
}

/**
 * Creates an in-memory `SecretsProvider` enforcing the same allowlist and reserved-name denials
 * as `bwsSecretsProvider`.
 * @param secretValues Map of available secret names to secret values.
 * @param allowedEnvs Allowlisted target environments (defaults to `['candidate']`).
 * @returns Fake `SecretsProvider`.
 */
export function fakeSecretsProvider(
  secretValues: Readonly<Record<string, string>> = {},
  allowedEnvs: readonly string[] = ['candidate'],
): SecretsProvider {
  return {
    resolve(names, env) {
      for (const name of names) {
        if (name === 'BWS_ACCESS_TOKEN' || isReservedSecretName(name)) {
          return Promise.reject(
            new Error(`secret name "${name}" is denied and cannot be resolved`),
          );
        }
      }
      if (names.length === 0) {
        return Promise.resolve({ values: {}, missing: [], source: 'none' });
      }
      if (!allowedEnvs.includes(env)) {
        return Promise.reject(
          new Error(
            `fakeSecretsProvider refused target "${env}": allowed targets are [${allowedEnvs.join(', ')}]`,
          ),
        );
      }
      const values: Record<string, string> = {};
      const missing: string[] = [];
      for (const name of names) {
        const value = secretValues[name];
        if (value !== undefined) values[name] = value;
        else missing.push(name);
      }
      return Promise.resolve({ values, missing, source: 'fake' });
    },
  };
}

/** Configurable fake `HttpProbe` supporting scripted status sequences per path and allowlist. */
export interface FakeHttpProbe extends HttpProbe {
  /** Paths probed in call order. */
  readonly history: readonly { readonly baseUrl: string; readonly path: string }[];
  /** Configures HTTP status codes (or `null` for network failure) for a path. */
  respond(path: string, statuses: readonly (number | null)[]): void;
}

/** Default loopback hosts permitted for probing. */
const DEFAULT_ALLOWED_HOSTS: readonly string[] = ['127.0.0.1', 'localhost', '[::1]'];

/**
 * Creates an in-memory `FakeHttpProbe` matching `fetchHttpProbe`'s redirect rejection and host
 * allowlist semantics.
 * @param allowedHosts Allowlisted hostnames (defaults to loopback).
 * @returns The fake probe.
 */
export function fakeHttpProbe(
  allowedHosts: readonly string[] = DEFAULT_ALLOWED_HOSTS,
): FakeHttpProbe {
  const queues = new Map<string, (number | null)[]>();
  const history: { readonly baseUrl: string; readonly path: string }[] = [];

  /** Computes the next response for `path`. */
  const nextCheck = (baseUrl: string, path: string): EndpointCheck => {
    if (!isCanonicalEndpointPath(path)) {
      throw new Error(
        `fakeHttpProbe refused non-canonical path "${path}": must start with a single "/" with no scheme, host, or "//"`,
      );
    }
    if (baseUrl === '') return { path, ok: false, status: null };
    const base = new URL(baseUrl);
    if (base.protocol !== 'http:' && base.protocol !== 'https:') {
      throw new Error(`fakeHttpProbe refused unsupported protocol "${base.protocol}"`);
    }
    const hostname = base.hostname.toLowerCase();
    if (!allowedHosts.includes(hostname)) {
      throw new Error(
        `fakeHttpProbe refused target "${hostname}": allowed targets are [${allowedHosts.join(', ')}]`,
      );
    }
    const target = new URL(path, base.origin);
    if (target.origin !== base.origin || target.pathname !== path) {
      throw new Error(`fakeHttpProbe refused off-origin target for path "${path}"`);
    }
    history.push({ baseUrl: base.origin, path });
    const queue = queues.get(path);
    if (queue === undefined || queue.length === 0) return { path, ok: true, status: 200 };
    const status = queue.length > 1 ? (queue.shift() ?? null) : (queue[0] ?? null);
    const ok = status !== null && status >= 200 && status < 300;
    return { path, ok, status };
  };

  return {
    history,
    respond(path, statuses) {
      queues.set(path, [...statuses]);
    },
    check(baseUrl, path) {
      try {
        return Promise.resolve(nextCheck(baseUrl, path));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('probe refused'));
      }
    },
    waitUntilOk(baseUrl, path) {
      let result: EndpointCheck;
      try {
        result = nextCheck(baseUrl, path);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('probe refused'));
      }
      let attempts = 1;
      while (!result.ok && attempts < 10) {
        const queue = queues.get(path);
        if (queue === undefined || (queue.length === 1 && queue[0] === result.status)) break;
        result = nextCheck(baseUrl, path);
        attempts += 1;
      }
      return Promise.resolve(result);
    },
  };
}

/** In-memory `StateStore` with direct file and audit inspection helpers. */
interface FakeStateStore extends StateStore {
  /** In-memory readable text files keyed by absolute path. */
  readonly files: Map<string, string>;
  /** Saved environment records keyed by env name. */
  readonly records: Map<string, EnvironmentRecord>;
  /** Recorded audit lines keyed by env name. */
  readonly audits: Map<string, string[]>;
}

/**
 * Creates an in-memory `FakeStateStore`.
 * @param initialFiles Optional map of absolute file path to UTF-8 text.
 * @returns The fake state store.
 */
export function fakeStateStore(
  initialFiles: Readonly<Record<string, string>> = {},
): FakeStateStore {
  const files = new Map<string, string>(Object.entries(initialFiles));
  const records = new Map<string, EnvironmentRecord>();
  const audits = new Map<string, string[]>();
  const locks = new Map<string, Promise<void>>();

  return {
    files,
    records,
    audits,
    readText(path) {
      return Promise.resolve(files.get(path));
    },
    loadEnv(env) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      const record = records.get(env);
      return Promise.resolve(record === undefined ? undefined : structuredClone(record));
    },
    saveEnv(record) {
      if (!isValidEnvName(record.env)) {
        return Promise.reject(new Error(`invalid environment name "${record.env}"`));
      }
      records.set(record.env, structuredClone(record));
      return Promise.resolve();
    },
    listEnvs() {
      return Promise.resolve([...records.keys()].sort());
    },
    appendAudit(env, line) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      const lines = audits.get(env) ?? [];
      lines.push(line);
      audits.set(env, lines);
      return Promise.resolve();
    },
    readAudit(env) {
      if (!isValidEnvName(env)) {
        return Promise.reject(new Error(`invalid environment name "${env}"`));
      }
      return Promise.resolve([...(audits.get(env) ?? [])]);
    },
    async withEnvLock(env, fn) {
      if (!isValidEnvName(env)) {
        throw new Error(`invalid environment name "${env}"`);
      }
      const prev = locks.get(env) ?? Promise.resolve();
      let release!: () => void;
      const current = new Promise<void>((resolve) => {
        release = resolve;
      });
      const tail = prev.then(() => current);
      locks.set(env, tail);
      await prev;
      try {
        return await fn();
      } finally {
        release();
        if (locks.get(env) === tail) locks.delete(env);
      }
    },
  };
}

/** Complete fake test harness exposing the `Context` and every fake port. */
export interface FakeHarness {
  readonly ctx: Context;
  readonly runtime: FakeRuntime;
  readonly appConsole: FakeAppConsole;
  readonly events: FakeEventSink;
  readonly probe: FakeHttpProbe;
  readonly state: FakeStateStore;
  readonly clock: Clock;
}

/**
 * Builds a complete fake `Context` for unit testing commands.
 * @param options Optional initial files, secrets, and allowlist overrides.
 * @returns The test harness.
 */
export function fakeHarness(
  options: {
    readonly cwd?: string;
    readonly files?: Readonly<Record<string, string>>;
    readonly secrets?: Readonly<Record<string, string>>;
    readonly allowedSecretEnvs?: readonly string[];
  } = {},
): FakeHarness {
  const cwd = options.cwd ?? '/repo';
  const clock = fakeClock();
  const runtime = fakeRuntime();
  const appConsole = fakeAppConsole(runtime, clock);
  const events = fakeEventSink();
  const secrets = fakeSecretsProvider(options.secrets, options.allowedSecretEnvs);
  const probe = fakeHttpProbe();
  const state = fakeStateStore(options.files);
  const ctx: Context = {
    cwd,
    ports: {
      runtime,
      appConsole,
      events,
      secrets,
      probe,
      state,
      clock,
      probeTimeoutMs: 500,
      taskTimeoutMs: 500,
    },
  };
  return { ctx, runtime, appConsole, events, probe, state, clock };
}
