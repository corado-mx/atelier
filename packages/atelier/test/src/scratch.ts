// Temporary repositories for functional tests, with the real file system and the real kit (the
// repository root). Writes outside the temporary folder fail the test.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { realPorts } from '../../src/adapters.ts';
import type { Context } from '../../src/cli/command.ts';
import { runCli, type CliResult } from '../../src/cli/run.ts';
import { COMMANDS } from '../../src/registry.ts';
import { fakePrograms } from './fakes/programs.ts';
import { HOSTS } from './kit.ts';

/** The repository root, which holds the kit's sources. */
export const KIT_ROOT = join(import.meta.dirname, '..', '..', '..', '..');

/** The CLI's version, from its manifest. */
const VERSION: string = String(
  (
    JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')) as {
      version: unknown;
    }
  ).version,
);

/** A temporary repository. */
export interface Scratch {
  /** The repository root. */
  readonly root: string;
  /**
   * Writes a file in the repository.
   * @param path Path relative to the root.
   * @param text The content.
   */
  write(path: string, text: string): void;
  /**
   * Reads a file in the repository.
   * @param path Path relative to the root.
   * @returns The text.
   */
  read(path: string): string;
  /**
   * Lists every file and folder below the root, except `.git`, with each file's content.
   * @returns Content by path; folders map to `<dir>`.
   */
  snapshot(): Record<string, string>;
  /**
   * Runs the CLI in the repository.
   * @param argv The arguments.
   * @returns What it printed and its exit code.
   */
  cli(...argv: string[]): Promise<CliResult>;
  /** Removes the folder. */
  [Symbol.dispose](): void;
}

/**
 * Tells whether a path is inside a folder.
 * @param folder The folder.
 * @param path The path.
 * @returns True when inside.
 */
function inside(folder: string, path: string): boolean {
  const rel = relative(folder, path);
  return rel !== '' && !rel.startsWith('..');
}

/**
 * Makes a temporary repository with a `.git` folder.
 * @returns The scratch repository; dispose it with `using`.
 */
export function scratchRepo(): Scratch {
  const temp = mkdtempSync(join(tmpdir(), 'atelier-functional-'));
  const root = join(temp, 'repo');
  mkdirSync(join(root, '.git'), { recursive: true });
  const real = realPorts().files;
  const ctx: Context = {
    cwd: root,
    kit: { root: KIT_ROOT, version: VERSION },
    ports: {
      files: {
        ...real,
        write(path, data, base) {
          if (!inside(temp, path)) throw new Error(`a test wrote outside its folder: ${path}`);
          real.write(path, data, base);
        },
        remove(path, base) {
          if (!inside(temp, path)) throw new Error(`a test removed outside its folder: ${path}`);
          real.remove(path, base);
        },
      },
      // Host programs are an external edge: the tests never run the machine's real CLIs.
      programs: fakePrograms(HOSTS),
    },
  };
  return {
    root,
    write(path, text) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    },
    read(path) {
      return readFileSync(join(root, path), 'utf8');
    },
    snapshot() {
      const out: Record<string, string> = {};
      for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
        const path = relative(root, join(entry.parentPath, entry.name));
        if (path === '.git' || path.startsWith('.git/')) continue;
        out[path] = entry.isDirectory() ? '<dir>' : readFileSync(join(root, path), 'utf8');
      }
      return out;
    },
    cli: (...argv) => runCli(argv, ctx, COMMANDS),
    [Symbol.dispose]() {
      rmSync(temp, { recursive: true, force: true });
    },
  };
}
