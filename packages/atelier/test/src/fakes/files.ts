// An in-memory file system. It records every write and removal, so a test can prove a stage wrote
// nothing, refuses relative paths, and models symbolic links so the path checks can be tested.

import { isAbsolute } from 'node:path';
import type { DirEntry, Files } from '../../../src/ports.ts';

/** The fake and what it saw. */
export interface FakeFiles extends Files {
  /** Every file, by absolute path. */
  readonly data: Map<string, Uint8Array>;
  /** Paths written or removed, in order. */
  readonly changed: string[];
  /**
   * Reads a file as text.
   * @param path Absolute path.
   * @returns The text, or undefined when there is no such file.
   */
  text(path: string): string | undefined;
  /**
   * Marks a path as a symbolic link to somewhere else.
   * @param path Absolute path.
   */
  link(path: string): void;
}

/**
 * Checks a path is absolute and drops a trailing slash.
 * @param path The path.
 * @returns The path.
 */
function absolute(path: string): string {
  if (!isAbsolute(path)) throw new Error(`fake files: "${path}" is not absolute`);
  return path.replace(/\/+$/, '');
}

/**
 * Builds an in-memory file system.
 * @param initial Files by absolute path.
 * @returns The fake.
 */
export function fakeFiles(initial: Readonly<Record<string, string | Uint8Array>> = {}): FakeFiles {
  const data = new Map<string, Uint8Array>();
  /** Encodes text. */
  const encode = (value: string | Uint8Array): Uint8Array =>
    typeof value === 'string' ? new TextEncoder().encode(value) : value;
  for (const [path, value] of Object.entries(initial)) data.set(absolute(path), encode(value));
  const changed: string[] = [];
  const links = new Set<string>();
  // Folders exist through their files, except a root folder, which removal always keeps.
  const kept = new Set<string>();
  /** Tells whether a folder holds any file. */
  const isDir = (path: string): boolean => {
    const prefix = `${absolute(path)}/`;
    return [...data.keys()].some((key) => key.startsWith(prefix));
  };
  /** Finds why a path is unsafe, as the real adapter does. */
  const unsafe = (path: string, root: string): string | undefined => {
    const full = absolute(path);
    const base = absolute(root);
    if (!full.startsWith(`${base}/`)) return `${path} is not inside ${root}`;
    let here = base;
    for (const part of full.slice(base.length + 1).split('/')) {
      if (part === '..' || part === '.') return `${path} is not inside ${root}`;
      here = `${here}/${part}`;
      if (links.has(here)) return `${here.slice(base.length + 1)} is a symbolic link`;
    }
    return undefined;
  };
  return {
    data,
    changed,
    text(path) {
      const bytes = data.get(absolute(path));
      return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
    },
    link(path) {
      links.add(absolute(path));
    },
    read(path) {
      return data.get(absolute(path));
    },
    list(path) {
      const prefix = `${absolute(path)}/`;
      const entries = new Map<string, DirEntry>();
      for (const key of data.keys()) {
        if (!key.startsWith(prefix)) continue;
        const [name = '', ...rest] = key.slice(prefix.length).split('/');
        entries.set(name, { name, isDir: rest.length > 0 });
      }
      return [...entries.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
    },
    exists(path) {
      const full = absolute(path);
      return data.has(full) || isDir(full) || kept.has(full) || links.has(full);
    },
    unsafe,
    write(path, value, root) {
      const reason = unsafe(path, root);
      if (reason !== undefined) throw new Error(`refusing to change ${path}: ${reason}`);
      data.set(absolute(path), encode(value));
      changed.push(absolute(path));
    },
    remove(path, root) {
      const reason = unsafe(path, root);
      if (reason !== undefined) throw new Error(`refusing to change ${path}: ${reason}`);
      data.delete(absolute(path));
      kept.add(absolute(root));
      changed.push(absolute(path));
    },
  };
}
