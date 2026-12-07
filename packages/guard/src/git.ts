// Reads git and gh command lines: the subcommand, its options, and where a push goes.

import { hasOption, splitArgs, type OptionSpec, type SplitArgs } from './shell/options.ts';
import type { Word } from './shell/parse.ts';
import type { Invocation } from './shell/unwrap.ts';

/** A git command: its global options and subcommand. */
export interface GitCall {
  /** The subcommand, such as `push`. */
  readonly sub: string;
  /** Arguments after the subcommand. */
  readonly args: readonly Word[];
  /** Values of `-c name=value` global options. */
  readonly configs: readonly string[];
}

/** git's global options that take a value. */
const GIT_GLOBALS: OptionSpec = {
  short: 'Cc',
  long: ['--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source'],
};

/**
 * Reads a git command.
 * @param inv A program the command line runs.
 * @returns The git command, or undefined when the program is not git or names no subcommand.
 */
export function gitCall(inv: Invocation): GitCall | undefined {
  if (inv.name !== 'git') return undefined;
  const configs: string[] = [];
  let i = 0;
  while (i < inv.args.length) {
    const text = inv.args[i]?.value ?? '';
    if (!text.startsWith('-')) break;
    if (text === '-c') configs.push(inv.args[i + 1]?.value ?? '');
    else if (text.startsWith('-c') && text.length > 2) configs.push(text.slice(2));
    const takesValue = text === '-C' || text === '-c' || GIT_GLOBALS.long.includes(text);
    i += takesValue ? 2 : 1;
  }
  const sub = inv.args[i];
  if (sub === undefined) return undefined;
  return { sub: sub.value, args: inv.args.slice(i + 1), configs };
}

/** `git push` options that take a value. */
const PUSH_OPTIONS: OptionSpec = {
  short: 'o',
  long: ['--repo', '--push-option', '--receive-pack', '--exec'],
};

/** One ref a push writes. */
export interface PushTarget {
  /**
   * What the destination is: a named branch, the current branch (`HEAD`), a tag or other ref,
   * or unknown because the shell fills it in at run time.
   */
  readonly kind: 'branch' | 'head' | 'other' | 'unknown';
  /** The branch name without `refs/heads/`, for kind `branch`. */
  readonly branch: string | undefined;
  /** True when the push deletes the ref. */
  readonly deletes: boolean;
  /** The source ref, such as `HEAD`, or undefined for a delete. */
  readonly source: string | undefined;
}

/** What a `git push` does. */
export interface PushPlan {
  /** True for `--dry-run`, which writes nothing. */
  readonly dryRun: boolean;
  /**
   * True for a force push that skips the lease: `-f`, `--force` or a `+` refspec. git lets each
   * of these override `--force-with-lease`.
   */
  readonly blindForce: boolean;
  /** True for `--mirror`, `--all`, `--branches`, or a bare `:` refspec: every matching branch. */
  readonly everyBranch: boolean;
  /** True when no refspec is given, so git picks the branch. */
  readonly bare: boolean;
  /** Branches and tags the refspecs name. */
  readonly targets: readonly PushTarget[];
}

/**
 * Reads what a `git push` does.
 * @param args Arguments after `push`.
 * @returns The plan.
 */
export function pushPlan(args: readonly Word[]): PushPlan {
  const split = splitArgs(args, PUSH_OPTIONS);
  const force = hasOption(split, '-f', '--force');
  const deleting = hasOption(split, '-d', '--delete');
  const refspecs = split.operands.slice(1);
  const matching = refspecs.filter((spec) => /^\+?:$/.test(spec.value));
  const named = refspecs.filter((spec) => !matching.includes(spec));
  const plusRefspec = refspecs.some((spec) => spec.value.startsWith('+'));
  return {
    dryRun: hasOption(split, '-n', '--dry-run'),
    blindForce: force || plusRefspec,
    everyBranch: matching.length > 0 || hasOption(split, '--mirror', '--all', '--branches'),
    bare: refspecs.length === 0 && !hasOption(split, '--tags'),
    targets: named.map((spec) => pushTarget(spec, deleting)),
  };
}

/** A refspec that is a substitution printing the current branch, such as `$(git branch --show-current)`. */
const CURRENT_BRANCH =
  /^"?\$\((?:git branch --show-current|git rev-parse --abbrev-ref HEAD|git symbolic-ref --short HEAD)\)"?$/;

/**
 * Reads one refspec.
 * @param spec The refspec word, such as `HEAD:main` or `+feature`.
 * @param deleting True under `--delete`.
 * @returns Where it writes.
 */
function pushTarget(spec: Word, deleting: boolean): PushTarget {
  const text = spec.value.replace(/^\+/, '');
  const colon = text.lastIndexOf(':');
  const from = colon === -1 ? text : text.slice(0, colon);
  const dest = colon === -1 ? text : text.slice(colon + 1);
  const deletes = deleting || (colon !== -1 && from === '');
  const source = deletes || from === '' ? undefined : from;
  /** Builds the target with this refspec's delete flag and source. */
  const target = (kind: PushTarget['kind'], branch?: string): PushTarget => ({
    kind,
    branch,
    deletes,
    source,
  });
  if (CURRENT_BRANCH.test(spec.raw.replace(/^\+/, ''))) return target('head');
  if (spec.dynamic || dest === '') return target('unknown');
  if (dest === 'HEAD' || dest === '@') return target('head');
  if (dest.startsWith('refs/heads/')) return target('branch', dest.slice('refs/heads/'.length));
  if (dest.startsWith('refs/')) return target('other');
  return target('branch', dest);
}

/** A gh command: its group, subcommand and arguments. */
export interface GhCall {
  /** The command group, such as `pr`, `auth` or `api`. */
  readonly group: string;
  /** The subcommand, such as `create`; for `api`, the endpoint. */
  readonly sub: string;
  /** Arguments after the subcommand. */
  readonly args: readonly Word[];
}

/**
 * Reads a gh command.
 * @param inv A program the command line runs.
 * @returns The gh command, or undefined when the program is not gh.
 */
export function ghCall(inv: Invocation): GhCall | undefined {
  if (inv.name !== 'gh') return undefined;
  const words = inv.args.filter((arg) => arg.value !== '--help');
  const group = words[0]?.value ?? '';
  if (group === 'api') {
    const split = splitArgs(words.slice(1), GH_API_OPTIONS);
    return { group, sub: split.operands[0]?.value ?? '', args: words.slice(1) };
  }
  const rest = words.slice(1);
  const at = subcommandIndex(rest);
  const groupOptions = rest.slice(0, at);
  return { group, sub: rest[at]?.value ?? '', args: [...groupOptions, ...rest.slice(at + 1)] };
}

/** gh options that may come between the group and the subcommand, and take a value. */
const GH_GROUP_OPTIONS = ['-R', '--repo', '--hostname'];

/**
 * Finds the subcommand after a gh group, skipping options such as `-R owner/repo`.
 * @param words Words after the group.
 * @returns Index of the subcommand, or the length when there is none.
 */
function subcommandIndex(words: readonly Word[]): number {
  let i = 0;
  while (i < words.length) {
    const text = words[i]?.value ?? '';
    if (!text.startsWith('-')) return i;
    i += GH_GROUP_OPTIONS.includes(text) ? 2 : 1;
  }
  return i;
}

/** `gh api` options that take a value. */
export const GH_API_OPTIONS: OptionSpec = {
  short: 'XfFHpqt',
  long: [
    '--method',
    '--field',
    '--raw-field',
    '--header',
    '--input',
    '--jq',
    '--template',
    '--preview',
    '--hostname',
    '--cache',
  ],
};

/**
 * Tells whether a `gh api` call writes: a method other than GET or HEAD, fields or an input
 * file without a method (gh then sends POST), or a GraphQL mutation.
 * @param call The gh call, with group `api`.
 * @returns True when it writes.
 */
export function ghApiWrites(call: GhCall): boolean {
  const split: SplitArgs = splitArgs(call.args, GH_API_OPTIONS);
  const method = split.options.findLast((option) => ['-X', '--method'].includes(option.name));
  const fields = split.options.filter((option) =>
    ['-f', '-F', '--field', '--raw-field', '--input'].includes(option.name),
  );
  if (call.sub === 'graphql') {
    return fields.some((option) => /\bmutation\b/.test(option.value?.value ?? ''));
  }
  if (method !== undefined) {
    return !['GET', 'HEAD'].includes((method.value?.value ?? '').toUpperCase());
  }
  return fields.length > 0;
}
