// The real machine behind the ports.

import { spawnSync } from 'node:child_process';
import {
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { DirEntry, Files, Ports, Programs } from './ports.ts';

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

/**
 * Confirms a file's folder, with every link resolved, is still inside the root. This closes most
 * of the gap between the symbolic link check and the write, when something else on the machine
 * swaps a folder for a link in between.
 * @param path Absolute path of a file whose folder exists.
 * @param root The folder the path must be inside.
 * @throws {Error} When the resolved folder is outside the root.
 */
function assertParentInside(path: string, root: string): void {
  const parent = realpathSync(dirname(path));
  const base = realpathSync(root);
  if (parent !== base && segmentsBelow(parent, base) === undefined) {
    throw new Error(
      `refusing to change ${path}: its folder resolves to ${parent}, outside ${base}`,
    );
  }
}

/**
 * Writes a file without following a symbolic link at the file itself, once its folder is
 * confirmed inside the root. `O_NOFOLLOW` is 0 where the platform has no such flag (Windows).
 * @param path Absolute path.
 * @param data The content.
 * @param root The folder the path must be inside.
 * @internal Exported for the tests: the race it guards against cannot be staged reliably.
 */
export function writeNoFollow(path: string, data: Uint8Array | string, root: string): void {
  assertParentInside(path, root);
  // O_NOFOLLOW is missing on Windows, where the folder check above is the only guard.
  const noFollow: unknown = Reflect.get(constants, 'O_NOFOLLOW');
  const flags =
    constants.O_WRONLY |
    constants.O_CREAT |
    constants.O_TRUNC |
    (typeof noFollow === 'number' ? noFollow : 0);
  const fd = openSync(path, flags, 0o666);
  try {
    writeSync(fd, typeof data === 'string' ? Buffer.from(data) : data);
  } finally {
    closeSync(fd);
  }
}

/**
 * Drops empty and relative entries from a PATH value: an empty entry means the current folder.
 * @param value The PATH value.
 * @returns The value with only absolute folders.
 * @internal Exported for the tests.
 */
export function cleanPath(value: string | undefined): string {
  return (value ?? '')
    .split(delimiter)
    .filter((entry) => entry !== '' && isAbsolute(entry))
    .join(delimiter);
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
    writeNoFollow(path, data, root);
  },
  remove(path, root) {
    assertSafe(path, root);
    if (existsSync(dirname(path))) assertParentInside(path, root);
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

/** Time limit for one program, such as `claude --version`, in milliseconds. */
const PROGRAM_TIMEOUT_MS = 15_000;

/** Real programs, run without a shell. */
const realPrograms: Programs = {
  run(program, args) {
    // npm installs a `.cmd` shim on Windows, which only a shell can start. The program name and
    // arguments are fixed strings from this CLI, so the shell sees no outside text.
    const windows = process.platform === 'win32';
    // A fresh, empty folder: a shared one such as the temp folder could hold a planted program.
    const cwd = mkdtempSync(join(tmpdir(), 'atelier-probe-'));
    try {
      const result = spawnSync(windows ? `${program}.cmd` : program, args, {
        cwd,
        env: { ...process.env, PATH: cleanPath(process.env['PATH']) },
        encoding: 'utf8',
        timeout: PROGRAM_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        windowsHide: true,
        shell: windows,
      });
      return {
        status: result.status,
        // stdout is null when the program could not start.
        stdout: typeof result.stdout === 'string' ? result.stdout : '',
        error: result.error === undefined ? undefined : result.error.message,
      };
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
};

/**
 * Builds the ports for the real machine.
 * @returns The ports.
 */
export function realPorts(): Ports {
  return { files: realFiles, programs: realPrograms };
}
