import { describe, expect, test } from 'vitest';
import { runGuard } from '../../src/guard.ts';
import type { HostId } from '../../src/host.ts';
import type { RunOptions } from '../../src/ports.ts';
import { CORPUS, preToolInput, readVerdict, type Case } from '../src/corpus.ts';
import { fakeMachine, ran, type Handler } from '../src/fake-ports.ts';
import { hookOutput } from '../src/output.ts';

const ROOT = '/work/repo';
const HOME = '/home/dev';
const FEATURE = CORPUS.contexts['feature'] ?? {
  branch: 'x',
  gitleaks: 'clean',
  ghLogin: 'a',
  account: 'a',
};

/**
 * Builds a shell case.
 * @param input The command line.
 * @returns The case.
 */
function shell(input: string): Case {
  return { label: input, context: 'feature', tool: 'shell', input, denies: [] };
}

/**
 * Runs a shell command through the guard and returns the denying rules.
 * @param input The command line.
 * @param extra Program handlers.
 * @param files Files by absolute path.
 * @param host The host.
 * @returns Rule ids that denied it, and the reason.
 */
function deniedBy(
  input: string,
  extra: Readonly<Record<string, Handler>> = {},
  files: Readonly<Record<string, string>> = {},
  host: HostId = 'claude',
) {
  const machine = fakeMachine(FEATURE, ROOT, HOME, extra, files);
  return readVerdict(
    host,
    runGuard(['--host', host], preToolInput(host, shell(input), ROOT, HOME), machine.ports),
  );
}

describe('the account check', () => {
  test.each([
    ['is not JSON', '{oops'],
    ['is not an object', '[]'],
    ['has a github entry with no valid account', '{"github":{"account":5}}'],
  ])('denies a gh write when atelier.config.json %s', (_label, text) => {
    const verdict = deniedBy('gh pr create --fill', {}, { [`${ROOT}/atelier.config.json`]: text });
    expect(verdict.rules).toEqual(['account-and-identity']);
    expect(verdict.reason).toContain('account check cannot run');
  });

  test('is off when atelier.config.json names no github entry', () => {
    expect(
      deniedBy('gh pr create --fill', {}, { [`${ROOT}/atelier.config.json`]: '{}' }).rules,
    ).toEqual([]);
  });
});

/**
 * Builds a gitleaks fake that finds a secret only in one scan mode.
 * @param leakIn The mode that finds one: `staged`, `unstaged` or `new`.
 * @param seen Records each mode scanned.
 * @returns The handler.
 */
function gitleaksLeaking(leakIn: 'staged' | 'unstaged' | 'new', seen: string[] = []): Handler {
  return (args) => {
    const mode = args[0] === 'stdin' ? 'new' : args.includes('--staged') ? 'staged' : 'unstaged';
    seen.push(mode);
    return ran(mode === leakIn ? 1 : 0);
  };
}

describe('the commit scans', () => {
  test('scan the staged changes on every commit', () => {
    expect(deniedBy('git commit -m wip', { gitleaks: gitleaksLeaking('staged') }).rules).toEqual([
      'no-secrets-in-commits',
    ]);
  });

  test('scan the unstaged changes only when the commit stages them', () => {
    expect(deniedBy('git commit -m wip', { gitleaks: gitleaksLeaking('unstaged') }).rules).toEqual(
      [],
    );
    expect(deniedBy('git commit -am wip', { gitleaks: gitleaksLeaking('unstaged') }).rules).toEqual(
      ['no-secrets-in-commits'],
    );
    expect(
      deniedBy('git commit -m "-a fix"', { gitleaks: gitleaksLeaking('unstaged') }).rules,
    ).toEqual([]);
  });

  test('scan new files a chained git add stages, and not for git add -u', () => {
    const listing: Handler = (args) => (args[0] === 'ls-files' ? ran(0, 'new.ts\0') : undefined);
    const files = { [`${ROOT}/new.ts`]: 'const key = 1;' };
    const leak = gitleaksLeaking('new');
    expect(
      deniedBy('git add new.ts && git commit -m wip', { git: listing, gitleaks: leak }, files)
        .rules,
    ).toEqual(['no-secrets-in-commits']);
    const seen: string[] = [];
    deniedBy(
      'git add -u . && git commit -m wip',
      { git: listing, gitleaks: gitleaksLeaking('new', seen) },
      files,
    );
    expect(seen).toEqual(['staged', 'unstaged']);
  });

  test('share one deadline, and deny when it runs out', () => {
    const machine = fakeMachine(FEATURE, ROOT, HOME);
    const timeouts: number[] = [];
    const ports = {
      ...machine.ports,
      run: (program: string, args: readonly string[], options: RunOptions) => {
        if (program !== 'gitleaks') return machine.ports.run(program, args, options);
        timeouts.push(options.timeoutMs);
        machine.clock.now += 26_000;
        return ran(0);
      },
    };
    const out = runGuard(
      ['--host', 'claude'],
      preToolInput('claude', shell('git commit -am wip'), ROOT, HOME),
      ports,
    );
    const verdict = readVerdict('claude', out);
    expect(timeouts).toEqual([25_000]);
    expect(verdict.rules).toEqual(['no-secrets-in-commits']);
    expect(verdict.reason).toContain('budget for this call ran out');
  });

  test('scan the repository a git -C or cd command commits in', () => {
    const cwds: string[] = [];
    const other = '/work/other';
    const handlers: Record<string, Handler> = {
      git: (args, options) =>
        args.join(' ') === 'rev-parse --show-toplevel' && options.cwd === other
          ? ran(0, `${other}\n`)
          : undefined,
      gitleaks: (_args, options) => {
        cwds.push(options.cwd);
        return ran(0);
      },
    };
    const files = { [other]: '' };
    deniedBy('git -C ../other commit -m wip', handlers, files);
    deniedBy('cd ../other && git commit -m wip', handlers, files);
    expect(cwds).toEqual([other, other]);
  });
});

describe('recursive searches', () => {
  const env = { [`${ROOT}/.env`]: 'TOKEN=x' };

  test('deny grep -r over a folder that holds a .env file', () => {
    expect(deniedBy('grep -r API_KEY .', {}, env).rules).toEqual(['no-printing-secrets']);
  });

  test.each([
    "grep -r --exclude='.env*' API_KEY .",
    "grep -r --exclude '*.env' API_KEY .",
    "grep -r --include='*.md' API_KEY .",
    "rg --hidden -g '!.env' API_KEY .",
    'grep -r API_KEY src',
    'rg API_KEY .',
  ])('allow %s', (input) => {
    expect(deniedBy(input, {}, env).rules).toEqual([]);
  });

  test.each([
    'rg --hidden API_KEY .',
    'rg --hidden -g .env API_KEY .',
    "grep -r --include='.env' API_KEY .",
  ])('deny %s over a folder that holds a .env file', (input) => {
    expect(deniedBy(input, {}, env).rules).toEqual(['no-printing-secrets']);
  });
});

describe('reports after an edit', () => {
  /**
   * Runs a PostToolUse call for an edited file.
   * @param host The host.
   * @param file The file, relative to the root.
   * @param extra Program handlers.
   * @param files Files by absolute path.
   * @returns What the guard printed.
   */
  const edited = (
    host: HostId,
    file: string,
    extra: Readonly<Record<string, Handler>>,
    files: Readonly<Record<string, string>>,
  ) => {
    const machine = fakeMachine(FEATURE, ROOT, HOME, extra, files);
    const stdin =
      host === 'claude'
        ? {
            hook_event_name: 'PostToolUse',
            cwd: ROOT,
            tool_name: 'Edit',
            tool_input: { file_path: `${ROOT}/${file}` },
          }
        : {
            hookEventName: 'PostToolUse',
            cwd: ROOT,
            toolCall: { id: '1', name: 'edit_file', args: { Path: `${ROOT}/${file}` } },
          };
    return runGuard(['--host', host], JSON.stringify(stdin), machine.ports);
  };
  const prettier = `${ROOT}/node_modules/.bin/prettier`;
  const unformatted: Readonly<Record<string, Handler>> = {
    [prettier]: () => ran(1, '[warn] src/a.ts'),
  };

  test('report a format failure to Claude Code', () => {
    const out = edited('claude', 'src/a.ts', unformatted, { [prettier]: '' });
    expect(hookOutput(out.stdout).hookSpecificOutput?.additionalContext).toContain(
      'prettier --check --ignore-unknown src/a.ts failed',
    );
  });

  test('report nothing for a formatted file', () => {
    const out = edited('claude', 'src/a.ts', { [prettier]: () => ran(0) }, { [prettier]: '' });
    expect(out.stdout).toBe('');
  });

  test('print {} on Antigravity, which cannot show a report after a tool call', () => {
    expect(edited('antigravity', 'src/a.ts', unformatted, { [prettier]: '' }).stdout).toBe('{}\n');
  });

  test('run the workflow checker after an edit under .github', () => {
    const checker = `${ROOT}/skills/github-actions/scripts/check-workflows.mjs`;
    const out = edited(
      'claude',
      '.github/workflows/ci.yml',
      {
        [process.execPath]: (args) =>
          args[0] === checker ? ran(1, 'FAIL ci.yml: permissions') : undefined,
      },
      { [checker]: '' },
    );
    expect(hookOutput(out.stdout).hookSpecificOutput?.additionalContext).toContain(
      'FAIL ci.yml: permissions',
    );
  });
});

describe('the account and deadline checks', () => {
  test('read the login gh acts as from gh api user, not gh auth status', () => {
    const gh: Handler = (args) =>
      args.join(' ') === 'api user --jq .login' ? ran(0, 'someone-else\n') : undefined;
    expect(deniedBy('gh pr comment 3 --body ok', { gh }).rules).toEqual(['account-and-identity']);
  });

  test('share one deadline across every program a call runs', () => {
    const machine = fakeMachine(FEATURE, ROOT, HOME);
    const timeouts: Record<string, number[]> = { gitleaks: [], gh: [] };
    const ports = {
      ...machine.ports,
      run: (program: string, args: readonly string[], options: RunOptions) => {
        timeouts[program]?.push(options.timeoutMs);
        if (program === 'gitleaks') machine.clock.now += 20_000;
        return machine.ports.run(program, args, options);
      },
    };
    const input = shell('git commit -m wip && gh pr comment 3 --body ok');
    readVerdict(
      'claude',
      runGuard(['--host', 'claude'], preToolInput('claude', input, ROOT, HOME), ports),
    );
    expect(timeouts['gitleaks']).toEqual([25_000]);
    expect(timeouts['gh']).toEqual([5_000]);
  });

  test('deny when the deadline passed before a program could start', () => {
    const machine = fakeMachine(FEATURE, ROOT, HOME);
    const ports = {
      ...machine.ports,
      run: (program: string, args: readonly string[], options: RunOptions) => {
        if (program === 'gitleaks') machine.clock.now += 26_000;
        return machine.ports.run(program, args, options);
      },
    };
    const input = shell('git commit -m wip && gh pr comment 3 --body ok');
    const verdict = readVerdict(
      'claude',
      runGuard(['--host', 'claude'], preToolInput('claude', input, ROOT, HOME), ports),
    );
    expect(verdict.rules).toEqual(['account-and-identity']);
    expect(verdict.reason).toContain('budget for this call ran out before gh could run');
  });
});

test('cd - returns to the previous folder, and is unknown without one', () => {
  const cwds: string[] = [];
  const gitleaks: Handler = (_args, options) => {
    cwds.push(options.cwd);
    return ran(0);
  };
  const src = `${ROOT}/src`;
  const git: Handler = (args, options) =>
    args.join(' ') === 'rev-parse --show-toplevel' && options.cwd === src
      ? ran(0, `${ROOT}\n`)
      : undefined;
  deniedBy('cd src && ls; cd - && git commit -m wip', { gitleaks, git }, { [src]: '' });
  expect(cwds).toEqual([ROOT]);
  expect(deniedBy('cd - && git commit -m wip').rules).toEqual(['no-secrets-in-commits']);
});

describe('the account check notice at session start', () => {
  /**
   * Runs SessionStart with a config file.
   * @param config The config file's text.
   * @returns The text added to the session.
   */
  const card = (config: string): string => {
    const machine = fakeMachine(
      FEATURE,
      ROOT,
      HOME,
      {},
      { [`${ROOT}/atelier.config.json`]: config },
    );
    const out = runGuard(
      ['--host', 'claude'],
      JSON.stringify({ hook_event_name: 'SessionStart', cwd: ROOT }),
      machine.ports,
    );
    return hookOutput(out.stdout).hookSpecificOutput?.additionalContext ?? '';
  };

  test('says the check is off when the config names no github entry, such as a gitHub typo', () => {
    expect(card('{"gitHub":{"account":"corado-dev"}}')).toContain(
      'Account check off: no github.account in atelier.config.json.',
    );
  });

  test('says nothing when the config names the account', () => {
    expect(card('{"github":{"account":"corado-dev"}}')).not.toContain('Account check off');
  });
});

describe('the account check in another folder', () => {
  const other = '/work/other';
  const gh: Handler = (args, options) =>
    args.join(' ') === 'api user --jq .login'
      ? ran(0, options.cwd === other ? 'someone-else\n' : 'corado-dev\n')
      : undefined;

  test('looks up the login in the folder gh runs in', () => {
    expect(
      deniedBy(`cd ${other} && gh pr comment 3 --body ok`, { gh }, { [other]: '' }).rules,
    ).toEqual(['account-and-identity']);
  });

  test('denies a gh write from a folder a variable decides', () => {
    expect(deniedBy('cd "$REPO" && gh pr comment 3 --body ok', { gh }).rules).toEqual([
      'account-and-identity',
    ]);
  });
});

test('says an unreadable config denies gh writes, not that the check is off', () => {
  const machine = fakeMachine(
    FEATURE,
    ROOT,
    HOME,
    {},
    { [`${ROOT}/atelier.config.json`]: '{oops' },
  );
  const out = runGuard(
    ['--host', 'claude'],
    JSON.stringify({ hook_event_name: 'SessionStart', cwd: ROOT }),
    machine.ports,
  );
  const text = hookOutput(out.stdout).hookSpecificOutput?.additionalContext ?? '';
  expect(text).toContain(
    'atelier.config.json cannot be read as a JSON object, so every gh write is denied.',
  );
  expect(text).not.toContain('Account check off');
});

test('says why a format check after an edit did not finish', () => {
  const prettier = `${ROOT}/node_modules/.bin/prettier`;
  const machine = fakeMachine(
    FEATURE,
    ROOT,
    HOME,
    {
      [prettier]: () => ({
        status: null,
        stdout: '',
        stderr: '',
        error: 'spawnSync prettier ETIMEDOUT',
      }),
    },
    { [prettier]: '' },
  );
  const stdin = JSON.stringify({
    hook_event_name: 'PostToolUse',
    cwd: ROOT,
    tool_name: 'Edit',
    tool_input: { file_path: `${ROOT}/src/a.ts` },
  });
  const text =
    hookOutput(runGuard(['--host', 'claude'], stdin, machine.ports).stdout).hookSpecificOutput
      ?.additionalContext ?? '';
  expect(text).toContain('did not finish: spawnSync prettier ETIMEDOUT');
});
