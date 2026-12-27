// Release manifest parsing and validation. Collects every validation refusal at once.

import type { Notice } from './cli/notice.ts';
import {
  isCanonicalEndpointPath,
  isValidAppName,
  isValidFlagName,
  isValidSecretName,
  type ReleaseManifest,
  type ReleaseRequirement,
} from './domain.ts';
import { isObject, readBoolean, readString, readStringArray } from './json.ts';

/** Default container HTTP port when omitted from a manifest. */
const DEFAULT_PORT = 8080;

/** Strict immutable OCI image digest (`name@sha256:<64 lowercase hex>`). */
const IMMUTABLE_IMAGE_DIGEST = /^[a-z0-9][a-z0-9._/-]*@sha256:[0-9a-f]{64}$/;

/** Test-only fallback allowing local mutable tags when explicitly opted in. */
const MUTABLE_IMAGE_REF = /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/;

/** Environment variable names that may never be declared as runtime secrets. */
const RESERVED_SECRET_NAMES = new Set<string>([
  'PATH',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DOCKER_CONFIG',
  'CONTAINER_HOST',
  'PORT',
  'APP_ENV',
  'BWS_ACCESS_TOKEN',
  'NODE_OPTIONS',
]);

/** Options controlling manifest validation. */
export interface ParseManifestOptions {
  /** Test-only opt-out permitting mutable image tags instead of `name@sha256:<64 hex>`. */
  readonly allowMutableImageRefs?: boolean;
}

/** Result of parsing a release manifest. */
export type ManifestResult =
  | { readonly manifest: ReleaseManifest; readonly refusals: readonly [] }
  | { readonly manifest: null; readonly refusals: readonly Notice[] };

/**
 * Builds a manifest validation refusal.
 * @param message What is invalid.
 * @returns The notice.
 */
function invalid(message: string): Notice {
  return { code: 'invalid-manifest', message };
}

/**
 * Tells whether a secret name is reserved by the runtime or platform.
 * @param name Candidate secret environment variable name.
 * @returns True when reserved and forbidden.
 */
export function isReservedSecretName(name: string): boolean {
  return RESERVED_SECRET_NAMES.has(name) || name.startsWith('ATELIER_');
}

/**
 * Validates the `requirements` array, accepting either requirement ID strings or
 * `{ id, evidence? }` objects.
 * @param raw Raw JSON value for `requirements`.
 * @param refusals Accumulator for validation errors.
 * @returns Normalized requirements.
 */
function parseRequirements(raw: unknown, refusals: Notice[]): readonly ReleaseRequirement[] {
  if (!Array.isArray(raw)) {
    refusals.push(invalid('manifest.requirements must be an array'));
    return [];
  }
  const items: ReleaseRequirement[] = [];
  for (const [index, entry] of raw.entries()) {
    if (typeof entry === 'string') {
      if (entry.trim() === '') {
        refusals.push(invalid(`manifest.requirements[${String(index)}] must be non-empty`));
      } else {
        items.push({ id: entry, evidence: [] });
      }
      continue;
    }
    if (!isObject(entry)) {
      refusals.push(
        invalid(`manifest.requirements[${String(index)}] must be a string or { id, evidence? }`),
      );
      continue;
    }
    const id = readString(entry, 'id');
    if (id === undefined || id.trim() === '') {
      refusals.push(
        invalid(`manifest.requirements[${String(index)}].id must be a non-empty string`),
      );
      continue;
    }
    const evidenceRaw = entry['evidence'];
    let evidence: readonly string[] = [];
    if (evidenceRaw !== undefined) {
      const parsed = readStringArray(entry, 'evidence');
      if (parsed === undefined) {
        refusals.push(
          invalid(`manifest.requirements[${String(index)}].evidence must be a string array`),
        );
        continue;
      }
      evidence = parsed;
    }
    items.push({ id, evidence });
  }
  return items;
}

/**
 * Validates a canonical HTTP endpoint path such as `/up` or `/ready` (single leading `/`,
 * no scheme, host, `//`, query, fragment, or dot-segments).
 * @param value Raw JSON value.
 * @param field Field name for error messages.
 * @param refusals Accumulator for validation errors.
 * @returns The valid canonical path, or undefined.
 */
function parsePath(value: unknown, field: string, refusals: Notice[]): string | undefined {
  if (typeof value !== 'string' || !isCanonicalEndpointPath(value)) {
    refusals.push(
      invalid(
        `${field} is required and must be a canonical path starting with a single "/" (no scheme, host, or "//")`,
      ),
    );
    return undefined;
  }
  return value;
}

/** Parsed migration configuration from a release manifest. */
interface ParsedMigrations {
  readonly run: boolean;
  readonly forwardOnly: boolean;
  readonly backwardCompatible: boolean;
  readonly command: readonly string[];
}

/**
 * Parses and validates `manifest.migrations` with fail-closed rules:
 * - `false` disables migrations.
 * - Running migrations requires an object `{ forward_only: true, backward_compatible: boolean, command: string[] }`.
 * - Bare `true`, missing `backward_compatible`, `forward_only: false`, or missing `command` are refused.
 * @param parsed Root manifest JSON object.
 * @param refusals Accumulator for validation errors.
 * @returns Normalized migration settings, or undefined when invalid.
 */
function parseMigrations(
  parsed: Readonly<Record<string, unknown>>,
  refusals: Notice[],
): ParsedMigrations | undefined {
  const raw = parsed['migrations'];
  if (raw === false) {
    return { run: false, forwardOnly: true, backwardCompatible: true, command: [] };
  }
  if (!isObject(raw)) {
    refusals.push(
      invalid(
        'manifest.migrations must be false or { forward_only: true, backward_compatible: boolean, command: string[] }',
      ),
    );
    return undefined;
  }
  const runRaw = raw['run'];
  const run = runRaw === undefined ? true : readBoolean(raw, 'run');
  if (run === undefined) {
    refusals.push(invalid('manifest.migrations.run must be a boolean'));
    return undefined;
  }
  if (!run) {
    return { run: false, forwardOnly: true, backwardCompatible: true, command: [] };
  }
  const forwardOnly = readBoolean(raw, 'forward_only');
  if (forwardOnly === undefined) {
    refusals.push(
      invalid('manifest.migrations.forward_only must be a boolean when migrations run'),
    );
  } else if (!forwardOnly) {
    refusals.push(
      invalid(
        'manifest.migrations.forward_only must be true: Atelier Platform only supports forward-only migrations',
      ),
    );
  }
  const backwardCompatible = readBoolean(raw, 'backward_compatible');
  if (backwardCompatible === undefined) {
    refusals.push(
      invalid('manifest.migrations.backward_compatible is required (boolean) when migrations run'),
    );
  }
  const command = readStringArray(raw, 'command');
  if (command === undefined || command.length === 0 || command.some((arg) => arg.trim() === '')) {
    refusals.push(
      invalid('manifest.migrations.command must be a non-empty string array when migrations run'),
    );
  }
  if (
    forwardOnly !== true ||
    backwardCompatible === undefined ||
    command === undefined ||
    command.length === 0
  ) {
    return undefined;
  }
  return { run: true, forwardOnly: true, backwardCompatible, command };
}

/**
 * Parses and validates a release manifest from JSON text.
 * @param raw JSON text of the manifest file.
 * @param options Optional validation overrides (test-only mutable image opt-out).
 * @returns The validated manifest, or every validation refusal at once.
 */
export function parseReleaseManifest(
  raw: string,
  options: ParseManifestOptions = {},
): ManifestResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { manifest: null, refusals: [invalid(`manifest is not valid JSON: ${detail}`)] };
  }
  if (!isObject(parsed)) {
    return { manifest: null, refusals: [invalid('manifest must be a JSON object')] };
  }
  const refusals: Notice[] = [];
  const app = readString(parsed, 'app');
  if (app === undefined || !isValidAppName(app)) {
    refusals.push(invalid('manifest.app must match /^[a-z][a-z0-9-]*$/'));
  }
  const version = readString(parsed, 'version');
  if (version === undefined || version.trim() === '') {
    refusals.push(invalid('manifest.version must be a non-empty string'));
  }
  const imageDigest = readString(parsed, 'image_digest');
  const digestPattern =
    options.allowMutableImageRefs === true ? MUTABLE_IMAGE_REF : IMMUTABLE_IMAGE_DIGEST;
  if (imageDigest === undefined || !digestPattern.test(imageDigest)) {
    refusals.push(
      invalid('manifest.image_digest must be an immutable digest matching name@sha256:<64 hex>'),
    );
  }
  const requirements = parseRequirements(parsed['requirements'], refusals);
  const secrets = readStringArray(parsed, 'secrets');
  if (secrets === undefined) {
    refusals.push(invalid('manifest.secrets must be an array of secret names'));
  } else {
    for (const secret of secrets) {
      if (!isValidSecretName(secret)) {
        refusals.push(invalid(`manifest.secrets entry "${secret}" must match /^[A-Z][A-Z0-9_]*$/`));
      } else if (isReservedSecretName(secret)) {
        refusals.push(invalid(`manifest.secrets entry "${secret}" is a reserved variable name`));
      }
    }
  }
  const flags = readStringArray(parsed, 'flags');
  if (flags === undefined) {
    refusals.push(invalid('manifest.flags must be an array of flag names'));
  } else {
    for (const flag of flags) {
      if (!isValidFlagName(flag)) {
        refusals.push(invalid(`manifest.flags entry "${flag}" must match /^[a-z][a-z0-9._-]*$/`));
      }
    }
  }
  const migrations = parseMigrations(parsed, refusals);
  const health = parsePath(parsed['health'], 'manifest.health', refusals);
  const ready = parsePath(parsed['ready'], 'manifest.ready', refusals);
  if (health !== undefined && ready !== undefined && health === ready) {
    refusals.push(invalid('manifest.ready must be distinct from manifest.health'));
  }
  const portRaw = parsed['port'];
  let port = DEFAULT_PORT;
  if (portRaw !== undefined) {
    if (
      typeof portRaw !== 'number' ||
      !Number.isInteger(portRaw) ||
      portRaw < 1 ||
      portRaw > 65535
    ) {
      refusals.push(invalid('manifest.port must be an integer between 1 and 65535'));
    } else {
      port = portRaw;
    }
  }
  if (
    refusals.length > 0 ||
    app === undefined ||
    version === undefined ||
    imageDigest === undefined ||
    secrets === undefined ||
    flags === undefined ||
    migrations === undefined ||
    health === undefined ||
    ready === undefined
  ) {
    return { manifest: null, refusals };
  }
  return {
    manifest: {
      app,
      version,
      image_digest: imageDigest,
      requirements,
      secrets,
      flags,
      migrations: migrations.run,
      migrationsForwardOnly: migrations.forwardOnly,
      migrationsBackwardCompatible: migrations.backwardCompatible,
      migrationCommand: migrations.command,
      health,
      ready,
      port,
    },
    refusals: [],
  };
}
