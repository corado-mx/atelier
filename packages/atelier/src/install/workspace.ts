// Finds the packages of a monorepo. Claude Code reads `.claude/settings.json` only in the folder a
// session starts in, so each package gets its own settings that register the root guard.

import { join } from 'node:path';
import { isObject } from '../json.ts';
import { isSharedPath, SHARED_FILES } from '../lock.ts';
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
 * Drops a YAML comment: a `#` at the start of the line or after a space, outside quotes.
 * @param line One line.
 * @returns The line without its comment.
 */
function stripComment(line: string): string {
  let quote: string | undefined;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote !== undefined) {
      if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1] ?? ''))) return line.slice(0, i);
  }
  return line;
}

/**
 * Reads the quoted strings of a list such as `['a/*', "b"]`.
 * @param text The list text.
 * @returns The strings.
 */
function quoted(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? '');
}

/**
 * Reads the `packages:` list of `pnpm-workspace.yaml`, in block or flow style.
 * @param text The file.
 * @returns The globs, `!` exclusions included.
 */
function pnpmGlobs(text: string): string[] {
  const globs: string[] = [];
  let inside = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = stripComment(raw).trimEnd();
    if (line.trim() === '') continue;
    const head = /^packages\s*:\s*(.*)$/.exec(line);
    if (head !== null) {
      const rest = head[1] ?? '';
      if (rest.startsWith('[')) {
        return rest
          .replace(/^\[|\].*$/g, '')
          .split(',')
          .map((item) => item.trim().replace(/^(['"])(.*)\1$/, '$2'))
          .filter((item) => item !== '');
      }
      inside = true;
      continue;
    }
    if (!inside) continue;
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (item !== null) globs.push((item[1] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2'));
    else if (/^[^\s-]/.test(line)) break;
  }
  return globs;
}

/**
 * Reads npm and yarn workspaces from `package.json`: a list, or `{ "packages": [...] }`.
 * @param text The manifest.
 * @returns The globs, or undefined when it names none.
 */
function npmGlobs(text: string): string[] | undefined {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(manifest)) return undefined;
  const field = manifest['workspaces'];
  const list = isObject(field) ? field['packages'] : field;
  if (!Array.isArray(list)) return undefined;
  return list.filter((item): item is string => typeof item === 'string');
}

/**
 * Reads uv workspace members from `pyproject.toml`: `members` and `exclude` under
 * `[tool.uv.workspace]`, each a list that may span lines.
 * @param text The file.
 * @returns The globs, exclusions as `!` globs, or undefined when there is no uv workspace.
 */
function uvGlobs(text: string): string[] | undefined {
  const section = /^\[tool\.uv\.workspace\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
  if (section === null) return undefined;
  const body = (section[1] ?? '').split(/\r?\n/).map(stripComment).join('\n');
  /** Reads one list of quoted strings from the section. */
  const list = (key: string): string[] =>
    quoted(new RegExp(`^${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm').exec(body)?.[1] ?? '');
  return [...list('members'), ...list('exclude').map((glob) => `!${glob}`)];
}

/**
 * Finds the workspace packages of a repository, from `pnpm-workspace.yaml`, the `workspaces` of
 * `package.json`, or the uv workspace in `pyproject.toml`. A repository with none of these has no
 * packages: folders such as test fixtures and examples never get settings.
 * @param files The file system.
 * @param root The repository root.
 * @returns Package folders relative to the root, sorted, without the root itself.
 */
export function workspacePackages(files: Files, root: string): string[] {
  /** Reads a root file as text. */
  const text = (name: string): string | undefined => {
    const data = files.read(join(root, name));
    return data === undefined ? undefined : new TextDecoder().decode(data);
  };
  const pnpm = text('pnpm-workspace.yaml');
  const npm = text('package.json');
  const uv = text('pyproject.toml');
  const globs = [
    ...(pnpm === undefined ? [] : pnpmGlobs(pnpm)),
    ...(pnpm !== undefined || npm === undefined ? [] : (npmGlobs(npm) ?? [])),
    ...(uv === undefined ? [] : (uvGlobs(uv) ?? [])),
  ];
  /** Tells whether a folder holds a package manifest. */
  const manifest = (dir: string): boolean =>
    files.exists(join(root, dir, 'package.json')) ||
    files.exists(join(root, dir, 'pyproject.toml'));
  const excluded = new Set(
    globs.filter((g) => g.startsWith('!')).flatMap((g) => expand(files, root, g.slice(1))),
  );
  const found = globs
    .filter((g) => !g.startsWith('!'))
    .flatMap((g) => expand(files, root, g))
    .filter((dir) => !excluded.has(dir));
  // A folder whose settings path the lock could not hold, such as a name with a control
  // character, gets no settings; the lock reader would refuse it.
  return [...new Set(found)]
    .filter(manifest)
    .filter((dir) => isSharedPath(`${dir}/${SHARED_FILES.claudeSettings}`))
    .sort();
}
