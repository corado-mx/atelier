// Account and identity: gh acts only as the account the repository names, and nothing switches
// accounts or injects a token.

import { join } from 'node:path';
import { GH_API_OPTIONS, ghApiWrites, ghCall, type GhCall } from '../git.ts';
import { hasOption, splitArgs } from '../shell/options.ts';
import { isRecord } from '../host.ts';
import { GuardError, mustRun } from '../ports.ts';
import type { Context, DenyRule, SessionRule } from './types.ts';
import { programFolders } from './where.ts';

/** Variables that point gh at another account. */
const ACCOUNT_VARIABLES = [
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
  'GH_CONFIG_DIR',
];

/**
 * gh subcommands that only read, by group. Anything else, including a group or subcommand gh adds
 * later, counts as a write.
 */
const READS: Readonly<Record<string, readonly string[]>> = {
  pr: ['list', 'view', 'diff', 'checks', 'status'],
  issue: ['list', 'view', 'status'],
  repo: ['view', 'list', 'clone'],
  release: ['list', 'view', 'download'],
  run: ['list', 'view', 'watch', 'download'],
  workflow: ['list', 'view'],
  gist: ['list', 'view', 'clone'],
  label: ['list'],
  secret: ['list'],
  variable: ['list', 'get'],
  cache: ['list'],
  ruleset: ['list', 'view', 'check'],
  project: ['list', 'view', 'field-list', 'item-list'],
  org: ['list'],
  search: ['repos', 'issues', 'prs', 'code', 'commits'],
  codespace: ['list', 'view'],
  attestation: ['verify', 'download'],
};

/** gh groups that change only local settings, never GitHub. */
const LOCAL = new Set([
  '',
  'alias',
  'config',
  'extension',
  'completion',
  'help',
  'version',
  'browse',
  'status',
]);

/** Time limit for reading the active gh account, in milliseconds. */
const GH_TIMEOUT_MS = 10_000;

/**
 * Tells whether a gh command may write to GitHub. A GraphQL query read from a file or stdin
 * counts as a write, because its text is not on the command line.
 * @param gh The gh command.
 * @returns True when it may write.
 */
function writes(gh: GhCall): boolean {
  if (gh.group === 'api') {
    if (ghApiWrites(gh)) return true;
    const split = splitArgs(gh.args, GH_API_OPTIONS);
    const fromFile =
      hasOption(split, '--input') ||
      split.options.some(
        (option) =>
          ['-F', '--field'].includes(option.name) && /^query=@/.test(option.value?.value ?? ''),
      );
    return gh.sub === 'graphql' && fromFile;
  }
  if (LOCAL.has(gh.group)) return false;
  return !(READS[gh.group]?.includes(gh.sub) ?? false);
}

/**
 * Reads the account `atelier.config.json` names.
 * @param ctx What the rule can read.
 * @returns The login, or undefined when there is no config file or it names no account.
 * @throws {GuardError} When the file exists but cannot be read as a config, so the check
 *   cannot be turned off by breaking the file.
 */
function expectedAccount(ctx: Context): string | undefined {
  const root = ctx.repo.root();
  if (root === undefined || !ctx.ports.exists(join(root, 'atelier.config.json'))) return undefined;
  const config = ctx.repo.readRootJson('atelier.config.json');
  if (!isRecord(config)) {
    throw new GuardError(
      'atelier.config.json is not a JSON object, so the account check cannot run',
    );
  }
  const github = config['github'];
  if (github === undefined) return undefined;
  const account = isRecord(github) ? github['account'] : undefined;
  if (typeof account !== 'string' || !/^[A-Za-z0-9-]+$/.test(account)) {
    throw new GuardError(
      'atelier.config.json has no valid github.account, so the account check cannot run',
    );
  }
  return account;
}

/**
 * Reads the account gh acts as from the session folder, by asking GitHub. `gh auth status` can
 * name another account than the one a folder-based gh wrapper uses.
 * @param ctx What the rule can read.
 * @param folder The folder the gh command runs in, or undefined when a variable decides it.
 * @returns The active login.
 * @throws {GuardError} When gh cannot run or reports no active account.
 */
function activeAccount(ctx: Context, folder: string | undefined): string {
  if (folder === undefined) {
    throw new GuardError(
      'the folder this gh command runs in is not readable from the command, so its account is unknown',
    );
  }
  // A folder that does not exist leaves the shell where it was (`cd x; gh ...`).
  const cwd = ctx.ports.exists(folder) ? folder : ctx.cwd;
  const result = mustRun(ctx.ports, 'gh', ['api', 'user', '--jq', '.login'], {
    cwd,
    timeoutMs: GH_TIMEOUT_MS,
  });
  const login = result.stdout.trim();
  if (result.status !== 0 || !/^[A-Za-z0-9-]+$/.test(login)) {
    throw new GuardError('gh api user did not name the account gh acts as');
  }
  return login;
}

/** Denies gh auth changes, injected tokens, and gh writes as the wrong account. */
export const accountIdentity: DenyRule = {
  id: 'account-and-identity',
  title: 'Deny gh auth changes, GH_TOKEN or GH_CONFIG_DIR, and gh writes as the wrong account',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell'],
  check(call, ctx) {
    const reasons: string[] = [];
    const folders = programFolders(call.programs, ctx.cwd, ctx.ports.env['HOME']);
    for (const [index, inv] of call.programs.entries()) {
      const injected = ACCOUNT_VARIABLES.filter(
        (name) =>
          inv.env.has(name) ||
          (inv.name === 'export' && inv.args.some((arg) => arg.value.startsWith(`${name}=`))),
      );
      for (const name of injected) {
        reasons.push(
          `Setting ${name} switches the GitHub account. Use the account gh already has for this folder.`,
        );
      }
      const gh = ghCall(inv);
      if (gh === undefined) continue;
      if (gh.group === 'auth') {
        const plainStatus =
          gh.sub === 'status' && !gh.args.some((arg) => ['-t', '--show-token'].includes(arg.value));
        if (!plainStatus) {
          reasons.push(
            `gh auth ${gh.sub} changes or prints the GitHub login. Only gh auth status is allowed; ask a person to change accounts.`,
          );
        }
        continue;
      }
      if (!writes(gh)) continue;
      const expected = expectedAccount(ctx);
      if (expected === undefined) continue;
      const active = activeAccount(ctx, folders[index]);
      if (active.toLowerCase() !== expected.toLowerCase()) {
        reasons.push(
          `gh would act as ${active}, but atelier.config.json names ${expected}. Stop and ask a person; never switch accounts.`,
        );
      }
    }
    return reasons;
  },
};

/**
 * Says at session start when `atelier.config.json` exists but names no `github.account`, so a
 * typo such as `gitHub` does not turn the account check off unseen.
 */
export const accountNotice: SessionRule = {
  id: 'account-check-notice',
  title: 'Say at session start when atelier.config.json turns the account check off',
  profile: 'core',
  event: 'SessionStart',
  context(ctx) {
    let root: string | undefined;
    try {
      root = ctx.repo.root();
    } catch {
      return undefined;
    }
    if (root === undefined || !ctx.ports.exists(join(root, 'atelier.config.json')))
      return undefined;
    const config = ctx.repo.readRootJson('atelier.config.json');
    if (!isRecord(config)) {
      return 'atelier.config.json cannot be read as a JSON object, so every gh write is denied. Fix the file.';
    }
    if (config['github'] !== undefined) return undefined;
    return 'Account check off: no github.account in atelier.config.json.';
  },
};
