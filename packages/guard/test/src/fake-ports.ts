// An in-memory machine for unit tests. It answers only the programs a context configures and
// records every other call, so a test fails loudly when a rule runs something unexpected.

import { join } from 'node:path';
import type { Ports, RunOptions, RunResult } from '../../src/ports.ts';
import type { CorpusContext } from './corpus.ts';

/** A fake machine and the calls it could not answer. */
export interface FakeMachine {
  /** The ports to hand to the guard. */
  readonly ports: Ports;
  /** Calls no handler answered. */
  readonly unexpected: string[];
  /** The fake clock; tests move `now` forward. */
  readonly clock: { now: number };
}

/** One scripted program answer. */
export type Handler = (args: readonly string[], options: RunOptions) => RunResult | undefined;

/**
 * Builds a run result.
 * @param status Exit code.
 * @param stdout Standard output.
 * @returns The result.
 */
export function ran(status: number, stdout = ''): RunResult {
  return { status, stdout, stderr: '', error: undefined };
}

/**
 * Builds a fake machine for a corpus context.
 * @param context The repository state.
 * @param root The repository root.
 * @param home The home folder.
 * @param extra More handlers by program, tried before the context's own.
 * @param files Files by absolute path, besides `atelier.config.json`.
 * @returns The machine.
 */
export function fakeMachine(
  context: CorpusContext,
  root: string,
  home: string,
  extra: Readonly<Record<string, Handler>> = {},
  files: Readonly<Record<string, string>> = {},
): FakeMachine {
  const unexpected: string[] = [];
  const clock = { now: 0 };
  const handlers: Readonly<Record<string, Handler>> = {
    git(args) {
      const line = args.join(' ');
      if (line === 'rev-parse --show-toplevel') return ran(0, `${root}\n`);
      if (line === 'branch --show-current') return ran(0, `${context.branch ?? ''}\n`);
      if (line === 'rev-parse --symbolic-full-name @{push}') return ran(128);
      if (line === 'symbolic-ref --quiet --short refs/remotes/origin/HEAD')
        return ran(0, 'origin/main\n');
      if (line.startsWith('ls-files --others --exclude-standard -z')) return ran(0, '');
      return undefined;
    },
    gitleaks: () => ran(context.gitleaks === 'leak' ? 1 : 0),
    gh(args) {
      if (args.join(' ') === 'api user --jq .login') return ran(0, `${context.ghLogin}\n`);
      if (args.slice(0, 2).join(' ') !== 'auth status') return undefined;
      const hosts = { 'github.com': [{ login: context.ghLogin, active: true, state: 'success' }] };
      return ran(0, JSON.stringify({ hosts }));
    },
  };
  const allFiles: Readonly<Record<string, string>> = {
    [join(root, 'atelier.config.json')]: JSON.stringify({ github: { account: context.account } }),
    ...files,
  };
  const ports: Ports = {
    env: { HOME: home },
    run(program, args, options) {
      const answer = extra[program]?.(args, options) ?? handlers[program]?.(args, options);
      if (answer !== undefined) return answer;
      unexpected.push(`${program} ${args.join(' ')}`);
      return {
        status: null,
        stdout: '',
        stderr: '',
        error: `unexpected call: ${program} ${args.join(' ')}`,
      };
    },
    readText: (path) => allFiles[path],
    exists: (path) => path in allFiles,
    now: () => clock.now,
  };
  return { ports, unexpected, clock };
}
