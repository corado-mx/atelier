import { describe, expect, test } from 'vitest';
import { ghApiWrites, ghCall, gitCall, pushPlan } from '../../src/git.ts';
import { invocations } from '../../src/shell/unwrap.ts';

/**
 * Reads the first program of a command line as git.
 * @param source A command line.
 * @returns The git call.
 */
function git(source: string) {
  const [inv] = invocations(source);
  if (inv === undefined) throw new Error(`no program in ${source}`);
  const call = gitCall(inv);
  if (call === undefined) throw new Error(`not a git call: ${source}`);
  return call;
}

/**
 * Reads the first program of a command line as gh.
 * @param source A command line.
 * @returns The gh call.
 */
function gh(source: string) {
  const [inv] = invocations(source);
  if (inv === undefined) throw new Error(`no program in ${source}`);
  const call = ghCall(inv);
  if (call === undefined) throw new Error(`not a gh call: ${source}`);
  return call;
}

describe('gitCall', () => {
  test.each([
    ['git --attr-source HEAD push origin main', 'push'],
    ['git --exec-path=/usr/lib/git-core push origin main', 'push'],
    ['git --exec-path push', 'push'],
  ])('%s reads subcommand %s', (source, sub) => {
    expect(git(source).sub).toBe(sub);
  });

  test('skips global options to find the subcommand', () => {
    const call = git('git -C ../other -c core.hooksPath=/dev/null --no-pager push origin main');
    expect(call.sub).toBe('push');
    expect(call.configs).toEqual(['core.hooksPath=/dev/null']);
    expect(call.args.map((arg) => arg.value)).toEqual(['origin', 'main']);
  });
});

describe('pushPlan', () => {
  test.each([
    ['origin main', 'branch', 'main', false],
    ['origin HEAD:main', 'branch', 'main', false],
    ['origin HEAD:refs/heads/main', 'branch', 'main', false],
    ['origin HEAD', 'head', undefined, false],
    ['origin :main', 'branch', 'main', true],
    ['origin --delete main', 'branch', 'main', true],
    ['origin refs/tags/v1.0.0', 'other', undefined, false],
    ['origin "$BRANCH"', 'unknown', undefined, false],
    ['origin $(git branch --show-current)', 'head', undefined, false],
    ['origin "$(git rev-parse --abbrev-ref HEAD)"', 'head', undefined, false],
    ['origin "$(git branch --show-current)-copy"', 'unknown', undefined, false],
  ])('git push %s writes a %s target', (args, kind, branch, deletes) => {
    const [target] = pushPlan(git(`git push ${args}`).args).targets;
    expect(target).toMatchObject({ kind, branch, deletes });
  });

  test.each([
    ['-f origin x', true],
    ['--force origin x', true],
    ['origin +x', true],
    ['-uf origin x', true],
    ['--force-with-lease origin x', false],
    ['--force-with-lease=x origin +x', true],
    ['--force-with-lease=feature origin +main', true],
    ['--force-with-lease -f origin x', true],
    ['--force-with-lease --no-force-with-lease origin x', false],
    ['origin x', false],
  ])('git push %s is a blind force push: %s', (args, blind) => {
    expect(pushPlan(git(`git push ${args}`).args).blindForce).toBe(blind);
  });

  test('reads the flags that change what a push writes', () => {
    expect(pushPlan(git('git push').args).bare).toBe(true);
    expect(pushPlan(git('git push --tags').args).bare).toBe(false);
    expect(pushPlan(git('git push --mirror').args).everyBranch).toBe(true);
    expect(pushPlan(git('git push -n origin main').args).dryRun).toBe(true);
  });

  test.each(['origin :', 'origin +:'])('git push %s pushes every matching branch', (args) => {
    const plan = pushPlan(git(`git push ${args}`).args);
    expect(plan.everyBranch).toBe(true);
    expect(plan.targets).toEqual([]);
  });
});

describe('gh', () => {
  test('reads the group and subcommand', () => {
    expect(gh('gh pr merge 12 --admin')).toMatchObject({ group: 'pr', sub: 'merge' });
  });

  test.each([
    'gh pr -R corado-mx/atelier merge 5 --admin',
    'gh pr --repo corado-mx/atelier merge 5 --admin',
    'gh pr --repo=corado-mx/atelier merge 5 --admin',
  ])('reads the subcommand after group options: %s', (source) => {
    const call = gh(source);
    expect(call.sub).toBe('merge');
    expect(call.args.map((arg) => arg.value)).toContain('--admin');
  });

  test('reads the gh api endpoint after its options', () => {
    expect(gh('gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=1').sub).toBe(
      'repos/o/r/git/refs/heads/main',
    );
  });

  test.each([
    ['gh api repos/o/r/pulls', false],
    ['gh api -X GET repos/o/r/pulls -f state=open', false],
    ['gh api repos/o/r/issues/1/comments -f body=x', true],
    ['gh api --method=DELETE repos/o/r/git/refs/heads/x', true],
    ["gh api graphql -f query='query { viewer { login } }'", false],
    ["gh api graphql -f query='mutation { addStar }'", true],
  ])('%s writes: %s', (source, writes) => {
    expect(ghApiWrites(gh(source))).toBe(writes);
  });
});
