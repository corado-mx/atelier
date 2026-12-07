// The checks the report rules and the stop gate run: format, lint, the workflow checker, and a
// package's typecheck, lint, format and unit-test scripts.

import { dirname, extname, join, relative, sep } from 'node:path';
import { isRecord } from '../host.ts';
import type { Ports } from '../ports.ts';

/** Time limit for one check after an edit, in milliseconds. */
const EDIT_CHECK_TIMEOUT_MS = 30_000;

/** Characters of a check's output kept in a report. */
const OUTPUT_LIMIT = 1_500;

/** Where the workflow checker lives: the installed kit for each host, then the kit's own tree. */
const WORKFLOW_CHECKERS = [
  '.claude/skills/atelier/skills/github-actions/scripts/check-workflows.mjs',
  '.agents/plugins/atelier/skills/github-actions/scripts/check-workflows.mjs',
  'skills/github-actions/scripts/check-workflows.mjs',
];

/** Files ESLint reads. */
const LINTED = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

/** ESLint flat config file names. */
const ESLINT_CONFIGS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map(
  (ext) => `eslint.config.${ext}`,
);

/** A check that failed. */
export interface Failure {
  /** What ran, such as `prettier --check src/a.ts`. */
  readonly label: string;
  /** The end of its output. */
  readonly output: string;
  /** True when the check could not run at all, so its result says nothing about the code. */
  readonly unrunnable?: boolean;
}

/**
 * Keeps the end of a check's output.
 * @param stdout Standard output.
 * @param stderr Standard error.
 * @returns At most {@link OUTPUT_LIMIT} characters.
 */
export function tail(stdout: string, stderr: string): string {
  const text = `${stdout}\n${stderr}`.trim();
  return text.length <= OUTPUT_LIMIT ? text : `...${text.slice(-OUTPUT_LIMIT)}`;
}

/**
 * Finds the nearest folder at or above a file that holds a given entry, stopping at the root.
 * @param ports The machine.
 * @param from A file or folder inside the root.
 * @param root The repository root.
 * @param entry The entry to look for, such as `package.json`.
 * @returns The folder, or undefined when none holds it.
 */
export function nearest(
  ports: Ports,
  from: string,
  root: string,
  entry: string,
): string | undefined {
  let dir = dirname(from);
  for (;;) {
    if (ports.exists(join(dir, entry))) return dir;
    if (dir === root || !dir.startsWith(root + sep)) return undefined;
    dir = dirname(dir);
  }
}

/**
 * Runs the format and lint checks that apply to one edited file.
 * @param ports The machine.
 * @param file The edited file.
 * @param root The repository root.
 * @returns The checks that failed.
 */
export function checkEditedFile(ports: Ports, file: string, root: string): Failure[] {
  const failures: Failure[] = [];
  /** Runs a package binary and records a failure. */
  const run = (dir: string, bin: string, args: string[]): void => {
    const result = ports.run(join(dir, 'node_modules', '.bin', bin), args, {
      cwd: dir,
      timeoutMs: EDIT_CHECK_TIMEOUT_MS,
    });
    if (result.error !== undefined || result.status === null) {
      failures.push({
        label: `${bin} ${args.join(' ')}`,
        output: `did not finish: ${result.error ?? 'it was stopped'}`,
        unrunnable: true,
      });
    } else if (result.status !== 0) {
      failures.push({
        label: `${bin} ${args.join(' ')}`,
        output: tail(result.stdout, result.stderr),
      });
    }
  };
  const prettierDir = nearest(ports, file, root, join('node_modules', '.bin', 'prettier'));
  if (prettierDir !== undefined) {
    run(prettierDir, 'prettier', ['--check', '--ignore-unknown', relative(prettierDir, file)]);
  }
  const eslintDir = nearest(ports, file, root, join('node_modules', '.bin', 'eslint'));
  const configured =
    eslintDir !== undefined && ESLINT_CONFIGS.some((name) => ports.exists(join(eslintDir, name)));
  if (eslintDir !== undefined && configured && LINTED.has(extname(file))) {
    run(eslintDir, 'eslint', ['--max-warnings=0', relative(eslintDir, file)]);
  }
  return failures;
}

/**
 * Runs the kit's workflow checker, found under the repository root, on a checkout's `.github`.
 * @param ports The machine.
 * @param root The repository root, where the installed kit is.
 * @param tree The checkout to check: the root, or a worktree of the base commit.
 * @returns The failure, a note that the checker is missing, or undefined when it passes.
 */
export function checkWorkflows(ports: Ports, root: string, tree = root): Failure | undefined {
  const checker = WORKFLOW_CHECKERS.map((path) => join(root, path)).find((path) =>
    ports.exists(path),
  );
  if (checker === undefined) {
    return {
      unrunnable: true,
      label: 'check-workflows.mjs',
      output:
        'The workflow checker is not installed here. Run the atelier install, then check .github again.',
    };
  }
  const result = ports.run(process.execPath, [checker, '.github'], {
    cwd: tree,
    timeoutMs: EDIT_CHECK_TIMEOUT_MS,
  });
  if (result.status === 0) return undefined;
  const unrunnable = result.error !== undefined || result.status === null;
  return {
    label: 'check-workflows.mjs .github',
    output: tail(result.stdout, result.error ?? result.stderr),
    ...(unrunnable ? { unrunnable } : {}),
  };
}

/** The package scripts the stop gate runs, in order, when a package has them. */
const GATE_SCRIPTS = ['typecheck', 'lint', 'format:check', 'test:unit'];

/**
 * Lists the gate scripts a package defines.
 * @param ports The machine.
 * @param dir The package folder.
 * @returns Script names from {@link GATE_SCRIPTS}.
 */
export function gateScripts(ports: Ports, dir: string): string[] {
  const raw = ports.readText(join(dir, 'package.json'));
  if (raw === undefined) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const scripts = isRecord(data) ? data['scripts'] : undefined;
  return isRecord(scripts) ? GATE_SCRIPTS.filter((name) => typeof scripts[name] === 'string') : [];
}
