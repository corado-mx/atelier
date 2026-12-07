// Facts about the repository a hook runs in, read with git on first use and kept for the call.

import { join } from 'node:path';
import { mustRun, type Ports } from './ports.ts';

/** Time limit for one git query, in milliseconds. */
const GIT_TIMEOUT_MS = 5_000;

/** Branch names that are always treated as default branches. */
const ALWAYS_PROTECTED = ['main', 'master'];

/** Facts about the repository. Each method runs git at most once. */
export interface Repo {
  /**
   * The repository's top folder.
   * @returns The absolute path, or undefined outside a repository.
   */
  root(): string | undefined;
  /**
   * The checked-out branch.
   * @returns The branch, or undefined when detached or outside a repository.
   */
  currentBranch(): string | undefined;
  /**
   * The branch a bare `git push` updates, from `@{push}`, without the remote.
   * @returns The branch, or the current branch when `@{push}` is not set.
   */
  pushBranch(): string | undefined;
  /**
   * The default branch and the names always treated as one.
   * @returns Branch names.
   */
  protectedBranches(): ReadonlySet<string>;
  /**
   * Reads a JSON file at the repository root.
   * @param name File name.
   * @returns The parsed value, or undefined when the file is missing or not JSON.
   */
  readRootJson(name: string): unknown;
}

/**
 * Builds the repository facts for a folder.
 * @param cwd The session folder.
 * @param ports The machine.
 * @returns Lazy facts.
 * @throws {GuardError} From a method, when git cannot run.
 */
export function createRepo(cwd: string, ports: Ports): Repo {
  const json = new Map<string, { value: unknown }>();
  /** Runs git in the session folder; undefined on a non-zero exit. */
  const git = (...args: string[]): string | undefined => {
    const result = mustRun(ports, 'git', args, { cwd, timeoutMs: GIT_TIMEOUT_MS });
    return result.status === 0 ? result.stdout.trim() : undefined;
  };
  const repo: Repo = {
    root: memo(() => git('rev-parse', '--show-toplevel')),
    currentBranch: memo(() => {
      const name = git('branch', '--show-current');
      return name === '' ? undefined : name;
    }),
    pushBranch: memo(() => {
      const ref = git('rev-parse', '--symbolic-full-name', '@{push}');
      if (ref === undefined || ref === '') return repo.currentBranch();
      if (ref.startsWith('refs/heads/')) return ref.slice('refs/heads/'.length);
      if (!ref.startsWith('refs/remotes/')) return undefined;
      const remotes = (git('remote') ?? '').split('\n').filter((name) => name !== '');
      const remote = remotes
        .sort((a, b) => b.length - a.length)
        .find((name) => ref.startsWith(`refs/remotes/${name}/`));
      return remote === undefined ? undefined : ref.slice(`refs/remotes/${remote}/`.length);
    }),
    protectedBranches: memo(() => {
      const names = new Set(ALWAYS_PROTECTED);
      const ref = git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD');
      if (ref !== undefined && ref.startsWith('origin/')) names.add(ref.slice('origin/'.length));
      return names;
    }),
    readRootJson: (name: string) => {
      const known = json.get(name);
      if (known !== undefined) return known.value;
      const root = repo.root();
      const raw = root === undefined ? undefined : ports.readText(join(root, name));
      let value: unknown;
      try {
        value = raw === undefined ? undefined : JSON.parse(raw);
      } catch {
        value = undefined;
      }
      json.set(name, { value });
      return value;
    },
  };
  return repo;
}

/**
 * Wraps a reader so it runs at most once.
 * @param read The reader.
 * @returns A function that returns the first result every time.
 */
function memo<T>(read: () => T): () => T {
  let box: { value: T } | undefined;
  return () => {
    box ??= { value: read() };
    return box.value;
  };
}
