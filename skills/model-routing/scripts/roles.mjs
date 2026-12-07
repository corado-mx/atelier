#!/usr/bin/env node
// Resolves a role from atelier.roles.json and prints one verdict with a stable code.
// Usage: node roles.mjs <role> [--file <path>] [--available <id,id>] [--json]
// Exit codes: 0 dispatch to the printed model, 1 do not dispatch (see code), 2 usage error.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Roles every atelier.roles.json must define. */
export const REQUIRED_ROLES = ['writer', 'reviewer', 'security-reviewer'];

/** Hosts a role may run on. */
export const HOSTS = ['claude-code', 'antigravity', 'codex'];

/**
 * @typedef {object} Verdict
 * @property {boolean} ok True when the caller may dispatch to `model`.
 * @property {string} code Stable code: ok, roles-file-missing, roles-file-invalid, role-missing,
 *   reviewer-same-as-writer, security-reviewer-same-as-writer, model-unavailable.
 * @property {string} role The role that was asked for.
 * @property {string | null} model The model the role requires, when known.
 * @property {string | null} host The host that runs the role, when known.
 * @property {string} message One line for people.
 */

/**
 * Finds the repository root: the nearest folder at or above `start` that holds `.git`.
 * @param {string} start Folder to start from.
 * @returns {string | null} The repository root, or null outside a repository.
 */
export function findRepoRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Finds atelier.roles.json in `start` or a parent folder, never above the repository root, so
 * another project's roles file is never used. Outside a repository only `start` is searched.
 * @param {string} start Folder to start from.
 * @returns {string | null} The file path, or null when none exists.
 */
export function findRolesFile(start) {
  const stop = findRepoRoot(start);
  let dir = resolve(start);
  for (;;) {
    const candidate = join(dir, 'atelier.roles.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (stop === null || dir === stop || parent === dir) return null;
    dir = parent;
  }
}

/**
 * Normalizes a model id for comparison.
 * @param {string} id Model id as written.
 * @returns {string} The id, trimmed and lowercased.
 */
export function normalizeModel(id) {
  return id.trim().toLowerCase();
}

/**
 * Reads one role entry, accepting only an own property with a string model and a known host.
 * @param {Record<string, unknown>} roles The `roles` object from the file.
 * @param {string} role Role name.
 * @returns {{ model: string, host: string } | null} The entry, or null when it is missing or invalid.
 */
function readRole(roles, role) {
  if (!Object.hasOwn(roles, role)) return null;
  const entry = roles[role];
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const fields = /** @type {Record<string, unknown>} */ (entry);
  if (typeof fields.model !== 'string' || fields.model.trim() === '') return null;
  if (typeof fields.host !== 'string' || !HOSTS.includes(fields.host)) return null;
  return { model: fields.model.trim(), host: fields.host };
}

/**
 * Checks the parsed roles file and returns a list of problems.
 * @param {unknown} data Parsed JSON.
 * @returns {string[]} Problems; empty when the file is valid.
 */
export function validateRoles(data) {
  /** @type {string[]} */
  const problems = [];
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return ['the file must hold a JSON object'];
  }
  const record = /** @type {Record<string, unknown>} */ (data);
  if (record.version !== 1) problems.push('"version" must be 1');
  const roles = record.roles;
  if (typeof roles !== 'object' || roles === null || Array.isArray(roles)) {
    problems.push('"roles" must be an object');
    return problems;
  }
  const roleMap = /** @type {Record<string, unknown>} */ (roles);
  for (const name of REQUIRED_ROLES) {
    const entry = roleMap[name];
    if (typeof entry !== 'object' || entry === null) {
      problems.push(`role "${name}" is missing`);
      continue;
    }
    const fields = /** @type {Record<string, unknown>} */ (entry);
    if (typeof fields.model !== 'string' || fields.model.trim() === '') {
      problems.push(`role "${name}" needs a "model" string`);
    }
    if (typeof fields.host !== 'string' || !HOSTS.includes(fields.host)) {
      problems.push(`role "${name}" needs "host" set to one of ${HOSTS.join(', ')}`);
    }
  }
  return problems;
}

/**
 * Resolves one role to a verdict.
 * @param {object} options Inputs.
 * @param {string} options.role Role to resolve.
 * @param {string | null} options.file Path to atelier.roles.json, or null when none was found.
 * @param {string[] | null} options.available Model ids available now, or null to skip that check.
 * @returns {Verdict} The verdict.
 */
export function resolveRole({ role, file, available }) {
  /** @type {Verdict} */
  const base = { ok: false, code: '', role, model: null, host: null, message: '' };
  if (file === null || !existsSync(file)) {
    return {
      ...base,
      code: 'roles-file-missing',
      message: 'No atelier.roles.json found. Ask the owner to add one; do not guess models.',
    };
  }
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...base, code: 'roles-file-invalid', message: `${file} is not valid JSON: ${reason}` };
  }
  const problems = validateRoles(data);
  if (problems.length > 0) {
    return { ...base, code: 'roles-file-invalid', message: `${file}: ${problems.join('; ')}` };
  }
  const roles = /** @type {Record<string, unknown>} */ (
    /** @type {{ roles: unknown }} */ (data).roles
  );
  const entry = readRole(roles, role);
  if (entry === null) {
    const known = Object.keys(roles).join(', ');
    const code = Object.hasOwn(roles, role) ? 'roles-file-invalid' : 'role-missing';
    const reason =
      code === 'role-missing' ? 'is not in' : 'needs a "model" string and a known "host" in';
    return { ...base, code, message: `Role "${role}" ${reason} ${file}. Known roles: ${known}.` };
  }
  const found = { ...base, model: entry.model, host: entry.host };
  const writer = readRole(roles, 'writer');
  for (const checker of ['reviewer', 'security-reviewer']) {
    const other = readRole(roles, checker);
    if (
      writer !== null &&
      other !== null &&
      normalizeModel(other.model) === normalizeModel(writer.model)
    ) {
      return {
        ...found,
        code: `${checker}-same-as-writer`,
        message: `writer and ${checker} both use ${writer.model}; the model that writes never reviews.`,
      };
    }
  }
  const availableIds = available === null ? null : available.map(normalizeModel);
  if (availableIds !== null && !availableIds.includes(normalizeModel(entry.model))) {
    const list = available.length > 0 ? available.join(', ') : 'none';
    return {
      ...found,
      code: 'model-unavailable',
      message: `Role "${role}" needs ${entry.model} on ${entry.host}, which is not available (available: ${list}). Report this; do not substitute.`,
    };
  }
  return {
    ...found,
    ok: true,
    code: 'ok',
    message: `Dispatch "${role}" to ${entry.model} on ${entry.host}, and name the model.`,
  };
}

/**
 * Parses command-line arguments.
 * @param {string[]} argv Arguments after the script name.
 * @returns {{ role: string | null, file: string | null, available: string[] | null, json: boolean }}
 *   Parsed options.
 */
function parseArgs(argv) {
  /** @type {{ role: string | null, file: string | null, available: string[] | null, json: boolean }} */
  const options = { role: null, file: null, available: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') options.json = true;
    else if (arg === '--file') options.file = argv[++i] ?? null;
    else if (arg === '--available') {
      options.available = (argv[++i] ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id !== '');
    } else if (options.role === null && !arg.startsWith('--')) options.role = arg;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (options.role === null) {
    process.stderr.write(
      'usage: roles.mjs <role> [--file <path>] [--available <id,id>] [--json]\n',
    );
    return 2;
  }
  const file = options.file ?? findRolesFile(process.cwd());
  const verdict = resolveRole({ role: options.role, file, available: options.available });
  if (options.json) process.stdout.write(`${JSON.stringify(verdict)}\n`);
  else process.stdout.write(`${verdict.ok ? 'OK' : 'STOP'} ${verdict.code}: ${verdict.message}\n`);
  return verdict.ok ? 0 : 1;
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
