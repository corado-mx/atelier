// No bypassing local gates: git hooks stay on, and installs follow the lockfile.

import { gitCall } from '../git.ts';
import { afterOptions, hasOption, splitArgs } from '../shell/options.ts';
import { COMMIT_OPTIONS } from './secrets.ts';
import type { Invocation } from '../shell/unwrap.ts';
import type { DenyRule } from './types.ts';

/** git subcommands whose hooks `--no-verify` skips. */
const HOOKED = new Set([
  'commit',
  'push',
  'merge',
  'rebase',
  'cherry-pick',
  'am',
  'revert',
  'pull',
]);

/** `git config` options that take a value, such as `-f <file>`. */
const CONFIG_OPTIONS = {
  short: 'f',
  long: ['--file', '--blob', '--type', '--default', '--comment'],
};

/** Variables that turn hook runners off. */
const HOOK_SWITCHES: Readonly<Record<string, string>> = { HUSKY: '0', LEFTHOOK: '0' };

/** uv's global options that take a value, before the command. */
const UV_GLOBALS = {
  short: 'p',
  long: ['--directory', '--project', '--config-file', '--cache-dir', '--python', '--color'],
};

/** pnpm's global options that take a value, before the command. */
const PNPM_GLOBALS = { short: 'CF', long: ['--dir', '--filter', '--reporter', '--workspace-dir'] };

/**
 * Lists how one program skips git hooks.
 * @param inv The program.
 * @returns Reasons; empty when it skips none.
 */
function skipsHooks(inv: Invocation): string[] {
  const reasons: string[] = [];
  const assigned = new Map(inv.env);
  if (['export', 'declare', 'typeset', 'set'].includes(inv.name)) {
    for (const arg of inv.args) {
      const eq = arg.value.indexOf('=');
      if (eq > 0) assigned.set(arg.value.slice(0, eq), arg.value.slice(eq + 1));
    }
  }
  const written = [inv.name, ...inv.args.map((arg) => arg.value)].join(' ');
  const powershell = /^\$env:(\w+)\s*=\s*['"]?([^'"\s]*)/i.exec(written);
  if (powershell?.[1] !== undefined) assigned.set(powershell[1].toUpperCase(), powershell[2] ?? '');
  for (const [name, off] of Object.entries(HOOK_SWITCHES)) {
    if (assigned.get(name) === off) reasons.push(`${name}=${off} turns the git hooks off.`);
  }
  for (const [name, value] of assigned) {
    const configVariable = name === 'GIT_CONFIG_PARAMETERS' || /^GIT_CONFIG_KEY_\d+$/.test(name);
    if (configVariable && /core\.hookspath/i.test(value)) {
      reasons.push(`${name} sets core.hooksPath, which replaces the git hooks.`);
    }
    if (configVariable && /core\.worktree/i.test(value)) {
      reasons.push(`${name} sets core.worktree, which moves the root the hooks find the guard in.`);
    }
  }
  const git = gitCall(inv);
  if (git === undefined) return reasons;
  if (git.configs.some((config) => /^core\.hookspath=/i.test(config))) {
    reasons.push('git -c core.hooksPath=... replaces the git hooks.');
  }
  if (git.configs.some((config) => /^core\.worktree=/i.test(config))) {
    reasons.push('git -c core.worktree=... moves the root the hooks find the guard in.');
  }
  if (git.sub === 'config') {
    const words = splitArgs(git.args, CONFIG_OPTIONS).operands.map((arg) => arg.value);
    const operands = ['set', 'add'].includes(words[0] ?? '') ? words.slice(1) : words;
    if (/^core\.hookspath$/i.test(operands[0] ?? '') && operands.length > 1) {
      reasons.push('git config core.hooksPath replaces the git hooks.');
    }
    // Codex finds the guard at `$(git rev-parse --show-toplevel)`, which core.worktree moves.
    if (/^core\.worktree$/i.test(operands[0] ?? '') && operands.length > 1) {
      reasons.push('git config core.worktree moves the root the hooks find the guard in.');
    }
  }
  if (!HOOKED.has(git.sub)) return reasons;
  const options =
    git.sub === 'commit'
      ? COMMIT_OPTIONS
      : { short: 'oXs', long: ['--strategy', '--strategy-option', '--push-option'] };
  const split = splitArgs(git.args, options);
  const noVerify =
    hasOption(split, '--no-verify') || (git.sub === 'commit' && hasOption(split, '-n'));
  if (noVerify) {
    reasons.push(
      `git ${git.sub} --no-verify skips the git hooks. Fix what the hook reports instead.`,
    );
  }
  return reasons;
}

/**
 * Lists how one program installs without its lockfile.
 * @param inv The program.
 * @returns Reasons; empty when it follows the lockfile.
 */
function unlockedInstall(inv: Invocation): string[] {
  const words = inv.args.map((arg) => arg.value);
  /** Tells whether any of the flags is present. */
  const has = (...flags: string[]): boolean => words.some((word) => flags.includes(word));
  switch (inv.name) {
    case 'pnpm': {
      const rest = afterOptions(inv.args, PNPM_GLOBALS).map((arg) => arg.value);
      if (!['install', 'i'].includes(rest[0] ?? '')) return [];
      if (has('--lockfile-only') || (has('--frozen-lockfile') && !has('--no-frozen-lockfile'))) {
        return [];
      }
      return [
        'pnpm install without --frozen-lockfile can change the lockfile. Use pnpm install --frozen-lockfile, or pnpm add -E <package> to add one.',
      ];
    }
    case 'npm': {
      const rest = afterOptions(inv.args, { short: '', long: ['--prefix', '--workspace'] });
      const verb = rest[0]?.value ?? '';
      const packages = rest.slice(1).filter((arg) => !arg.value.startsWith('-'));
      if (!['install', 'i', 'in', 'add', 'isntall'].includes(verb) || packages.length > 0)
        return [];
      return ['npm install without a package can change the lockfile. Use npm ci.'];
    }
    case 'yarn': {
      if (has('--version', '-v', '--help', '-h')) return [];
      const rest = afterOptions(inv.args, { short: '', long: ['--cwd'] });
      const verb = rest[0]?.value;
      if (verb !== undefined && verb !== 'install') return [];
      if (has('--immutable', '--frozen-lockfile')) return [];
      return ['yarn install without --immutable can change the lockfile.'];
    }
    case 'bun': {
      if (!['install', 'i'].includes(words[0] ?? '')) return [];
      const packages = words.slice(1).filter((word) => !word.startsWith('-'));
      if (packages.length > 0 || has('--frozen-lockfile')) return [];
      return ['bun install without --frozen-lockfile can change the lockfile.'];
    }
    case 'uv': {
      const rest = afterOptions(inv.args, UV_GLOBALS);
      if (rest[0]?.value !== 'sync') return [];
      if (has('--locked') && !has('--frozen')) return [];
      return [
        'uv sync needs --locked, which checks that uv.lock matches pyproject.toml (never --frozen).',
      ];
    }
    default:
      return [];
  }
}

/** Denies skipping git hooks and installing without the lockfile. */
export const noBypass: DenyRule = {
  id: 'no-bypassing-local-gates',
  title:
    'Deny --no-verify, replaced hook paths, installs without a frozen lockfile, uv sync without --locked',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell'],
  check(call) {
    return call.programs.flatMap((inv) => [...skipsHooks(inv), ...unlockedInstall(inv)]);
  },
};
