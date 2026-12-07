// `atelier.lock.json`: the kit version, the providers and each one's skills, a hash for every file
// the kit owns and for every entry it merged into a shared file. It is committed, so every clone
// knows what to install and what to remove.

import { createHash } from 'node:crypto';
import { CODEX_GUARD_COMMAND, TIMEOUTS } from '../../guard/src/registrations.ts';
import { isObject } from './json.ts';
import { isProfile, type Profile } from './kit/profiles.ts';
import {
  ignoreLine,
  isProvider,
  PROVIDER_TREES,
  PROVIDERS,
  type Provider,
} from './kit/providers.ts';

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
  codexHooks: '.codex/hooks.json',
  gitignore: '.gitignore',
} as const;

/** The Antigravity hook group the kit owns in `.agents/hooks.json`. */
export const ANTIGRAVITY_GROUP = 'atelier-guard';

/** The bundled guard, which every hook group the kit registers runs. */
export const GUARD_FILE = '.atelier/guard.mjs';

/** The guard path in a Claude Code hook: the session folder, any `../`, then the bundled guard. */
const CLAUDE_GUARD_ARG = /^\$\{CLAUDE_PROJECT_DIR\}\/(?:\.\.\/)*\.atelier\/guard\.mjs$/;

/** The command of the kit's Antigravity hooks. */
const ANTIGRAVITY_GUARD_COMMAND = `node ${GUARD_FILE} --host antigravity`;

/**
 * Tells whether a value is a Claude Code hook group exactly as the kit writes it: a `matcher` and
 * hooks that each run `node <guard> --host claude`, with no other keys. A group that only names
 * the guard path, in a comment or another argument, is not the kit's.
 * @param value A parsed value.
 * @returns True for a kit hook group.
 */
function isGuardHookGroup(value: unknown): boolean {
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

/**
 * Tells whether a value is a Codex hook group exactly as the kit writes it: hooks that each run
 * the kit's guard command, with no other keys.
 * @param value A parsed value.
 * @returns True for a kit hook group.
 */
function isCodexGuardGroup(value: unknown): boolean {
  if (!isObject(value) || Object.keys(value).some((k) => k !== 'matcher' && k !== 'hooks')) {
    return false;
  }
  if (value['matcher'] !== undefined && typeof value['matcher'] !== 'string') return false;
  const hooks = value['hooks'];
  if (!Array.isArray(hooks) || hooks.length === 0) return false;
  const allowed = new Set(['type', 'command', 'timeout', 'onFailure']);
  return hooks.every(
    (hook: unknown) =>
      isObject(hook) &&
      !Object.keys(hook).some((k) => !allowed.has(k)) &&
      hook['type'] === 'command' &&
      hook['command'] === CODEX_GUARD_COMMAND,
  );
}

/**
 * Tells whether a value is the kit's Antigravity hook group: events whose every handler runs
 * `node .atelier/guard.mjs --host antigravity`, directly or under a matcher.
 * @param value A parsed value.
 * @returns True for the kit's group.
 */
export function isGuardAntigravityGroup(value: unknown): boolean {
  if (!isObject(value)) return false;
  const handlers: unknown[] = [];
  for (const list of Object.values(value)) {
    for (const item of listOf(list)) {
      if (isObject(item) && Array.isArray(item['hooks'])) handlers.push(...listOf(item['hooks']));
      else handlers.push(item);
    }
  }
  return (
    handlers.length > 0 &&
    handlers.every(
      (handler) =>
        isObject(handler) &&
        handler['type'] === 'command' &&
        handler['command'] === ANTIGRAVITY_GUARD_COMMAND,
    )
  );
}

/**
 * Tells whether a value is a hook group the kit writes in a given settings file.
 * @param file The settings file, relative to the root.
 * @param value A parsed value.
 * @returns True for the kit's group in that file's format.
 */
export function isKitHookGroup(file: string, value: unknown): boolean {
  if (file === SHARED_FILES.codexHooks) return isCodexGuardGroup(value);
  return file.endsWith(SHARED_FILES.claudeSettings) && isGuardHookGroup(value);
}

/**
 * Reads a parsed value as a list.
 * @param value A parsed value.
 * @returns Its items, or the value alone when it is not an array.
 */
function listOf(value: unknown): unknown[] {
  return isList(value) ? [...value] : [value];
}

/**
 * Tells whether a parsed value is an array.
 * @param value A parsed value.
 * @returns True for an array.
 */
function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

/** The settings file of each workspace package, below the package folder. */
const PACKAGE_SETTINGS = '/.claude/settings.json';

/**
 * Tells whether a path from a lock names a shared file the kit merges into: one of the root files,
 * or a workspace package's `.claude/settings.json` below folders that are not hidden.
 * @param path A path from the lock.
 * @returns True for such a file.
 */
export function isSharedPath(path: string): boolean {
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
  /** The selected providers, each with its own skills. */
  readonly providers: Readonly<Partial<Record<Provider, ProviderSelection>>>;
  /** Hash of every file the kit owns, by path relative to the root. */
  readonly files: Readonly<Record<string, string>>;
  /** Every entry merged into a shared file. */
  readonly entries: readonly LockedEntry[];
  /** Shared files the kit created, removed again once they are empty. */
  readonly created: readonly string[];
}

/** One provider's skills. */
export interface ProviderSelection {
  /** Skills added beyond the profile. */
  readonly added: readonly string[];
  /** Profile skills left out. */
  readonly removed: readonly string[];
  /** Every skill installed for the provider. */
  readonly skills: readonly string[];
}

/**
 * Lists the folders that hold the kit's files for a set of providers: the guard, and each
 * provider's copy of the kit.
 * @param providers The selected providers.
 * @returns Folders relative to the root, each ending in `/`.
 */
function kitFolders(providers: readonly Provider[]): string[] {
  return ['.atelier/', ...providers.map((provider) => `${PROVIDER_TREES[provider]}/`)];
}

/**
 * Tells whether a path from a lock is a relative path below the kit's folders for the selected
 * providers. A committed lock is untrusted input: a path such as `../x` or `.git/HEAD` must never
 * reach a write or removal.
 * @param path A path from the lock.
 * @param providers The providers the lock selects.
 * @returns True for a plain relative path inside a kit folder.
 */
function isKitPath(path: string, providers: readonly Provider[]): boolean {
  return isPlainPath(path) && kitFolders(providers).some((folder) => path.startsWith(folder));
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
 * Tells whether a lock entry has a shape only the kit writes, for a provider the lock selects. A
 * committed lock is untrusted: an entry that names a user's line, key or hook group would make
 * install and uninstall delete it.
 * - a line: the ignore line of a selected provider, by hash;
 * - a key: the kit's group in `.agents/hooks.json`, when Antigravity is selected;
 * - an array item: a hook group under `hooks.<event>` in a Claude Code settings file (Claude Code
 *   selected) or `.codex/hooks.json` (Codex selected). Its hash cannot show what it runs, so
 *   install and uninstall also check the item's shape before they touch it.
 * @param entry The entry.
 * @param providers The providers the lock selects.
 * @returns True for a kit shape.
 */
function isKitShape(entry: LockedEntry, providers: readonly Provider[]): boolean {
  const at = entry.at.join('.');
  if (entry.kind === 'line') {
    return at === '' && providers.some((p) => sha256(ignoreLine(p)) === entry.hash);
  }
  if (entry.kind === 'json-key') {
    return (
      providers.includes('antigravity') &&
      entry.file === SHARED_FILES.antigravityHooks &&
      at === '' &&
      entry.key === ANTIGRAVITY_GROUP
    );
  }
  const events: readonly string[] = Object.keys(TIMEOUTS);
  const hooksAt =
    entry.at.length === 2 && entry.at[0] === 'hooks' && events.includes(entry.at[1] ?? '');
  const claude = providers.includes('claude') && entry.file.endsWith(SHARED_FILES.claudeSettings);
  const codex = providers.includes('codex') && entry.file === SHARED_FILES.codexHooks;
  return hooksAt && (claude || codex);
}

/**
 * Reads one locked entry.
 * @param value Any value.
 * @param providers The providers the lock selects.
 * @returns The entry, or undefined when its shape is wrong.
 */
function readEntry(value: unknown, providers: readonly Provider[]): LockedEntry | undefined {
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
  return isKitShape(entry, providers) ? entry : undefined;
}

/**
 * Reads the providers map: at least one provider, each with lists of skill names.
 * @param value The `providers` field.
 * @returns The selections, or a message saying what is wrong.
 */
function readProviders(value: unknown): Partial<Record<Provider, ProviderSelection>> | string {
  if (!isObject(value)) return 'providers must map providers to their skills';
  const out: Partial<Record<Provider, ProviderSelection>> = {};
  for (const [name, selection] of Object.entries(value)) {
    if (!isProvider(name))
      return `providers names ${JSON.stringify(name)}, which is not a provider`;
    if (!isObject(selection)) return `providers.${name} must list its skills`;
    const { added, removed, skills } = selection;
    if (!isStrings(added) || !isStrings(removed) || !isStrings(skills)) {
      return `providers.${name}: added, removed and skills must be lists of names`;
    }
    const badName = [...added, ...removed, ...skills].find((skill) => !SKILL_NAME.test(skill));
    if (badName !== undefined) return `${JSON.stringify(badName)} is not a skill name`;
    out[name] = { added, removed, skills };
  }
  if (Object.keys(out).length === 0) return 'providers names no provider';
  return out;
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
  const { lockfileVersion, version, profile, providers, files, entries, created } = value;
  if (lockfileVersion !== LOCKFILE_VERSION) {
    return `lockfileVersion is ${JSON.stringify(lockfileVersion)}, not ${String(LOCKFILE_VERSION)}`;
  }
  if (typeof version !== 'string' || !isVersion(version)) return 'version is not x.y.z';
  if (profile !== null && !isProfile(profile))
    return `profile ${JSON.stringify(profile)} is unknown`;
  const selections = readProviders(providers);
  if (typeof selections === 'string') return selections;
  const selected = PROVIDERS.filter((provider) => selections[provider] !== undefined);
  if (!isStrings(created)) return 'created must be a list of paths';
  if (!isObject(files) || !Object.values(files).every((hash) => typeof hash === 'string')) {
    return 'files must map paths to hashes';
  }
  const badPath = Object.keys(files).find((path) => !isKitPath(path, selected));
  if (badPath !== undefined) {
    return `files lists ${JSON.stringify(badPath)}, which is not inside ${kitFolders(selected).join(', ')}`;
  }
  const fileHashes = Object.fromEntries(
    Object.entries(files).flatMap(([path, hash]) =>
      typeof hash === 'string' ? [[path, hash]] : [],
    ),
  );
  if (!Array.isArray(entries)) return 'entries must be a list';
  const read = entries.map((entry) => readEntry(entry, selected));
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
    providers: selections,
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
