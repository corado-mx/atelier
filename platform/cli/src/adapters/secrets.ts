// Secrets provider backed strictly by Bitwarden Secrets Manager (`bws run`). Never falls back to
// host environment variables, always denies `BWS_ACCESS_TOKEN` and reserved names, enforces an
// explicit target environment allowlist, and surfaces all `bws` failures cleanly without printing
// secret values.

import { isAbsolute } from 'node:path';
import { isObject } from '../json.ts';
import { isReservedSecretName } from '../manifest.ts';
import type { SecretBundle, SecretsProvider } from '../ports.ts';
import { assertAllowedTarget } from './allowlist.ts';
import { realProcessRunner, type ProcessRunner } from './process.ts';

/** Default environments permitted to call the external `bws` secrets service. */
const DEFAULT_ALLOWED_BWS_ENVS: readonly string[] = ['candidate'];

/** Options for constructing the `bws` secrets provider. */
export interface BwsSecretsOptions {
  /** Process runner seam (defaults to real `execFile`). */
  readonly runner?: ProcessRunner;
  /** Host environment map (defaults to `process.env`). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Node executable used inside `bws run` to emit requested variables safely. */
  readonly nodeBin?: string;
  /** Allowlist of target environment names permitted to invoke external `bws` (defaults to `['candidate']`). */
  readonly allowedEnvs?: readonly string[];
}

/** Inline Node script executed inside `bws run` to print only the requested keys as JSON. */
const EXTRACT_SCRIPT =
  'const out={};for(const k of process.argv.slice(1)){if(process.env[k]!==undefined)out[k]=process.env[k];}process.stdout.write(JSON.stringify(out));';

/**
 * Collects requested keys from the JSON map returned by `bws run`.
 * @param names Requested secret names.
 * @param source Values returned by `bws`.
 * @returns Resolved secret bundle.
 */
function pickSecrets(
  names: readonly string[],
  source: Readonly<Record<string, string | undefined>>,
): SecretBundle {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of names) {
    const value = source[name];
    if (value !== undefined) values[name] = value;
    else missing.push(name);
  }
  return { values, missing, source: 'bws' };
}

/**
 * Parses the JSON object printed by `EXTRACT_SCRIPT` into a string map.
 * @param stdout Raw JSON stdout.
 * @returns Parsed string values.
 * @throws {Error} When stdout is not a JSON object.
 */
function parseSecretMap(stdout: string): Readonly<Record<string, string>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('bws run returned non-JSON output while resolving secrets');
  }
  if (!isObject(parsed)) {
    throw new Error('bws run returned an unexpected payload while resolving secrets');
  }
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'string') values[key] = value;
  }
  return values;
}

/**
 * Creates a `SecretsProvider` that resolves secret values strictly through `bws run` for
 * allowlisted environments. Never falls back to host environment variables.
 * @param options Optional process runner, environment, and allowlist overrides.
 * @returns The `SecretsProvider` adapter.
 */
export function bwsSecretsProvider(options: BwsSecretsOptions = {}): SecretsProvider {
  const runner = options.runner ?? realProcessRunner();
  const env = options.env ?? process.env;
  const nodeBin = options.nodeBin ?? process.execPath;
  if (!isAbsolute(nodeBin)) {
    throw new Error('bwsSecretsProvider requires an absolute nodeBin path');
  }
  const allowedEnvs = options.allowedEnvs ?? DEFAULT_ALLOWED_BWS_ENVS;

  return {
    async resolve(names, targetEnv) {
      for (const name of names) {
        if (name === 'BWS_ACCESS_TOKEN' || isReservedSecretName(name)) {
          throw new Error(`secret name "${name}" is denied and cannot be resolved`);
        }
      }
      if (names.length === 0) return { values: {}, missing: [], source: 'none' };
      assertAllowedTarget('bwsSecretsProvider', targetEnv, allowedEnvs);
      const token = env['BWS_ACCESS_TOKEN'];
      if (token === undefined || token.trim() === '') {
        throw new Error(
          'bws is not configured: BWS_ACCESS_TOKEN is required to resolve declared secrets',
        );
      }
      let result;
      try {
        result = await runner.run(
          'bws',
          ['run', '--no-inherit-env', '--', nodeBin, '-e', EXTRACT_SCRIPT, ...names],
          { env },
        );
      } catch (error) {
        const code =
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          typeof error.code === 'string'
            ? error.code
            : 'spawn-error';
        throw new Error(`bws failed to execute (${code}) while resolving secrets`, {
          cause: error,
        });
      }
      if (result.timedOut === true) {
        throw new Error('bws timed out while resolving secrets');
      }
      if (result.exitCode !== 0) {
        // Never echo bws stderr/stdout in case it mentions tokens or secret material.
        throw new Error(
          `bws failed while resolving secrets (exit code ${String(result.exitCode)})`,
        );
      }
      const resolved = parseSecretMap(result.stdout);
      return pickSecrets(names, resolved);
    },
  };
}
