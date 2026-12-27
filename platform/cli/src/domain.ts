// Domain objects for Atelier Platform: Release, Environment, Deployment, Flag, and Event.
// Every command prints these objects; `--json` only changes how they are rendered.

/** All platform event kinds emitted to `platform/events/<env>.jsonl`. */
export const EVENT_KINDS = [
  'release.built',
  'deploy.succeeded',
  'deploy.failed',
  'release.promoted',
  'release.rolled_back',
  'flag.changed',
  'alert.fired',
] as const;

/** Current event JSONL line schema version. */
export const EVENT_SCHEMA_VERSION = 1;

/** One platform event kind. */
export type EventKind = (typeof EVENT_KINDS)[number];

/** One feature flag state. */
export type FlagState = 'on' | 'off';

/** Allowed deployment statuses. */
export type DeploymentStatus = 'running' | 'failed' | 'rolled_back';

/** Allowed environment statuses. */
export type EnvironmentStatus = 'healthy' | 'degraded' | 'empty';

/** One requirement attached to a release manifest. */
export interface ReleaseRequirement {
  /** Requirement identifier (e.g. `CLN-1.1`). */
  readonly id: string;
  /** Evidence identifiers that verified this requirement. */
  readonly evidence: readonly string[];
}

/** A validated release manifest handed from Atelier (build) to Atelier Platform (run). */
export interface ReleaseManifest {
  /** Application identifier and binary name (e.g. `clinic`). */
  readonly app: string;
  /** Release version string. */
  readonly version: string;
  /** Immutable container image digest (`name@sha256:<64 hex>`). */
  readonly image_digest: string;
  /** Requirements covered by this release. */
  readonly requirements: readonly ReleaseRequirement[];
  /** Secret environment variable names required at runtime (never values). */
  readonly secrets: readonly string[];
  /** Feature flag names declared by this release. */
  readonly flags: readonly string[];
  /** Whether a one-shot migration container runs before starting the app container. */
  readonly migrations: boolean;
  /** Whether migrations are declared forward-only (always true when migrations run). */
  readonly migrationsForwardOnly: boolean;
  /** Whether the migration is backward-compatible with the previous image. */
  readonly migrationsBackwardCompatible: boolean;
  /** Command vector executed by the one-shot migration container (empty when migrations=false). */
  readonly migrationCommand: readonly string[];
  /** HTTP liveness path (e.g. `/up`). */
  readonly health: string;
  /** HTTP readiness path (e.g. `/ready`), required in the manifest. */
  readonly ready: string;
  /** Container HTTP port (defaults to 8080). */
  readonly port: number;
}

/** Domain object describing one releasable artifact and its runtime contract. */
export interface Release {
  /** Application identifier and binary name. */
  readonly app: string;
  /** Release version string. */
  readonly version: string;
  /** Container image digest. */
  readonly digest: string;
  /** Requirement identifiers covered by this release. */
  readonly requirements: readonly string[];
  /** Required secret names (never values). */
  readonly secrets: readonly string[];
  /** Declared feature flag names. */
  readonly flags: readonly string[];
  /** Whether migrations run before startup. */
  readonly migrations: boolean;
  /** Whether migrations are forward-only. */
  readonly migrationsForwardOnly: boolean;
  /** Whether the release's forward-only migration is backward-compatible with the previous image. */
  readonly migrationsBackwardCompatible: boolean;
  /** Command vector executed by the one-shot migration container. */
  readonly migrationCommand: readonly string[];
  /** HTTP liveness path. */
  readonly health: string;
  /** HTTP readiness path. */
  readonly ready: string;
  /** Container HTTP port. */
  readonly port: number;
}

/** Persisted barrier blocking rollback after a non-backward-compatible forward-only migration ran. */
export interface MigrationBarrier {
  /** Version of the release whose incompatible migration executed. */
  readonly releaseVersion: string;
  /** Digest of the release whose incompatible migration executed. */
  readonly digest: string;
  /** ISO-8601 UTC timestamp when the migration completed. */
  readonly at: string;
  /** Human-readable explanation of why rollback is blocked. */
  readonly reason: string;
}

/** Result of checking one HTTP endpoint on a running service. */
export interface EndpointCheck {
  /** HTTP path checked (e.g. `/up` or `/ready`). */
  readonly path: string;
  /** True when the endpoint responded with HTTP 2xx on the original origin without redirect. */
  readonly ok: boolean;
  /** Last observed HTTP status code, or null when unreachable. */
  readonly status: number | null;
}

/** Domain object describing a release deployed to an environment. */
export interface Deployment {
  /** Unique deployment identifier. */
  readonly id: string;
  /** Target environment name. */
  readonly env: string;
  /** The deployed release. */
  readonly release: Release;
  /** Deployment status. */
  readonly status: DeploymentStatus;
  /** ISO-8601 UTC timestamp of deployment. */
  readonly deployedAt: string;
  /** Runtime container identifier (empty if container never started). */
  readonly containerId: string;
  /** Local base URL serving the container (empty if container never started). */
  readonly url: string;
  /** Liveness probe check. */
  readonly health: EndpointCheck;
  /** Readiness probe check. */
  readonly ready: EndpointCheck;
  /** Previously active release digest, or null for the first deployment. */
  readonly previousDigest: string | null;
  /** Failure reason when `status` is `failed`. */
  readonly error?: string;
}

/** Domain object describing a feature flag in an environment. */
export interface Flag {
  /** Flag identifier (e.g. `appointment-reminders`). */
  readonly name: string;
  /** Current state (`on` or `off`). */
  readonly state: FlagState;
  /** Target environment name. */
  readonly env: string;
  /** ISO-8601 UTC timestamp of the last update. */
  readonly updatedAt: string;
  /** Audit line constructed strictly from validated fields. */
  readonly audit?: string;
}

/** Domain object describing a platform event written as one JSON line. */
export interface PlatformEvent {
  /** Event schema version (`1`). */
  readonly v: typeof EVENT_SCHEMA_VERSION;
  /** Unique event identifier. */
  readonly id: string;
  /** Event kind. */
  readonly kind: EventKind;
  /** ISO-8601 UTC timestamp. */
  readonly time: string;
  /** Target environment name. */
  readonly env: string;
  /** Release image digest associated with the event, or null for `alert.fired`. */
  readonly digest: string | null;
  /** Requirement identifiers known for the release. */
  readonly requirements: readonly string[];
  /** Structured non-secret event payload. */
  readonly payload?: Readonly<Record<string, unknown>>;
}

/** Domain object describing an environment's current operational state. */
export interface Environment {
  /** Environment name (e.g. `candidate`). */
  readonly name: string;
  /** Aggregate health status. */
  readonly status: EnvironmentStatus;
  /** Currently active deployment, or null when empty. */
  readonly active: Deployment | null;
  /** Previous release available for rollback, or null. */
  readonly previous: Release | null;
  /** Active migration barrier blocking rollback, or null. */
  readonly migrationBarrier: MigrationBarrier | null;
  /** Known feature flags in this environment. */
  readonly flags: readonly Flag[];
  /** Recent platform events for this environment. */
  readonly recentEvents: readonly PlatformEvent[];
}

/** Pattern for safe environment names. */
const ENV_NAME = /^[a-z][a-z0-9-]*$/;

/** Pattern for safe application names. */
const APP_NAME = /^[a-z][a-z0-9-]*$/;

/** Pattern for safe feature flag names. */
const FLAG_NAME = /^[a-z][a-z0-9._-]*$/;

/** Pattern for safe secret variable names. */
const SECRET_NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * Tells whether a string is a valid environment name.
 * @param value Candidate name.
 * @returns True for lowercase alphanumeric/hyphen names starting with a letter.
 */
export function isValidEnvName(value: string): boolean {
  return ENV_NAME.test(value);
}

/**
 * Tells whether a string is a valid application name.
 * @param value Candidate name.
 * @returns True for lowercase alphanumeric/hyphen names starting with a letter.
 */
export function isValidAppName(value: string): boolean {
  return APP_NAME.test(value);
}

/**
 * Tells whether a string is a valid feature flag name.
 * @param value Candidate name.
 * @returns True for lowercase alphanumeric/dot/underscore/hyphen names starting with a letter.
 */
export function isValidFlagName(value: string): boolean {
  return FLAG_NAME.test(value);
}

/**
 * Tells whether a string is a valid secret environment variable name.
 * @param value Candidate name.
 * @returns True for uppercase POSIX environment variable names.
 */
export function isValidSecretName(value: string): boolean {
  return SECRET_NAME.test(value);
}

/**
 * Tells whether a string is a known platform event kind.
 * @param value Candidate kind.
 * @returns True when `value` is one of `EVENT_KINDS`.
 */
export function isEventKind(value: string): value is EventKind {
  return EVENT_KINDS.some((kind) => kind === value);
}

/**
 * Checks whether a string is a canonical single-origin HTTP endpoint path (single leading `/`,
 * no scheme, host, `//`, backslash, dot-segments, query, fragment, or whitespace).
 * @param value Candidate path string.
 * @returns True when valid and canonical.
 */
export function isCanonicalEndpointPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (value.includes('//') || value.includes('\\') || value.includes('://')) return false;
  if (/[\s?#@]/.test(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  const segments = value.split('/').slice(1);
  if (segments.some((seg) => seg === '.' || seg === '..')) return false;
  try {
    const parsed = new URL(value, 'http://localhost');
    return (
      parsed.origin === 'http://localhost' &&
      parsed.pathname === value &&
      parsed.search === '' &&
      parsed.hash === ''
    );
  } catch {
    return false;
  }
}

/**
 * Tells whether a string is a valid flag state (`on` or `off`).
 * @param value Candidate state.
 * @returns True when `value` is `on` or `off`.
 */
export function isFlagState(value: string): value is FlagState {
  return value === 'on' || value === 'off';
}

/**
 * Converts a validated release manifest into a `Release` domain object.
 * @param manifest Validated manifest.
 * @returns The `Release` domain object.
 */
export function releaseFromManifest(manifest: ReleaseManifest): Release {
  return {
    app: manifest.app,
    version: manifest.version,
    digest: manifest.image_digest,
    requirements: manifest.requirements.map((req) => req.id),
    secrets: manifest.secrets,
    flags: manifest.flags,
    migrations: manifest.migrations,
    migrationsForwardOnly: manifest.migrationsForwardOnly,
    migrationsBackwardCompatible: manifest.migrationsBackwardCompatible,
    migrationCommand: manifest.migrationCommand,
    health: manifest.health,
    ready: manifest.ready,
    port: manifest.port,
  };
}
