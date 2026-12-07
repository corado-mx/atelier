#!/usr/bin/env node
// Read-only readiness check for restic. Runs `restic version` and reports which repository,
// password and storage-key variables are set, by name only. It never opens the repository and
// never prints a value, not even the repository location.
// Adapted from magnus919/agent-skills restic/scripts/restic-preflight.sh (MIT); see NOTICE.md.
// Usage: node restic-preflight.mjs [--want <version>] [--json]
// Exit codes: 0 ready, 1 not ready (the report names why), 2 usage error.

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {object} Report
 * @property {boolean} ok True when every check passed.
 * @property {string | null} version The installed restic version, or null.
 * @property {string} repository The variable that sets the repository, or "unset".
 * @property {string} backend The backend type from the repository prefix, or "unknown".
 * @property {string} password The variable that sets the password, or "unset".
 * @property {string[]} codes Stable codes for each problem; empty when ready.
 */

/** Storage-key variables each backend needs. */
const BACKEND_KEYS = {
  s3: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
  b2: ['B2_ACCOUNT_ID', 'B2_ACCOUNT_KEY'],
};

/**
 * Runs `restic version` and returns its first output line, or null when restic is missing or fails.
 * @param {NodeJS.ProcessEnv} env Environment for the child.
 * @returns {string | null} The output line.
 */
function resticVersion(env) {
  const run = spawnSync('restic', ['version'], { env, encoding: 'utf8' });
  if (run.error !== undefined || run.status !== 0) return null;
  return run.stdout.split('\n')[0] ?? null;
}

/**
 * Reads the first line of a repository file, or null when it cannot be read. The value is used
 * only for its backend prefix and never printed.
 * @param {string} path The file named by RESTIC_REPOSITORY_FILE.
 * @returns {string | null} The first line.
 */
function readFirstLine(path) {
  try {
    return readFileSync(path, 'utf8').split('\n')[0].trim();
  } catch {
    return null;
  }
}

/**
 * Checks restic's version and which variables are set.
 * @param {object} options Inputs.
 * @param {NodeJS.ProcessEnv} options.env Environment to read names from.
 * @param {string | null} options.want The exact version expected, or null for any.
 * @param {(env: NodeJS.ProcessEnv) => string | null} [options.version] Reads the version line.
 * @param {(path: string) => string | null} [options.readRepositoryFile] Reads the repository file.
 * @returns {Report} The report.
 */
export function preflight({
  env,
  want,
  version = resticVersion,
  readRepositoryFile = readFirstLine,
}) {
  /** @type {string[]} */
  const codes = [];
  const line = version(env);
  const found = line === null ? null : (/\brestic\s+(\d+\.\d+\.\d+)/.exec(line)?.[1] ?? null);
  if (line === null) codes.push('restic-missing');
  else if (want !== null && found !== want) codes.push('version-mismatch');

  /**
   * Tells whether a variable is set to a non-empty value.
   * @param {string} name Variable name.
   * @returns {boolean} True when set.
   */
  const set = (name) => (env[name] ?? '') !== '';
  const repository = ['RESTIC_REPOSITORY', 'RESTIC_REPOSITORY_FILE'].find(set) ?? 'unset';
  const password =
    ['RESTIC_PASSWORD_COMMAND', 'RESTIC_PASSWORD_FILE', 'RESTIC_PASSWORD'].find(set) ?? 'unset';
  if (repository === 'unset') codes.push('repository-unset');
  if (password === 'unset') codes.push('password-unset');

  let backend = 'unknown';
  /** @type {string | null} */
  let location = null;
  if (repository === 'RESTIC_REPOSITORY') location = env.RESTIC_REPOSITORY ?? '';
  if (repository === 'RESTIC_REPOSITORY_FILE') {
    location = readRepositoryFile(env.RESTIC_REPOSITORY_FILE ?? '');
    if (location === null || location === '') codes.push('repository-unreadable');
  }
  if (location !== null && location !== '') {
    backend = /^([a-z0-9]+):/.exec(location)?.[1] ?? 'local';
  }
  const keys = BACKEND_KEYS[/** @type {keyof typeof BACKEND_KEYS} */ (backend)] ?? [];
  if (keys.some((name) => !set(name))) codes.push('backend-keys-missing');

  return { ok: codes.length === 0, version: found, repository, backend, password, codes };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const rest = argv.filter((arg) => arg !== '--json');
  /** @type {string | null} */
  let want = null;
  if (rest[0] === '--want' && rest.length === 2) want = rest[1];
  else if (rest.length !== 0) {
    process.stderr.write('usage: restic-preflight.mjs [--want <version>] [--json]\n');
    return 2;
  }
  const report = preflight({ env: process.env, want });
  if (json) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    process.stdout.write(
      `restic: ${report.version ?? 'missing'}\nrepository: ${report.repository} (${report.backend})\npassword: ${report.password}\n`,
    );
    process.stdout.write(report.ok ? 'READY\n' : `NOT READY: ${report.codes.join(', ')}\n`);
  }
  return report.ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink such as a package manager's bin link (Node resolves symlinks in `import.meta.url` but not
 * in `process.argv[1]`).
 * @returns {boolean} True when run as a command, false when imported.
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
