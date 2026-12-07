// Local gates before stopping: typecheck, lint, format and unit tests in every touched package,
// plus the workflow checker when `.github` changed. A failure blocks the first stop only; the
// second stop always passes, so a failure the base branch already has blocks once too. A gate
// that cannot run, or that the time budget leaves out, is reported, never blocked.

import { join, relative } from 'node:path';
import { mustRun } from '../ports.ts';
import { checkWorkflows, gateScripts, nearest, tail } from './checks.ts';
import type { Context, StopRule } from './types.ts';

/**
 * Time the whole gate may take, in milliseconds: under the hosts' 600-second Stop timeout.
 * @internal Exported for the tests.
 */
export const STOP_BUDGET_MS = 540_000;

/** Time limit for one gate script, in milliseconds. */
const SCRIPT_TIMEOUT_MS = 240_000;

/** Time left below which no new script starts, in milliseconds. */
const MIN_SCRIPT_MS = 5_000;

/** Time limit for one git command, in milliseconds. */
const GIT_TIMEOUT_MS = 30_000;

/**
 * Runs git in the repository root.
 * @param ctx What the rule can read.
 * @param root The repository root.
 * @param args git arguments.
 * @returns Standard output, or undefined on a non-zero exit.
 */
function git(ctx: Context, root: string, ...args: string[]): string | undefined {
  const result = mustRun(ctx.ports, 'git', args, { cwd: root, timeoutMs: GIT_TIMEOUT_MS });
  return result.status === 0 ? result.stdout : undefined;
}

/**
 * Lists files changed against the base branch, committed or not, and new files.
 * @param ctx What the rule can read.
 * @param root The repository root.
 * @returns Paths relative to the root.
 */
function touchedFiles(ctx: Context, root: string): string[] {
  const refs = [...ctx.repo.protectedBranches()].flatMap((name) => [`origin/${name}`, name]);
  let base = 'HEAD';
  for (const ref of refs) {
    const sha = git(ctx, root, 'merge-base', 'HEAD', ref)?.trim();
    if (sha !== undefined && sha !== '') {
      base = sha;
      break;
    }
  }
  const changed = git(ctx, root, 'diff', '--name-only', '--no-renames', base) ?? '';
  const added = git(ctx, root, 'ls-files', '--others', '--exclude-standard') ?? '';
  const files = `${changed}\n${added}`.split('\n').filter((line) => line.trim() !== '');
  return [...new Set(files)];
}

/** Blocks the first stop while a gate fails in a touched package. */
export const stopGate: StopRule = {
  id: 'local-gates-before-stopping',
  title:
    'Block the first stop while typecheck, lint, format, unit tests or the workflow checker fail in touched packages',
  profile: 'core',
  event: 'Stop',
  check(ctx) {
    const root = ctx.repo.root();
    if (root === undefined) return { block: [], report: [] };
    const ends = ctx.ports.now() + STOP_BUDGET_MS;
    const touched = touchedFiles(ctx, root);
    const packages = new Set<string>();
    for (const file of touched) {
      const dir = nearest(ctx.ports, join(root, file), root, 'package.json');
      if (dir !== undefined) packages.add(relative(root, dir));
    }
    const runner = ctx.ports.exists(join(root, 'pnpm-lock.yaml')) ? 'pnpm' : 'npm';
    const block: string[] = [];
    const report: string[] = [];
    for (const rel of [...packages].sort()) {
      const where = rel === '' ? 'the root package' : rel;
      for (const script of gateScripts(ctx.ports, join(root, rel))) {
        const left = ends - ctx.ports.now();
        const label = `${runner} run ${script} in ${where}`;
        if (left < MIN_SCRIPT_MS) {
          report.push(`${label} did not run: the time ran out.`);
          continue;
        }
        const result = ctx.ports.run(runner, ['run', script], {
          cwd: join(root, rel),
          timeoutMs: Math.min(SCRIPT_TIMEOUT_MS, left),
        });
        if (result.error !== undefined || result.status === null) {
          report.push(`${label} could not run: ${result.error ?? 'it was stopped'}.`);
        } else if (result.status !== 0) {
          block.push(`${label} failed:\n${tail(result.stdout, result.stderr)}`);
        }
      }
    }
    if (touched.some((file) => file.startsWith('.github/'))) {
      const failure = checkWorkflows(ctx.ports, root);
      if (failure?.unrunnable === true) report.push(`${failure.label}: ${failure.output}`);
      else if (failure !== undefined) block.push(`${failure.label} failed:\n${failure.output}`);
    }
    return { block, report };
  },
};
