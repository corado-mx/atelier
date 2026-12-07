// Protect the default branch, and require a ticket id in every branch an agent pushes or opens
// a pull request from.

import { GH_API_OPTIONS, ghApiWrites, ghCall, gitCall, pushPlan } from '../git.ts';
import type { GhCall, PushPlan } from '../git.ts';
import { hasOption, optionValue, splitArgs, type SplitArgs } from '../shell/options.ts';
import type { Context, DenyRule } from './types.ts';

/** A branch name that starts with a ticket id; the same pattern `check-repo.mjs` uses. */
const TICKET_BRANCH = /^[A-Za-z]+-\d+(?:[-/][A-Za-z0-9._/-]*)?$/;

/** Bot branches exempt from the ticket-id rule. */
const BOT_BRANCH = /^(?:renovate\/.*|changeset-release\/.*)$/;

/** `gh api` endpoints that write refs or merge. */
const REF_ENDPOINT = /(?:^|\/)git\/refs?(?:\/|$)|\/merges\/?$|\/branches\/[^/]+\/rename\/?$/;

/** `gh pr merge` options that take a value. */
const PR_MERGE_OPTIONS = {
  short: 'RbtFA',
  long: ['--repo', '--body', '--subject', '--body-file', '--author-email', '--match-head-commit'],
};

/** `gh pr create` options that take a value. */
const PR_CREATE_OPTIONS = {
  short: 'HBtbFRlmaprT',
  long: [
    '--head',
    '--base',
    '--title',
    '--body',
    '--body-file',
    '--repo',
    '--label',
    '--milestone',
    '--assignee',
    '--project',
    '--reviewer',
    '--template',
  ],
};

/** GraphQL mutations that move or create refs, or commit to a branch. */
const REF_MUTATIONS = /\b(?:updateRefs?|createRef|deleteRef|mergeBranch|createCommitOnBranch)\b/;

/** The REST contents endpoint, which commits a file change to a branch. */
const CONTENTS_ENDPOINT = /^\/?repos\/[^/]+\/[^/]+\/contents\//;

/**
 * Tells whether a boolean flag is on: `--admin`, `--admin=true` or `--admin=1`.
 * @param split Split arguments.
 * @param name The flag.
 * @returns True when it is on.
 */
function flagOn(split: SplitArgs, name: string): boolean {
  const option = split.options.findLast((candidate) => candidate.name === name);
  if (option === undefined) return false;
  return option.value === undefined || !['false', '0'].includes(option.value.value.toLowerCase());
}

/**
 * Lists why a `gh api` call writes to the default branch without a `git/refs` path: a GraphQL
 * mutation that moves refs or commits, or a contents write with no other branch named.
 * @param gh The `gh api` call.
 * @param ctx What the rule can read.
 * @returns Reasons; empty when it does not.
 */
function apiBranchWrites(gh: GhCall, ctx: Context): string[] {
  const split = splitArgs(gh.args, GH_API_OPTIONS);
  const fields = split.options
    .filter((option) => ['-f', '-F', '--field', '--raw-field'].includes(option.name))
    .map((option) => option.value?.value ?? '');
  if (gh.sub === 'graphql') {
    const mutation = fields.find(
      (field) => /\bmutation\b/.test(field) && REF_MUTATIONS.test(field),
    );
    return mutation === undefined
      ? []
      : [
          'This GraphQL mutation moves a ref or commits to a branch. Push a ticket branch and open a pull request.',
        ];
  }
  const method = (optionValue(split, '-X', '--method')?.value ?? '').toUpperCase();
  if (!CONTENTS_ENDPOINT.test(gh.sub) || !['PUT', 'DELETE'].includes(method)) return [];
  const branch = fields.findLast((field) => field.startsWith('branch='))?.slice('branch='.length);
  if (branch !== undefined && branch !== '' && !ctx.repo.protectedBranches().has(branch)) return [];
  return [
    `gh api ${method} ${gh.sub} commits to the default branch. Name a ticket branch with -f branch=<name>.`,
  ];
}

/** A branch a push writes, resolved against the repository. */
interface Destination {
  /** The branch name, or undefined when it cannot be known before the push runs. */
  readonly branch: string | undefined;
  /** True when the push deletes it. */
  readonly deletes: boolean;
}

/**
 * Lists the branches a push writes. Tags and other refs are left out.
 * @param plan The push.
 * @param ctx What the rule can read.
 * @returns The branches.
 */
function destinations(plan: PushPlan, ctx: Context): Destination[] {
  if (plan.bare) return [{ branch: ctx.repo.pushBranch(), deletes: false }];
  return plan.targets.flatMap((target): Destination[] => {
    if (target.kind === 'other') return [];
    if (target.kind === 'branch') return [{ branch: target.branch, deletes: target.deletes }];
    if (target.kind === 'head')
      return [{ branch: ctx.repo.currentBranch(), deletes: target.deletes }];
    return [{ branch: undefined, deletes: target.deletes }];
  });
}

/** Denies pushes that reach the default branch, blind force pushes, admin merges and ref writes. */
export const protectDefaultBranch: DenyRule = {
  id: 'protect-default-branch',
  title: 'Deny pushes to the default branch, force pushes without a lease, and admin merges',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell'],
  check(call, ctx) {
    const reasons: string[] = [];
    for (const inv of call.programs) {
      const git = gitCall(inv);
      if (git?.sub === 'push') {
        const plan = pushPlan(git.args);
        if (plan.dryRun) continue;
        if (plan.blindForce) {
          reasons.push(
            'A force push needs --force-with-lease, so it cannot drop commits it has not seen.',
          );
        }
        if (plan.everyBranch) {
          reasons.push(
            '--mirror, --all and --branches push the default branch too. Push one ticket branch.',
          );
          continue;
        }
        const protectedNames = ctx.repo.protectedBranches();
        for (const dest of destinations(plan, ctx)) {
          if (dest.branch === undefined) {
            reasons.push(
              'The push destination is not readable from the command (a variable, HEAD while detached, or no branch). Write the branch name out.',
            );
          } else if (protectedNames.has(dest.branch)) {
            reasons.push(
              `This push ${dest.deletes ? 'deletes' : 'writes'} ${dest.branch}, the default branch. Push a ticket branch and open a pull request.`,
            );
          }
        }
      }
      const gh = ghCall(inv);
      if (
        gh?.group === 'pr' &&
        gh.sub === 'merge' &&
        flagOn(splitArgs(gh.args, PR_MERGE_OPTIONS), '--admin')
      ) {
        reasons.push(
          'gh pr merge --admin skips branch protection. Merge only when the checks pass.',
        );
      }
      if (gh?.group === 'api') reasons.push(...apiBranchWrites(gh, ctx));
      if (gh?.group === 'api' && REF_ENDPOINT.test(gh.sub) && ghApiWrites(gh)) {
        reasons.push(
          `gh api ${gh.sub} writes git refs. Push a ticket branch and open a pull request.`,
        );
      }
    }
    return reasons;
  },
};

/**
 * Checks one branch name against the ticket-id rule.
 * @param branch The branch.
 * @param ctx What the rule can read.
 * @returns A reason, or undefined when the name passes.
 */
function ticketRefusal(branch: string, ctx: Context): string | undefined {
  if (TICKET_BRANCH.test(branch) || BOT_BRANCH.test(branch)) return undefined;
  if (ctx.repo.protectedBranches().has(branch)) return undefined;
  return `Branch "${branch}" does not start with a ticket id. Name it like cor-123-short-name.`;
}

/** Denies pushes and pull requests from branches without a ticket id. */
export const ticketBranch: DenyRule = {
  id: 'ticket-id-in-branch',
  title: 'Deny git push and gh pr create when the branch does not start with a ticket id',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell'],
  check(call, ctx) {
    const reasons: string[] = [];
    for (const inv of call.programs) {
      const git = gitCall(inv);
      if (git?.sub === 'push') {
        const plan = pushPlan(git.args);
        if (plan.dryRun || plan.everyBranch) continue;
        for (const dest of destinations(plan, ctx)) {
          if (dest.deletes || dest.branch === undefined) continue;
          const reason = ticketRefusal(dest.branch, ctx);
          if (reason !== undefined) reasons.push(reason);
        }
      }
      const gh = ghCall(inv);
      if (gh?.group === 'pr' && gh.sub === 'create') {
        const split = splitArgs(gh.args, PR_CREATE_OPTIONS);
        const head = optionValue(split, '-H', '--head')?.value;
        const branch = head === undefined ? ctx.repo.currentBranch() : head.replace(/^[^:]*:/, '');
        if (branch === undefined || hasOption(split, '--dry-run')) continue;
        const reason = ticketRefusal(branch, ctx);
        if (reason !== undefined) reasons.push(reason);
      }
    }
    return reasons;
  },
};
