// `atelier uninstall`: removes the files and merged entries `atelier.lock.json` lists, then the
// lock. Everything else in the repository, the user's own settings included, stays as it was.

import { join } from 'node:path';
import type { Command, Context, Outcome } from '../cli/command.ts';
import type { Notice } from '../cli/notice.ts';
import { LOCK_PATH, sha256, type LockedEntry } from '../lock.ts';
import { mergeFile } from '../install/merge.ts';
import { readLock } from '../install/plan.ts';

/** What `uninstall` reports. */
interface UninstallData {
  /** True when nothing was changed. */
  readonly dryRun: boolean;
  /** Files removed, or that would be. */
  readonly removed: readonly string[];
  /** Shared files whose kit entries were taken out, or would be. */
  readonly cleaned: readonly string[];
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
 * Plans the removal.
 * @param ctx What the command can reach.
 * @returns The changes in order, ending with the lock, and every refusal.
 */
function plan(ctx: Context): { changes: Change[]; refusals: Notice[] } {
  if (!ctx.ports.files.exists(join(ctx.cwd, '.git'))) {
    return {
      changes: [],
      refusals: [
        { code: 'not-repo-root', message: 'run uninstall at the root of a git repository' },
      ],
    };
  }
  const lock = readLock(ctx);
  if (lock === undefined) {
    return {
      changes: [],
      refusals: [{ code: 'no-lock', message: `no ${LOCK_PATH}; nothing to remove` }],
    };
  }
  if ('code' in lock) return { changes: [], refusals: [lock] };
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
  for (const entry of lock.entries)
    byFile.set(entry.file, [...(byFile.get(entry.file) ?? []), entry]);
  for (const [file, entries] of byFile) {
    const data = ctx.ports.files.read(join(ctx.cwd, file));
    if (data === undefined) continue;
    const text = new TextDecoder().decode(data);
    const merged = mergeFile(file, text, entries, [], lock.created.includes(file));
    if (typeof merged === 'string') {
      refusals.push({
        code: 'shared-file-unreadable',
        message: `${file}: ${merged}; fix it by hand, then run uninstall again`,
      });
    } else if (merged.changed) changes.push({ path: file, text: merged.text });
  }
  changes.push({ path: LOCK_PATH, text: undefined });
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
    if (!dryRun) {
      for (const change of changes) {
        const path = join(ctx.cwd, change.path);
        if (change.text === undefined) ctx.ports.files.remove(path, ctx.cwd);
        else ctx.ports.files.write(path, change.text);
      }
    }
    return Promise.resolve({
      ok: true,
      data: {
        dryRun,
        removed: changes.filter((c) => c.text === undefined).map((c) => c.path),
        cleaned: changes.filter((c) => c.text !== undefined).map((c) => c.path),
      },
      refusals: [],
      warnings: [],
    });
  },
  print({ data }) {
    const verb = data.dryRun ? 'would remove' : 'removed';
    const lines = [
      `${verb} ${String(data.removed.length)} files; kit entries taken out of ${data.cleaned.join(', ') || 'no shared file'}`,
    ];
    if (data.dryRun) lines.push('Dry run: nothing was changed.');
    return `${lines.join('\n')}\n`;
  },
};
