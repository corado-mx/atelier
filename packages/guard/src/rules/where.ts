// Where each program in a command line runs: `cd` and `pushd` move the folder for the programs
// after them, and `git -C <dir>` moves git's folder. A folder written with a variable is unknown.

import { resolvePath } from '../paths.ts';
import type { Invocation } from '../shell/unwrap.ts';

/**
 * Lists the folder each program runs in, following `cd` and `pushd` in reading order. Subshells
 * are not scoped, so a `cd` inside `( )` also moves later programs; this errs toward checking more.
 * @param programs The programs of one command line.
 * @param cwd The session folder.
 * @param home The home folder, for `~`.
 * @returns One folder per program, or undefined where a variable decides it.
 */
export function programFolders(
  programs: readonly Invocation[],
  cwd: string,
  home: string | undefined,
): (string | undefined)[] {
  let here: string | undefined = cwd;
  // The folder `cd -` returns to: unknown until a `cd` in this line sets it.
  let previous: string | undefined;
  return programs.map((inv) => {
    const at = here;
    if (inv.name === 'cd' || inv.name === 'pushd') {
      const target = inv.args.find((arg) => arg.value === '-' || !arg.value.startsWith('-'));
      if (target?.value === '-') here = previous;
      else if (target === undefined) here = home;
      else if (target.dynamic || here === undefined) here = undefined;
      else here = resolvePath(target.value, here, home);
      previous = at;
    }
    return at;
  });
}

/**
 * Reads the folder a git command acts on: its own folder moved by each `-C <dir>`.
 * @param inv A git program.
 * @param folder The folder it runs in, or undefined when unknown.
 * @param home The home folder, for `~`.
 * @returns The folder, or undefined when a variable decides it.
 */
export function gitFolder(
  inv: Invocation,
  folder: string | undefined,
  home: string | undefined,
): string | undefined {
  let here = folder;
  for (let i = 0; i < inv.args.length; i += 1) {
    const text = inv.args[i]?.value ?? '';
    if (!text.startsWith('-')) break;
    if (text === '-C') {
      const dir = inv.args[i + 1];
      if (dir === undefined || dir.dynamic || here === undefined) return undefined;
      here = resolvePath(dir.value, here, home);
      i += 1;
    } else if (
      text === '-c' ||
      ['--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source'].includes(text)
    ) {
      if (text === '--git-dir' || text === '--work-tree') return undefined;
      i += 1;
    } else if (text.startsWith('--git-dir=') || text.startsWith('--work-tree=')) {
      return undefined;
    }
  }
  return here;
}
