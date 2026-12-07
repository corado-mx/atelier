// `atelier.lock.json`: the kit version, the skill selection and a hash for every file the kit
// owns. It is committed, so every clone knows what to install and what to remove.

import { createHash } from 'node:crypto';
import { isObject } from './json.ts';
import { isProfile, type Profile } from './kit/profiles.ts';

/** The lock file, at the repository root. */
export const LOCK_PATH = 'atelier.lock.json';

/** The lock format this CLI writes and reads. */
const LOCKFILE_VERSION = 1;

/** The lock file's content. */
export interface Lock {
  /** The lock format. */
  readonly lockfileVersion: typeof LOCKFILE_VERSION;
  /** The kit version that wrote it. */
  readonly version: string;
  /** The profile, or null for the core only. */
  readonly profile: Profile | null;
  /** Skills added beyond the profile. */
  readonly added: readonly string[];
  /** Profile skills left out. */
  readonly removed: readonly string[];
  /** Every installed skill. */
  readonly skills: readonly string[];
  /** Hash of every file the kit owns, by path relative to the root. */
  readonly files: Readonly<Record<string, string>>;
}

/**
 * Hashes bytes or text.
 * @param data The content.
 * @returns `sha256:` and the hex digest.
 */
export function sha256(data: Uint8Array | string): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

/**
 * Tells whether a value is a list of strings.
 * @param value Any value.
 * @returns True for an array of strings.
 */
function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * Parses the lock file.
 * @param text The file.
 * @returns The lock, or a message saying what is wrong.
 */
export function parseLock(text: string): Lock | string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'it is not valid JSON';
  }
  if (!isObject(value)) return 'it is not a JSON object';
  const { lockfileVersion, version, profile, added, removed, skills, files } = value;
  if (lockfileVersion !== LOCKFILE_VERSION) {
    return `lockfileVersion is ${JSON.stringify(lockfileVersion)}, not ${String(LOCKFILE_VERSION)}`;
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))
    return 'version is not x.y.z';
  if (profile !== null && !isProfile(profile))
    return `profile ${JSON.stringify(profile)} is unknown`;
  if (!isStrings(added) || !isStrings(removed) || !isStrings(skills)) {
    return 'added, removed and skills must be lists of names';
  }
  if (!isObject(files) || !Object.values(files).every((hash) => typeof hash === 'string')) {
    return 'files must map paths to hashes';
  }
  const fileHashes = Object.fromEntries(
    Object.entries(files).flatMap(([path, hash]) =>
      typeof hash === 'string' ? [[path, hash]] : [],
    ),
  );
  return {
    lockfileVersion: LOCKFILE_VERSION,
    version,
    profile,
    added,
    removed,
    skills,
    files: fileHashes,
  };
}

/**
 * Builds a lock.
 * @param fields Everything but the format version.
 * @returns The lock.
 */
export function makeLock(fields: Omit<Lock, 'lockfileVersion'>): Lock {
  return { lockfileVersion: LOCKFILE_VERSION, ...fields };
}

/**
 * Renders the lock file.
 * @param lock The lock.
 * @returns The text, with stable key order and a final new line.
 */
export function renderLock(lock: Lock): string {
  const sortedFiles = Object.fromEntries(
    Object.entries(lock.files).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  return `${JSON.stringify({ ...lock, files: sortedFiles }, null, 2)}\n`;
}

/**
 * Compares two x.y.z versions.
 * @param a A version.
 * @param b Another version.
 * @returns Negative when a is older, zero when equal, positive when newer.
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
