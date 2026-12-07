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

/** Folders that hold every file the kit owns, relative to the repository root. */
const KIT_FOLDERS = ['.atelier/', '.claude/skills/atelier/', '.agents/plugins/atelier/'];

/**
 * Tells whether a path from a lock is a relative path below the kit's folders. A committed lock
 * is untrusted input: a path such as `../x` or `.git/HEAD` must never reach a write or removal.
 * @param path A path from the lock.
 * @returns True for a plain relative path inside a kit folder.
 */
function isKitPath(path: string): boolean {
  return isPlainPath(path) && KIT_FOLDERS.some((folder) => path.startsWith(folder));
}

/**
 * Tells whether a path is relative, uses `/`, and has no empty, `.` or `..` segment.
 * @param path A path.
 * @returns True for a plain relative path.
 */
function isPlainPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || /[\\:]/.test(path)) return false;
  // No control character: NUL, ESC, CR and the rest could hide a path in terminal output.
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** Skill names: lower case words joined by dashes, the same rule the skill checker applies. */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A version: x.y.z with an optional pre-release tag, as npm writes it. */
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/**
 * Tells whether text is a version npm could publish: x.y.z with an optional pre-release tag.
 * @param text Any text.
 * @returns True for a version.
 */
export function isVersion(text: string): boolean {
  return SEMVER.test(text);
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
  if (typeof version !== 'string' || !isVersion(version)) return 'version is not x.y.z';
  if (profile !== null && !isProfile(profile))
    return `profile ${JSON.stringify(profile)} is unknown`;
  if (!isStrings(added) || !isStrings(removed) || !isStrings(skills)) {
    return 'added, removed and skills must be lists of names';
  }
  const badName = [...added, ...removed, ...skills].find((name) => !SKILL_NAME.test(name));
  if (badName !== undefined) return `${JSON.stringify(badName)} is not a skill name`;
  if (!isObject(files) || !Object.values(files).every((hash) => typeof hash === 'string')) {
    return 'files must map paths to hashes';
  }
  const badPath = Object.keys(files).find((path) => !isKitPath(path));
  if (badPath !== undefined) {
    return `files lists ${JSON.stringify(badPath)}, which is not inside ${KIT_FOLDERS.join(', ')}`;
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
 * Compares two pre-release tags by their dot-separated parts, as semver orders them.
 * @param a A tag.
 * @param b Another tag.
 * @returns Negative, zero or positive.
 */
function comparePre(a: string, b: string): number {
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * Compares two versions by semver precedence: a pre-release sorts before its release.
 * @param a A version.
 * @param b Another version.
 * @returns Negative when a is older, zero when equal, positive when newer.
 */
export function compareVersions(a: string, b: string): number {
  const ma = SEMVER.exec(a);
  const mb = SEMVER.exec(b);
  if (ma === null || mb === null) throw new Error(`not a version: ${ma === null ? a : b}`);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff;
  }
  const pa = ma[4];
  const pb = mb[4];
  if (pa === undefined || pb === undefined) return pa === pb ? 0 : pa === undefined ? 1 : -1;
  return comparePre(pa, pb);
}
