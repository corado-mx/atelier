// Plans an install without writing anything: which kit files change, which shared files get
// which entries, and the new lock. Preflight turns the plan's problems into refusals; run applies
// the same plan.

import { join } from 'node:path';
import type { Context } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import { readCatalog } from '../kit/catalog.ts';
import { resolveSelection, type Profile } from '../kit/profiles.ts';
import { PROVIDER_NAMES, PROVIDERS, type Provider } from '../kit/providers.ts';
import { detectRepoType } from '../kit/repo-type.ts';
import {
  compareVersions,
  LOCK_PATH,
  makeLock,
  parseLock,
  renderLock,
  sha256,
  type Lock,
  type LockedEntry,
  type ProviderSelection,
} from '../lock.ts';
import { plannedEntries } from './entries.ts';
import { foreignClaims, mergeFile, type Entry } from './merge.ts';
import { ownedFiles } from './trees.ts';
import { workspacePackages } from './workspace.ts';

/** A skill named in `--add` or `--remove`, for every selected provider or one of them. */
export interface SkillChoice {
  /** The provider from `provider:skill`, or undefined for every selected provider. */
  readonly provider: Provider | undefined;
  /** The skill. */
  readonly skill: string;
}

/** What the user asked for. */
export interface InstallRequest {
  /** Providers from `--claude`, `--antigravity` and `--codex`; empty to keep the lock's. */
  readonly providers: readonly Provider[];
  /** The profile from `--profile`, or undefined to keep the lock's or detect one. */
  readonly profile: Profile | undefined;
  /** Skills from `--add`. */
  readonly add: readonly SkillChoice[];
  /** Skills from `--remove`. */
  readonly remove: readonly SkillChoice[];
}

/** The provider flags, for messages. */
export const PROVIDER_FLAGS = PROVIDERS.map((provider) => `--${provider}`).join(', ');

/** One change to a file. */
interface FileChange {
  /** Path relative to the repository root. */
  readonly path: string;
  /** The new content, or undefined to remove the file. */
  readonly data: Uint8Array | string | undefined;
}

/** A planned install. */
export interface InstallPlan {
  /** The new lock. */
  readonly lock: Lock;
  /** Kit files to write or remove, then shared files, then the lock. */
  readonly changes: readonly FileChange[];
  /** Files already as planned. */
  readonly unchanged: number;
  /** Shared files that get entries. */
  readonly merged: readonly string[];
  /** Why the install cannot go on. */
  readonly refusals: readonly Notice[];
  /** Things worth knowing. */
  readonly warnings: readonly Notice[];
}

/**
 * Reads the lock, when there is one.
 * @param ctx What the command can reach.
 * @returns The lock, undefined when there is none, or a refusal.
 */
export function readLock(ctx: Context): Lock | undefined | Notice {
  const data = ctx.ports.files.read(join(ctx.cwd, LOCK_PATH));
  if (data === undefined) return undefined;
  const lock = parseLock(new TextDecoder().decode(data));
  if (typeof lock === 'string') {
    return { code: 'lock-invalid', message: `${LOCK_PATH} cannot be read: ${lock}` };
  }
  return lock;
}

/**
 * Adds names to a list and takes others out.
 * @param base The list.
 * @param plus Names to add.
 * @param minus Names to take out.
 * @returns The sorted list without repeats.
 */
function adjust(
  base: readonly string[],
  plus: readonly string[],
  minus: readonly string[],
): string[] {
  return [...new Set([...base, ...plus])].filter((name) => !minus.includes(name)).sort();
}

/** The selection for every provider, and what the run should say about it. */
interface Choices {
  /** The profile, or null for the core only. */
  readonly profile: Profile | null;
  /** Each selected provider's added and removed skills. */
  readonly providers: ReadonlyMap<Provider, { added: string[]; removed: string[] }>;
  /** Things worth knowing. */
  readonly warnings: Notice[];
  /** Why the install cannot go on. */
  readonly refusals: Notice[];
}

/**
 * Decides the providers, the profile and each provider's skills from the request, the old lock
 * and the repository type.
 * @param ctx What the command can reach.
 * @param request What the user asked for.
 * @param old The old lock.
 * @param known Skill names the kit has. Lock names it no longer has are dropped with a warning,
 *   so an upgrade that renames a skill does not get stuck; names from the flags stay and refuse.
 * @returns The choices.
 */
function choose(
  ctx: Context,
  request: InstallRequest,
  old: Lock | undefined,
  known: ReadonlySet<string>,
): Choices {
  const warnings: Notice[] = [];
  const refusals: Notice[] = [];
  /** Keeps the lock's names the kit still has. */
  const prune = (names: readonly string[]): string[] => {
    for (const name of names.filter((n) => !known.has(n))) {
      warnings.push({
        code: 'skill-gone',
        message: `${LOCK_PATH} names "${name}", which this kit no longer has; it was dropped from the selection`,
      });
    }
    return names.filter((name) => known.has(name));
  };
  const fromLock = PROVIDERS.filter((p) => old?.providers[p] !== undefined);
  const providers = request.providers.length > 0 ? request.providers : fromLock;
  if (providers.length === 0) {
    refusals.push({ code: 'usage', message: `name at least one provider: ${PROVIDER_FLAGS}` });
  }
  for (const choice of [...request.add, ...request.remove]) {
    if (choice.provider !== undefined && !providers.includes(choice.provider)) {
      refusals.push({
        code: 'usage',
        message: `"${choice.provider}:${choice.skill}" names ${PROVIDER_NAMES[choice.provider]}, which this install does not select`,
      });
    }
  }
  let profile: Profile | null;
  if (request.profile !== undefined) profile = request.profile;
  else if (old !== undefined) profile = old.profile;
  else {
    profile = detectRepoType(ctx.ports.files, ctx.cwd);
    if (profile === null) {
      warnings.push({
        code: 'no-repo-type',
        message:
          'no repository type detected, so only the core is offered; pick one with --profile',
      });
    }
  }
  /**
   * Lists the skills of some choices that apply to a provider. A choice scoped to the provider
   * wins over a global one for the same skill, whichever comes first.
   */
  const named = (choices: readonly SkillChoice[], provider: Provider): string[] => {
    const scoped = new Set(
      [...request.add, ...request.remove]
        .filter((c) => c.provider === provider)
        .map((c) => c.skill),
    );
    return choices
      .filter((c) => c.provider === provider || (c.provider === undefined && !scoped.has(c.skill)))
      .map((c) => c.skill);
  };
  const selections = new Map<Provider, { added: string[]; removed: string[] }>();
  for (const provider of providers) {
    const before = old?.providers[provider];
    const plus = named(request.add, provider);
    const minus = named(request.remove, provider);
    selections.set(provider, {
      added: adjust(prune(before?.added ?? []), plus, minus),
      removed: adjust(prune(before?.removed ?? []), minus, plus),
    });
  }
  return { profile, providers: selections, warnings, refusals };
}

/**
 * Plans an install.
 * @param ctx What the command can reach.
 * @param request What the user asked for.
 * @returns The plan; nothing is written.
 */
export function planInstall(ctx: Context, request: InstallRequest): InstallPlan {
  const files = ctx.ports.files;
  const root = ctx.cwd;
  const refusals: Notice[] = [];
  /** Builds a plan that only refuses. */
  const empty = (problems: Notice[]): InstallPlan => ({
    lock: makeLock({
      version: ctx.kit.version,
      profile: null,
      providers: {},
      files: {},
      entries: [],
      created: [],
    }),
    changes: [],
    unchanged: 0,
    merged: [],
    refusals: problems,
    warnings: [],
  });
  if (!files.exists(join(root, '.git'))) {
    return empty([
      { code: 'not-repo-root', message: 'run install at the root of a git repository' },
    ]);
  }
  const old = readLock(ctx);
  if (old !== undefined && 'code' in old) return empty([old]);
  if (old !== undefined && compareVersions(old.version, ctx.kit.version) > 0) {
    return empty([
      {
        code: 'lock-newer',
        message: `${LOCK_PATH} was written by atelier ${old.version}; run npx @corado-mx/atelier@${old.version} install`,
      },
    ]);
  }
  const catalog = readCatalog(files, ctx.kit);
  const known = new Set(catalog.skills.map((skill) => skill.name));
  const choices = choose(ctx, request, old, known);
  const warnings = choices.warnings;
  if (choices.refusals.length > 0) return empty(choices.refusals);
  const selected: Partial<Record<Provider, ProviderSelection>> = {};
  const problems = new Map<string, Notice>();
  for (const [provider, choice] of choices.providers) {
    const resolved = resolveSelection(catalog.skills, { profile: choices.profile, ...choice });
    for (const refusal of resolved.refusals) problems.set(refusal.message, refusal);
    selected[provider] = { ...choice, skills: resolved.skills };
  }
  if (problems.size > 0) return empty([...problems.values()]);
  const providers = PROVIDERS.filter((p) => selected[p] !== undefined);

  const changes: FileChange[] = [];
  let unchanged = 0;
  const hashes: Record<string, string> = {};
  const skillsBy = Object.fromEntries(providers.map((p) => [p, selected[p]?.skills ?? []]));
  for (const file of ownedFiles(files, catalog, skillsBy)) {
    const hash = sha256(file.data);
    hashes[file.path] = hash;
    const current = files.read(join(root, file.path));
    if (current === undefined) changes.push({ path: file.path, data: file.data });
    else if (sha256(current) === hash) unchanged += 1;
    else if (old?.files[file.path] === sha256(current))
      changes.push({ path: file.path, data: file.data });
    else refusals.push(edited(file.path));
  }
  for (const [path, hash] of Object.entries(old?.files ?? {})) {
    if (path in hashes) continue;
    const current = files.read(join(root, path));
    if (current === undefined) continue;
    if (sha256(current) === hash) changes.push({ path, data: undefined });
    else refusals.push(edited(path));
  }

  const add = plannedEntries(choices.profile, workspacePackages(files, root), providers);
  const byFile = new Map<string, { add: Entry[]; old: LockedEntry[] }>();
  for (const entry of add) {
    byFile.set(entry.file, { add: [...(byFile.get(entry.file)?.add ?? []), entry], old: [] });
  }
  for (const entry of old?.entries ?? []) {
    const slot = byFile.get(entry.file) ?? { add: [], old: [] };
    byFile.set(entry.file, { add: slot.add, old: [...slot.old, entry] });
  }
  const entries: LockedEntry[] = [];
  const created: string[] = [];
  const merged: string[] = [];
  for (const [file, slot] of byFile) {
    const data = files.read(join(root, file));
    const text = data === undefined ? undefined : new TextDecoder().decode(data);
    const wasCreated = text === undefined || (old?.created.includes(file) ?? false);
    const claims = foreignClaims(text, slot.old);
    if (claims.length > 0) {
      refusals.push(...claims.map((message) => ({ code: 'lock-invalid', message })));
      continue;
    }
    const result = mergeFile(file, text, slot.old, slot.add, wasCreated);
    if (typeof result === 'string') {
      refusals.push({
        code: 'shared-file-unreadable',
        message: `${file}: ${result}; fix it by hand, then run install again`,
      });
      continue;
    }
    warnings.push(...result.restored);
    entries.push(...result.recorded);
    if (result.recorded.length > 0) merged.push(file);
    if (wasCreated && result.text !== undefined) created.push(file);
    if (result.changed) changes.push({ path: file, data: result.text });
    else unchanged += 1;
  }

  const lock = makeLock({
    version: ctx.kit.version,
    profile: choices.profile,
    providers: selected,
    files: hashes,
    entries,
    created: created.sort(),
  });
  const lockText = renderLock(lock);
  const currentLock = files.read(join(root, LOCK_PATH));
  if (currentLock === undefined || new TextDecoder().decode(currentLock) !== lockText) {
    changes.push({ path: LOCK_PATH, data: lockText });
  } else unchanged += 1;
  // Every path the kit owns or merges into, written or not: a kit file that is a symbolic link to
  // an identical file outside would otherwise pass as unchanged.
  const paths = new Set([...changes.map((c) => c.path), ...Object.keys(hashes), ...byFile.keys()]);
  for (const path of paths) {
    const reason = files.unsafe(join(root, path), root);
    if (reason !== undefined) {
      refusals.push({ code: 'unsafe-path', message: `will not write ${path}: ${reason}` });
    }
  }
  return { lock, changes, unchanged, merged, refusals, warnings };
}

/**
 * Builds the refusal for a kit file someone edited.
 * @param path The file.
 * @returns The refusal.
 */
function edited(path: string): Notice {
  return {
    code: 'kit-file-edited',
    message: `${path} differs from the kit and from ${LOCK_PATH}; move your change out of it, or delete the file, then run install again`,
  };
}
