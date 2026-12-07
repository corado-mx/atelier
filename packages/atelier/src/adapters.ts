// The real machine behind the ports.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative } from 'node:path';
import type { DirEntry, Files, Ports } from './ports.ts';

/** The real file system. */
const realFiles: Files = {
  read(path: string): Uint8Array | undefined {
    try {
      return readFileSync(path);
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  },
  list(path: string): DirEntry[] {
    try {
      return readdirSync(path, { withFileTypes: true })
        .map((entry) => ({ name: entry.name, isDir: entry.isDirectory() }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  },
  exists(path: string): boolean {
    return existsSync(path);
  },
  write(path: string, data: Uint8Array | string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  },
  remove(path: string, stop: string): void {
    rmSync(path, { force: true });
    let dir = dirname(path);
    while (relative(stop, dir) !== '' && !relative(stop, dir).startsWith('..')) {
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
