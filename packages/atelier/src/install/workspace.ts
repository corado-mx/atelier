// Finds the packages of a monorepo. Claude Code reads `.claude/settings.json` only in the folder a
// session starts in, so each package gets its own settings that register the root guard.

import { join } from 'node:path';
import type { Files } from '../ports.ts';

/** How deep the search below the root goes. */
const MAX_DEPTH = 4;

/** Folders never searched. */
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor']);

/**
 * Lists the folders below a folder, skipping hidden and build folders.
 * @param files The file system.
 * @param root The repository root.
 * @param dir A folder relative to the root, or `''` for the root.
 * @returns Child folders relative to the root.
 */
function children(files: Files, root: string, dir: string): string[] {
  return files
    .list(join(root, dir))
    .filter((entry) => entry.isDir && !entry.name.startsWith('.') && !SKIPPED.has(entry.name))
    .map((entry) => (dir === '' ? entry.name : `${dir}/${entry.name}`));
}

/**
 * Expands one workspace glob, where `*` matches one folder name and `**` any depth.
 * @param files The file system.
 * @param root The repository root.
 * @param pattern The glob, such as `packages/*`.
 * @returns Matching folders relative to the root.
 */
function expand(files: Files, root: string, pattern: string): string[] {
  let found = [''];
  for (const part of pattern.replace(/^\.\//, '').replace(/\/$/, '').split('/')) {
    if (part === '**') {
      const all = new Set(found);
      let level = found;
      for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
        level = level.flatMap((dir) => children(files, root, dir));
        level.forEach((dir) => all.add(dir));
      }
      found = [...all];
      continue;
    }
    const re = new RegExp(
      `^${part
        .split('*')
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*')}$`,
    );
    found = found.flatMap((dir) =>
      children(files, root, dir).filter((child) => re.test(child.split('/').at(-1) ?? '')),
    );
  }
  return found.filter((dir) => dir !== '');
}

/**
 * Reads the `packages:` list of `pnpm-workspace.yaml`.
 * @param text The file.
 * @returns The globs, `!` exclusions included.
 */
function pnpmGlobs(text: string): string[] {
  const globs: string[] = [];
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^packages\s*:/.test(line)) {
      inside = true;
      continue;
    }
    if (!inside) continue;
    const item = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (item !== null) globs.push((item[1] ?? '').replace(/^['"]|['"]$/g, ''));
    else if (/^\S/.test(line)) break;
  }
  return globs;
}

/**
 * Finds the workspace packages of a repository: from `pnpm-workspace.yaml` when it exists, else
 * every folder below the root with a `package.json` or `pyproject.toml`.
 * @param files The file system.
 * @param root The repository root.
 * @returns Package folders relative to the root, sorted, without the root itself.
 */
export function workspacePackages(files: Files, root: string): string[] {
  /** Tells whether a folder holds a package manifest. */
  const manifest = (dir: string): boolean =>
    files.exists(join(root, dir, 'package.json')) ||
    files.exists(join(root, dir, 'pyproject.toml'));
  const pnpm = files.read(join(root, 'pnpm-workspace.yaml'));
  let found: string[];
  if (pnpm === undefined) {
    found = expand(files, root, '**');
  } else {
    const globs = pnpmGlobs(new TextDecoder().decode(pnpm));
    const excluded = new Set(
      globs.filter((g) => g.startsWith('!')).flatMap((g) => expand(files, root, g.slice(1))),
    );
    found = globs.filter((g) => !g.startsWith('!')).flatMap((g) => expand(files, root, g));
    found = found.filter((dir) => !excluded.has(dir));
  }
  return [...new Set(found)].filter(manifest).sort();
}
