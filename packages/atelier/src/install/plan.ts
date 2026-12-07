// Plans an install without writing anything: which kit files change, which shared files get
// which entries, and the new lock. Preflight turns the plan's problems into refusals; run applies
// the same plan.

import { join } from 'node:path';
import type { Context } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import { readCatalog } from '../kit/catalog.ts';
import { resolveSelection, type Profile, type Selection } from '../kit/profiles.ts';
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
} from '../lock.ts';
import { plannedEntries } from './entries.ts';
import { foreignClaims, mergeFile, type Entry } from './merge.ts';
import { ownedFiles } from './trees.ts';
import { workspacePackages } from './workspace.ts';

/** What the user asked for. */
export interface InstallRequest {
  /** The profile from `--profile`, or undefined to keep the lock's or detect one. */
  readonly profile: Profile | undefined;
  /** Skills from `--add`. */
  readonly add: readonly string[];
  /** Skills from `--remove`. */
  readonly remove: readonly string[];
}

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
function readLock(ctx: Context): Lock | undefined | Notice {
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

/**
 * Decides the selection from the request, the old lock and the repository type.
 * @param ctx What the command can reach.
 * @param request What the user asked for.
 * @param old The old lock.
 * @param known Skill names the kit has. Lock names it no longer has are dropped with a warning,
 *   so an upgrade that renames a skill does not get stuck; names from the flags stay and refuse.
 * @returns The selection and any warning.
 */
function chooseSelection(
  ctx: Context,
  request: InstallRequest,
  old: Lock | undefined,
  known: ReadonlySet<string>,
): { selection: Selection; warnings: Notice[] } {
  const warnings: Notice[] = [];
  /** Keeps the lock's names the kit still has. */
  const prune = (names: readonly string[]): string[] => {
    const gone = names.filter((name) => !known.has(name));
    for (const name of gone) {
      warnings.push({
        code: 'skill-gone',
        message: `${LOCK_PATH} names "${name}", which this kit no longer has; it was dropped from the selection`,
      });
    }
    return names.filter((name) => known.has(name));
  };
  let profile: Profile | null;
  if (request.profile !== undefined) profile = request.profile;
  else if (old !== undefined) profile = old.profile;
  else {
    profile = detectRepoType(ctx.ports.files, ctx.cwd);
    if (profile === null) {
      warnings.push({
        code: 'no-repo-type',
        message:
          'no repository type detected, so only the core is installed; pick one with --profile',
      });
    }
  }
  const selection: Selection = {
    profile,
    added: adjust(prune(old?.added ?? []), request.add, request.remove),
    removed: adjust(prune(old?.removed ?? []), request.remove, request.add),
  };
  return { selection, warnings };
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
      added: [],
      removed: [],
      skills: [],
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
  const { selection, warnings } = chooseSelection(ctx, request, old, known);
  const resolved = resolveSelection(catalog.skills, selection);
  if (resolved.refusals.length > 0) return empty(resolved.refusals);

  const changes: FileChange[] = [];
  let unchanged = 0;
  const hashes: Record<string, string> = {};
  for (const file of ownedFiles(files, catalog, resolved.skills)) {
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

  const add = plannedEntries(selection.profile, workspacePackages(files, root));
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
    profile: selection.profile,
    added: selection.added,
    removed: selection.removed,
    skills: resolved.skills,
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
