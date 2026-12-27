// Ports that Atelier Platform commands depend on. Real adapters live in `src/adapters/`, and
// fakes + shared contract suites live in `test/src/`. This module never imports adapters.

import type { Notice } from './cli/notice.ts';
import type {
  Deployment,
  EndpointCheck,
  Flag,
  FlagState,
  MigrationBarrier,
  PlatformEvent,
  Release,
} from './domain.ts';

/** Specification for running a one-shot task container (e.g. migrations or database reset). */
export interface RunTaskSpec {
  /** Image reference or digest. */
  readonly image: string;
  /** Command and arguments executed inside the container. */
  readonly command: readonly string[];
  /** Environment variables (non-secret + resolved secrets). Never logged. */
  readonly vars: Readonly<Record<string, string>>;
  /** Optional container name suffix for diagnostics. */
  readonly name?: string;
  /** Optional container network to attach the task container to. */
  readonly network?: string;
  /** Optional timeout in milliseconds before the task container is terminated. */
  readonly timeoutMs?: number;
}

/** Result of running a one-shot container task. */
export interface TaskResult {
  /** Exit code of the container process (`124` when timed out). */
  readonly exitCode: number;
  /** True when the process was terminated because it exceeded its timeout. */
  readonly timedOut: boolean;
}

/** Specification for starting a service container for an environment. */
export interface StartServiceSpec {
  /** Environment name (e.g. `candidate`). */
  readonly env: string;
  /** Application identifier (e.g. `clinic`). */
  readonly app: string;
  /** Release version string. */
  readonly version: string;
  /** Image reference or digest. */
  readonly image: string;
  /** Container port exposed by the app. */
  readonly port: number;
  /** Environment variables (non-secret + resolved secrets). Never logged. */
  readonly vars: Readonly<Record<string, string>>;
  /** Optional container network to attach the service container to. */
  readonly network?: string;
  /** Non-secret metadata labels attached to the container. */
  readonly labels?: Readonly<Record<string, string>>;
}

/** Platform-owned PostgreSQL 17 database provisioned on a private network for an environment. */
export interface DatabaseHandle {
  /** Database container identifier. */
  readonly containerId: string;
  /** Database container name (reachable as hostname on `network`). */
  readonly name: string;
  /** Private container network shared by the database, migrations, and service containers. */
  readonly network: string;
  /** PostgreSQL database name. */
  readonly database: string;
  /** Connection URL reachable from containers attached to `network`. */
  readonly url: string;
}

/** One service container managed by the runtime. */
export interface RunningService {
  /** Container identifier. */
  readonly containerId: string;
  /** Container name. */
  readonly name: string;
  /** Environment name. */
  readonly env: string;
  /** Application identifier. */
  readonly app: string;
  /** Image reference or digest. */
  readonly image: string;
  /** Resolved local image ID reported by the runtime (e.g. `sha256:...`). */
  readonly imageId: string;
  /** True when the container is currently running. */
  readonly running: boolean;
  /** Host-reachable base HTTP URL (e.g. `http://127.0.0.1:49152`). */
  readonly url: string;
  /** Labels stored on the container. */
  readonly labels: Readonly<Record<string, string>>;
}

/** Container runtime port: implemented by Docker, Podman, and an in-memory fake. */
export interface Runtime {
  /** Adapter kind (`docker`, `podman`, or `fake`). */
  readonly kind: string;
  /**
   * Runs a one-shot container and waits for it to finish, removing it afterward.
   * @param spec Task specification.
   * @returns Exit code and timeout indicator.
   */
  runTask(spec: RunTaskSpec): Promise<TaskResult>;
  /**
   * Starts a candidate replacement container under a temporary staging name without disturbing
   * any currently active container for `spec.env`.
   * @param spec Service specification.
   * @returns The staged service metadata.
   */
  stageService(spec: StartServiceSpec): Promise<RunningService>;
  /**
   * Promotes a verified staged container to the active service for `env`, removing the prior
   * managed container (after verifying ownership labels) and renaming the staged container.
   * @param env Target environment name.
   * @param stagedContainerId Container ID returned by `stageService`.
   * @returns The promoted active service metadata.
   */
  promoteService(env: string, stagedContainerId: string): Promise<RunningService>;
  /**
   * Removes a specific managed container (such as a failed staging container) after verifying
   * ownership labels, leaving the active container for `env` untouched.
   * @param containerId Container identifier.
   * @param env Environment name the container belongs to.
   */
  removeContainer(containerId: string, env: string): Promise<void>;
  /**
   * Stops and removes the active service container for an environment after verifying ownership.
   * @param env Environment name.
   */
  stopService(env: string): Promise<void>;
  /**
   * Inspects the active service container for an environment.
   * @param env Environment name.
   * @returns Service details, or undefined if no active container exists for `env`.
   */
  inspectService(env: string): Promise<RunningService | undefined>;
  /**
   * Lists all active services managed by this runtime.
   * @returns Services sorted by environment name.
   */
  listServices(): Promise<readonly RunningService[]>;
  /**
   * Ensures a digest-pinned, ownership-labelled PostgreSQL 17 container and private network
   * exist and are ready for `env`.
   * @param env Environment name (e.g. `candidate`).
   * @returns Handle with private network name and connection URL.
   */
  ensureDatabase(env: string): Promise<DatabaseHandle>;
  /**
   * Drops and recreates the PostgreSQL database for `env` at the Postgres level.
   * @param env Environment name (e.g. `candidate`).
   * @returns Handle to the freshly recreated database.
   */
  resetDatabase(env: string): Promise<DatabaseHandle>;
  /**
   * Stops and removes the managed database container and private network for `env`.
   * @param env Environment name.
   */
  stopDatabase(env: string): Promise<void>;
}

/** Target container for executing an application console command. */
export interface AppConsoleTarget {
  /** Running container identifier. */
  readonly containerId: string;
  /** Application binary name (e.g. `clinic`). */
  readonly app: string;
  /** Target environment name. */
  readonly env: string;
}

/** Result of setting a feature flag through the application's console command. */
interface FlagSetResult {
  /** Flag name. */
  readonly name: string;
  /** Resulting flag state. */
  readonly state: FlagState;
  /** Audit line constructed strictly from validated fields (never raw container output). */
  readonly audit: string;
}

/** Application console port: implemented by container exec (Docker/Podman) and a fake. */
export interface AppConsole {
  /**
   * Flips a feature flag via `<app> feature:set <name> <on|off>`.
   * @param target Running service container metadata.
   * @param flag Feature flag name.
   * @param state Desired flag state.
   * @returns The resulting flag state and sanitized audit line.
   */
  setFlag(target: AppConsoleTarget, flag: string, state: FlagState): Promise<FlagSetResult>;
}

/** Result of tolerantly reading an environment's event stream. */
interface EventReadResult {
  /** Valid parsed events in append order. */
  readonly events: readonly PlatformEvent[];
  /** Warnings for skipped malformed or unknown-kind lines. */
  readonly warnings: readonly Notice[];
}

/** Event sink port: implemented by JSONL files (`platform/events/<env>.jsonl`) and a fake. */
export interface EventSink {
  /**
   * Appends one event to the environment's JSONL stream.
   * @param event Platform event to record.
   */
  append(event: PlatformEvent): Promise<void>;
  /**
   * Tolerantly reads all valid events for an environment in append order, skipping malformed or
   * unknown-kind lines with warnings.
   * @param env Environment name.
   * @returns Parsed events and any non-fatal warnings.
   */
  read(env: string): Promise<EventReadResult>;
  /**
   * Lists environment names that have an event stream.
   * @returns Sorted environment names.
   */
  environments(): Promise<readonly string[]>;
}

/** Resolved secrets for a deploy. Values must never be printed or persisted. */
export interface SecretBundle {
  /** Secret values keyed by secret name. */
  readonly values: Readonly<Record<string, string>>;
  /** Secret names that could not be resolved. */
  readonly missing: readonly string[];
  /** Source name (`bws`, `fake`, or `none`). */
  readonly source: string;
}

/** Secrets resolution port (`bws run` only in production; fake in tests). */
export interface SecretsProvider {
  /**
   * Resolves the requested secret names for an environment.
   * @param names Secret names from the release manifest.
   * @param env Environment name.
   * @returns Resolved secret values and any missing names.
   */
  resolve(names: readonly string[], env: string): Promise<SecretBundle>;
}

/** HTTP probe port for checking `/up` and `/ready` endpoints. */
export interface HttpProbe {
  /**
   * Checks an endpoint once (rejecting redirects and off-origin responses).
   * @param baseUrl Service base URL (e.g. `http://127.0.0.1:49152`).
   * @param path Endpoint path starting with `/`.
   * @returns Check outcome.
   */
  check(baseUrl: string, path: string): Promise<EndpointCheck>;
  /**
   * Polls an endpoint until it returns HTTP 2xx or times out.
   * @param baseUrl Service base URL.
   * @param path Endpoint path starting with `/`.
   * @param timeoutMs Maximum time to wait in milliseconds.
   * @returns Final check outcome.
   */
  waitUntilOk(baseUrl: string, path: string, timeoutMs: number): Promise<EndpointCheck>;
}

/** Persisted non-secret operational state for one environment. */
export interface EnvironmentRecord {
  /** Environment name. */
  readonly env: string;
  /** Currently active deployment, or null. */
  readonly active: Deployment | null;
  /** Prior releases ordered oldest to newest; the last entry is the rollback target. */
  readonly history: readonly Release[];
  /** Barrier blocking rollback after an incompatible forward-only migration succeeded, or null. */
  readonly migrationBarrier: MigrationBarrier | null;
  /** Recorded feature flag states. */
  readonly flags: readonly Flag[];
}

/** Persistence port for non-secret environment state, manifest reading, and flag audit lines. */
export interface StateStore {
  /**
   * Reads a text file (such as a release manifest).
   * @param path Absolute path.
   * @returns UTF-8 content, or undefined if missing.
   */
  readText(path: string): Promise<string | undefined>;
  /**
   * Loads the saved state for an environment.
   * @param env Environment name.
   * @returns Saved record, or undefined if none exists.
   */
  loadEnv(env: string): Promise<EnvironmentRecord | undefined>;
  /**
   * Saves non-secret state for an environment.
   * @param record Environment record to persist.
   */
  saveEnv(record: EnvironmentRecord): Promise<void>;
  /**
   * Lists environment names with saved state.
   * @returns Sorted environment names.
   */
  listEnvs(): Promise<readonly string[]>;
  /**
   * Appends one plain-text audit line for an environment.
   * @param env Environment name.
   * @param line Audit entry without trailing newline.
   */
  appendAudit(env: string, line: string): Promise<void>;
  /**
   * Reads recorded audit lines for an environment.
   * @param env Environment name.
   * @returns Audit lines in append order.
   */
  readAudit(env: string): Promise<readonly string[]>;
  /**
   * Acquires an exclusive per-environment mutation lock, runs `fn`, and releases the lock.
   * Serializes deploy, rollback, reset, and flag updates for `env`, recovering stale locks.
   * @param env Environment name.
   * @param fn Critical section to execute while holding the lock.
   * @returns Result returned by `fn`.
   */
  withEnvLock<T>(env: string, fn: () => Promise<T>): Promise<T>;
}

/** Clock and unique identifier generator for deterministic timestamps and event IDs. */
export interface Clock {
  /**
   * Returns the current UTC timestamp in ISO-8601 format.
   * @returns ISO-8601 UTC string.
   */
  now(): string;
  /**
   * Generates a unique identifier with the given prefix.
   * @param prefix Short prefix such as `evt` or `dep`.
   * @returns Unique identifier string.
   */
  nextId(prefix: string): string;
}

/** Every port reachable by platform commands. */
export interface Ports {
  /** Container runtime (`docker`, `podman`, or fake). */
  readonly runtime: Runtime;
  /** Application console (`<app> feature:set`, or fake). */
  readonly appConsole: AppConsole;
  /** Platform event JSONL sink (`platform/events/<env>.jsonl`, or fake). */
  readonly events: EventSink;
  /** Secret value provider (`bws run`, or fake). */
  readonly secrets: SecretsProvider;
  /** HTTP liveness/readiness probe. */
  readonly probe: HttpProbe;
  /** Environment state, manifest reader, and audit log store. */
  readonly state: StateStore;
  /** Clock and ID generator. */
  readonly clock: Clock;
  /** Timeout in milliseconds for waiting on `/up` and `/ready`. */
  readonly probeTimeoutMs: number;
  /** Timeout in milliseconds for one-shot task containers (migrations, db reset). */
  readonly taskTimeoutMs: number;
  /** Test-only opt-out permitting mutable image tags instead of `name@sha256:<64 hex>`. */
  readonly allowMutableImageRefs?: boolean;
}
