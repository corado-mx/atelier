// `atelier uninstall`: removes the files and merged entries `atelier.lock.json` lists, then the
// lock. Everything else in the repository, the user's own settings included, stays as it was.

import { join } from 'node:path';
import type { Command, Context, Outcome } from '../cli/command.ts';
import { printable, type Notice } from '../cli/notice.ts';
import { isObject } from '../json.ts';
import {
  compareVersions,
  GUARD_FILE,
  LOCK_PATH,
  sha256,
  SHARED_FILES,
  type LockedEntry,
} from '../lock.ts';
import { findEntry, foreignClaims, mergeFile, sweepGuards } from '../install/merge.ts';
import { workspacePackages } from '../install/workspace.ts';
import { readLock } from '../install/plan.ts';

/** What `uninstall` reports. */
interface UninstallData {
  /** True when nothing was changed. */
  readonly dryRun: boolean;
  /** Kit files removed, or that would be; the lock is not counted. */
  readonly removed: readonly string[];
  /** Shared files whose kit entries were taken out, or would be. */
  readonly cleaned: readonly string[];
  /** True when the lock was removed, or would be. */
  readonly lockRemoved: boolean;
}

/** One change to a file: new text, or undefined to remove it. */
interface Change {
  /** Path relative to the repository root. */
  readonly path: string;
  /** The new text, or undefined to remove the file. */
  readonly text: string | undefined;
}

/** Uninstall takes no input beyond the common flags. */
type NoInput = Readonly<Record<string, never>>;

/**
 * Tells whether a kit entry the lock owns was changed by hand. Removing the rest would leave a
 * changed hook that runs a guard file no longer there, so uninstall refuses instead.
 * @param text The shared file's text.
 * @param entry The entry.
 * @returns True when the entry is there with another value.
 */
function editedEntry(text: string, entry: LockedEntry): boolean {
  const found = findEntry(text, entry);
  if (found !== 'missing') return found === 'other';
  if (entry.kind !== 'json-item') return false;
  let here: unknown;
  try {
    here = JSON.parse(text);
  } catch {
    return false;
  }
  for (const key of entry.at) here = isObject(here) ? here[key] : undefined;
  return Array.isArray(here) && here.some((item) => JSON.stringify(item).includes(GUARD_FILE));
}

/**
 * Plans the removal.
 * @param ctx What the command can reach.
 * @returns The changes in order, ending with the lock, and every refusal.
 */
function plan(ctx: Context): { changes: Change[]; refusals: Notice[] } {
  /** Builds a plan that only refuses. */
  const refuse = (code: string, message: string) => ({
    changes: [],
    refusals: [{ code, message }],
  });
  if (!ctx.ports.files.exists(join(ctx.cwd, '.git'))) {
    return refuse('not-repo-root', 'run uninstall at the root of a git repository');
  }
  const lock = readLock(ctx);
  if (lock === undefined) return refuse('no-lock', `no ${LOCK_PATH}; nothing to remove`);
  if ('code' in lock) return { changes: [], refusals: [lock] };
  if (compareVersions(lock.version, ctx.kit.version) > 0) {
    return refuse(
      'lock-newer',
      `${LOCK_PATH} was written by atelier ${lock.version}; run npx @corado-mx/atelier@${lock.version} uninstall`,
    );
  }
  const changes: Change[] = [];
  const refusals: Notice[] = [];
  for (const [path, hash] of Object.entries(lock.files)) {
    const current = ctx.ports.files.read(join(ctx.cwd, path));
    if (current === undefined) continue;
    if (sha256(current) === hash) changes.push({ path, text: undefined });
    else {
      refusals.push({
        code: 'kit-file-edited',
        message: `${path} differs from ${LOCK_PATH}; move your change out of it, or delete the file, then run uninstall again`,
      });
    }
  }
  const byFile = new Map<string, LockedEntry[]>();
  for (const entry of lock.entries) {
    byFile.set(entry.file, [...(byFile.get(entry.file) ?? []), entry]);
  }
  // Hook files are swept for the kit's exact registrations even when the lock lists none.
  const packages = workspacePackages(ctx.ports.files, ctx.cwd);
  for (const file of [
    SHARED_FILES.claudeSettings,
    SHARED_FILES.antigravityHooks,
    SHARED_FILES.codexHooks,
    ...packages.map((dir) => `${dir}/${SHARED_FILES.claudeSettings}`),
  ]) {
    if (!byFile.has(file)) byFile.set(file, []);
  }
  for (const [file, entries] of byFile) {
    const data = ctx.ports.files.read(join(ctx.cwd, file));
    if (data === undefined) continue;
    const text = new TextDecoder().decode(data);
    const claims = foreignClaims(text, entries);
    if (claims.length > 0) {
      refusals.push(...claims.map((message) => ({ code: 'lock-invalid', message })));
      continue;
    }
    const merged = mergeFile(file, text, entries, [], lock.created.includes(file));
    if (typeof merged === 'string') {
      refusals.push({
        code: 'shared-file-unreadable',
        message: `${file}: ${merged}; fix it by hand, then run uninstall again`,
      });
      continue;
    }
    const edited = entries.filter((e) => e.preexisting !== true && editedEntry(text, e));
    if (edited.length > 0) {
      refusals.push({
        code: 'kit-entry-edited',
        message: `${file}: a kit entry was changed by hand; run install to put it back, or remove it yourself, then run uninstall again`,
      });
      continue;
    }
    const swept = sweepGuards(file, merged.text, lock.created.includes(file));
    if (merged.changed || swept.changed) changes.push({ path: file, text: swept.text });
  }
  changes.push({ path: LOCK_PATH, text: undefined });
  for (const change of changes) {
    const reason = ctx.ports.files.unsafe(join(ctx.cwd, change.path), ctx.cwd);
    if (reason !== undefined) {
      refusals.push({ code: 'unsafe-path', message: `will not change ${change.path}: ${reason}` });
    }
  }
  return { changes, refusals };
}

/** The uninstall command. */
export const uninstall: Command<NoInput, UninstallData> = {
  name: 'uninstall',
  summary: 'remove what atelier.lock.json lists, and keep everything else',
  flags: [],
  parse() {
    return { input: {}, refusals: [] };
  },
  preflight(_input, ctx) {
    return Promise.resolve(plan(ctx).refusals);
  },
  run(_input, ctx, dryRun): Promise<Outcome<UninstallData>> {
    const { changes } = plan(ctx);
    const done: string[] = [];
    let failure: Notice | undefined;
    if (!dryRun) {
      for (const change of changes) {
        const path = join(ctx.cwd, change.path);
        try {
          if (change.text === undefined) ctx.ports.files.remove(path, ctx.cwd);
          else ctx.ports.files.write(path, change.text, ctx.cwd);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          failure = {
            code: 'partial',
            message: `stopped at ${change.path} (${message}); changed so far: ${done.join(', ') || 'nothing'}. ${LOCK_PATH} is kept, so uninstall can run again`,
          };
          break;
        }
        done.push(change.path);
      }
    }
    const applied = dryRun ? changes : changes.filter((c) => done.includes(c.path));
    return Promise.resolve({
      ok: failure === undefined,
      data: {
        dryRun,
        removed: applied
          .filter((c) => c.text === undefined && c.path !== LOCK_PATH)
          .map((c) => c.path),
        cleaned: applied.filter((c) => c.text !== undefined).map((c) => c.path),
        lockRemoved: applied.some((c) => c.path === LOCK_PATH),
      },
      refusals: failure === undefined ? [] : [failure],
      warnings: [],
    });
  },
  print({ data }) {
    const verb = data.dryRun ? 'would remove' : 'removed';
    const lines = [
      `${verb} ${String(data.removed.length)} kit files${data.lockRemoved ? ` and ${LOCK_PATH}` : ''}; kit entries taken out of ${data.cleaned.join(', ') || 'no shared file'}`,
    ];
    if (data.dryRun) lines.push('Dry run: nothing was changed.');
    return `${lines.map(printable).join('\n')}\n`;
  },
};
