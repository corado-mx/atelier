// An in-memory file system. It records every write and removal, so a test can prove a stage wrote
// nothing, and it refuses relative paths, so a command cannot reach outside the paths it was given.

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
}

/**
 * Checks a path is absolute.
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
  const encode = (value: string | Uint8Array): Uint8Array =>
    typeof value === 'string' ? new TextEncoder().encode(value) : value;
  for (const [path, value] of Object.entries(initial)) data.set(absolute(path), encode(value));
  const changed: string[] = [];
  // Folders exist through their files, except a stop folder, which removal always keeps.
  const kept = new Set<string>();
  const isDir = (path: string): boolean => {
    const prefix = `${absolute(path)}/`;
    return [...data.keys()].some((key) => key.startsWith(prefix));
  };
  return {
    data,
    changed,
    text(path) {
      const bytes = data.get(absolute(path));
      return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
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
      return data.has(absolute(path)) || isDir(path) || kept.has(absolute(path));
    },
    write(path, value) {
      data.set(absolute(path), encode(value));
      changed.push(absolute(path));
    },
    remove(path, stop) {
      if (!absolute(path).startsWith(`${absolute(stop)}/`)) {
        throw new Error(`fake files: ${path} is outside ${stop}`);
      }
      data.delete(absolute(path));
      kept.add(absolute(stop));
      changed.push(absolute(path));
    },
  };
}
