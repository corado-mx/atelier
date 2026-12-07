// `atelier.lock.json`: the kit version, the skill selection, a hash for every file the kit owns
// and for every entry it merged into a shared file. It is committed, so every clone knows what
// to install and what to remove.

import { createHash } from 'node:crypto';
import { TIMEOUTS } from '../../guard/src/registrations.ts';
import { isObject } from './json.ts';
import { isProfile, type Profile } from './kit/profiles.ts';

/** An entry merged into a shared file, as the lock records it. */
export interface LockedEntry {
  /** `json-key` for a key in an object, `json-item` for an array item, `line` for a text line. */
  readonly kind: 'json-key' | 'json-item' | 'line';
  /** The file, relative to the repository root. */
  readonly file: string;
  /** Keys of the holding object or array; empty for a line. */
  readonly at: readonly string[];
  /** The key, for a `json-key` entry. */
  readonly key?: string;
  /** `sha256:` and the hex digest of the value's canonical JSON, or of the line. */
  readonly hash: string;
  /** How many of the last keys in `at` the kit created, so removal prunes only those. */
  readonly owns?: number;
  /**
   * True when the repository already had this exact entry before the kit wrote it: the kit
   * checks it but never removes it.
   */
  readonly preexisting?: true;
}

/** Shared files the kit merges into at the repository root. */
export const SHARED_FILES = {
  claudeSettings: '.claude/settings.json',
  antigravityHooks: '.agents/hooks.json',
  claudeMcp: '.mcp.json',
  antigravityMcp: '.agents/mcp_config.json',
  gitignore: '.gitignore',
} as const;

/** The `.gitignore` lines the kit writes: one per host plugin folder. */
export const KIT_IGNORE_LINES = ['/.claude/skills/atelier/', '/.agents/plugins/atelier/'] as const;

/** The Antigravity hook group the kit owns in `.agents/hooks.json`. */
const ANTIGRAVITY_GROUP = 'atelier-guard';

/** The MCP server keys the kit ships. Only these can be the kit's; a user's own `atelier-x` is not. */
export const KIT_MCP_KEYS = ['atelier-linear'] as const;

/** The guard path in a Claude Code hook: the session folder, any `../`, then the bundled guard. */
const CLAUDE_GUARD_ARG = /^\$\{CLAUDE_PROJECT_DIR\}\/(?:\.\.\/)*\.atelier\/guard\.mjs$/;

/**
 * Tells whether a value is a Claude Code hook group exactly as the kit writes it: a `matcher` and
 * hooks that each run `node <guard> --host claude`, with no other keys. A group that only names
 * the guard path, in a comment or another argument, is not the kit's.
 * @param value A parsed value.
 * @returns True for a kit hook group.
 */
export function isGuardHookGroup(value: unknown): boolean {
  if (!isObject(value) || Object.keys(value).some((k) => k !== 'matcher' && k !== 'hooks')) {
    return false;
  }
  if (value['matcher'] !== undefined && typeof value['matcher'] !== 'string') return false;
  const hooks = value['hooks'];
  if (!Array.isArray(hooks) || hooks.length === 0) return false;
  const allowed = new Set(['type', 'command', 'args', 'timeout', 'onFailure']);
  return hooks.every((hook: unknown) => {
    if (!isObject(hook) || Object.keys(hook).some((k) => !allowed.has(k))) return false;
    const args = hook['args'];
    return (
      hook['type'] === 'command' &&
      hook['command'] === 'node' &&
      Array.isArray(args) &&
      args.length === 3 &&
      typeof args[0] === 'string' &&
      CLAUDE_GUARD_ARG.test(args[0]) &&
      args[1] === '--host' &&
      args[2] === 'claude'
    );
  });
}

/** The settings file of each workspace package, below the package folder. */
const PACKAGE_SETTINGS = '/.claude/settings.json';

/**
 * Tells whether a path from a lock names a shared file the kit merges into: one of the root files,
 * or a workspace package's `.claude/settings.json` below folders that are not hidden.
 * @param path A path from the lock.
 * @returns True for such a file.
 */
function isSharedPath(path: string): boolean {
  if (!isPlainPath(path)) return false;
  if (Object.values(SHARED_FILES).some((file) => file === path)) return true;
  if (!path.endsWith(PACKAGE_SETTINGS)) return false;
  return path
    .slice(0, -PACKAGE_SETTINGS.length)
    .split('/')
    .every((part) => !part.startsWith('.'));
}

/**
 * Hashes bytes or text.
 * @param data The content.
 * @returns `sha256:` and the hex digest.
 */
export function sha256(data: Uint8Array | string): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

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
  /** Every entry merged into a shared file. */
  readonly entries: readonly LockedEntry[];
  /** Shared files the kit created, removed again once they are empty. */
  readonly created: readonly string[];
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
 * Tells whether a lock entry has a shape only the kit writes. A committed lock is untrusted: an
 * entry that names a user's line, key or hook group would make install and uninstall delete it.
 * - a line: one of the kit's own ignore lines, by hash;
 * - a key: an `atelier-` server in an MCP list, or the kit's group in `.agents/hooks.json`;
 * - an array item: a hook group under `hooks.<event>` in a Claude Code settings file. Its hash
 *   cannot show what it runs, so install and uninstall also check the item names the guard.
 * @param entry The entry.
 * @returns True for a kit shape.
 */
function isKitShape(entry: LockedEntry): boolean {
  const at = entry.at.join('.');
  if (entry.kind === 'line') {
    return at === '' && KIT_IGNORE_LINES.some((line) => sha256(line) === entry.hash);
  }
  if (entry.kind === 'json-key') {
    const key = entry.key ?? '';
    if (entry.file === SHARED_FILES.antigravityHooks) return at === '' && key === ANTIGRAVITY_GROUP;
    const mcp = entry.file === SHARED_FILES.claudeMcp || entry.file === SHARED_FILES.antigravityMcp;
    return mcp && at === 'mcpServers' && KIT_MCP_KEYS.some((name) => name === key);
  }
  const events: readonly string[] = Object.keys(TIMEOUTS);
  return (
    entry.file.endsWith(SHARED_FILES.claudeSettings) &&
    entry.at.length === 2 &&
    entry.at[0] === 'hooks' &&
    events.includes(entry.at[1] ?? '')
  );
}

/**
 * Reads one locked entry.
 * @param value Any value.
 * @returns The entry, or undefined when its shape is wrong.
 */
function readEntry(value: unknown): LockedEntry | undefined {
  if (!isObject(value)) return undefined;
  const { kind, file, at, key, hash, owns, preexisting } = value;
  if (kind !== 'json-key' && kind !== 'json-item' && kind !== 'line') return undefined;
  if (typeof file !== 'string' || typeof hash !== 'string' || !isStrings(at)) return undefined;
  if (!isSharedPath(file) || (kind === 'line') !== (file === SHARED_FILES.gitignore)) {
    return undefined;
  }
  if (preexisting !== undefined && preexisting !== true) return undefined;
  const ownsOk =
    owns === undefined ||
    (typeof owns === 'number' && Number.isInteger(owns) && owns > 0 && owns <= at.length);
  if (!ownsOk) return undefined;
  const base: LockedEntry = {
    kind,
    file,
    at,
    hash,
    ...(owns === undefined ? {} : { owns }),
    ...(preexisting === true ? { preexisting } : {}),
  };
  if (kind === 'json-key' && typeof key !== 'string') return undefined;
  const entry: LockedEntry =
    kind === 'json-key' && typeof key === 'string' ? { ...base, key } : base;
  return isKitShape(entry) ? entry : undefined;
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
  const { lockfileVersion, version, profile, added, removed, skills, files, entries, created } =
    value;
  if (lockfileVersion !== LOCKFILE_VERSION) {
    return `lockfileVersion is ${JSON.stringify(lockfileVersion)}, not ${String(LOCKFILE_VERSION)}`;
  }
  if (typeof version !== 'string' || !isVersion(version)) return 'version is not x.y.z';
  if (profile !== null && !isProfile(profile))
    return `profile ${JSON.stringify(profile)} is unknown`;
  if (!isStrings(added) || !isStrings(removed) || !isStrings(skills) || !isStrings(created)) {
    return 'added, removed, skills and created must be lists of names';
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
  if (!Array.isArray(entries)) return 'entries must be a list';
  const read = entries.map(readEntry);
  const parsed = read.filter((entry) => entry !== undefined);
  if (parsed.length !== read.length) {
    return 'an entry has the wrong shape, or names a file, line, key or hook group the kit does not write';
  }
  const badCreated = created.find((path) => !isSharedPath(path));
  if (badCreated !== undefined) {
    return `created lists ${JSON.stringify(badCreated)}, which is not a file the kit merges into`;
  }
  return {
    lockfileVersion: LOCKFILE_VERSION,
    version,
    profile,
    added,
    removed,
    skills,
    files: fileHashes,
    entries: parsed,
    created,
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
