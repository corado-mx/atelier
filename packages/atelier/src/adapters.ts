// The real machine behind the ports.

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { DirEntry, Files, Ports } from './ports.ts';

/**
 * Lists the path segments from a root down to a path.
 * @param path Absolute path.
 * @param root The folder the path must be inside.
 * @returns The segments, or undefined when the path is not strictly inside the root.
 */
function segmentsBelow(path: string, root: string): string[] | undefined {
  const rel = relative(root, path);
  if (rel === '' || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) return undefined;
  return rel.split(sep);
}

/**
 * Finds why a path is unsafe to write or remove.
 * @param path Absolute path.
 * @param root The folder the path must be inside.
 * @returns A reason, or undefined when the path is inside the root with no symbolic link below it.
 */
function unsafe(path: string, root: string): string | undefined {
  const parts = segmentsBelow(path, root);
  if (parts === undefined) return `${path} is not inside ${root}`;
  let here = root;
  for (const part of parts) {
    here = join(here, part);
    try {
      if (lstatSync(here).isSymbolicLink()) return `${relative(root, here)} is a symbolic link`;
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }
  return undefined;
}

/**
 * Throws when a path is unsafe to write or remove.
 * @param path Absolute path.
 * @param root The folder the path must be inside.
 * @throws {Error} With the reason.
 */
function assertSafe(path: string, root: string): void {
  const reason = unsafe(path, root);
  if (reason !== undefined) throw new Error(`refusing to change ${path}: ${reason}`);
}

/** The real file system. */
const realFiles: Files = {
  read(path) {
    try {
      return readFileSync(path);
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  },
  list(path) {
    try {
      return readdirSync(path, { withFileTypes: true })
        .map((entry): DirEntry => ({ name: entry.name, isDir: entry.isDirectory() }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  },
  exists(path) {
    return existsSync(path);
  },
  unsafe,
  write(path, data, root) {
    assertSafe(path, root);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  },
  remove(path, root) {
    assertSafe(path, root);
    rmSync(path, { force: true });
    let dir = dirname(path);
    while (segmentsBelow(dir, root) !== undefined) {
      if (readdirSync(dir).length > 0) return;
      rmdirSync(dir);
      dir = dirname(dir);
    }
  },
};

/**
 * Tells whether an error means the path does not exist.
 * @param error What a file call threw.
 * @returns True for ENOENT and ENOTDIR.
 */
function isMissing(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) return false;
  return error.code === 'ENOENT' || error.code === 'ENOTDIR';
}

/**
 * Builds the ports for the real machine.
 * @returns The ports.
 */
export function realPorts(): Ports {
  return { files: realFiles };
}
