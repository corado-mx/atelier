import { describe, expect, test } from 'vitest';
import { runGuard } from '../../src/guard.ts';
import { HOST_IDS, type HostId } from '../../src/host.ts';
import { RULE_CARD } from '../../src/rules/rule-card.ts';
import { RULES } from '../../src/rules/table.ts';
import type { Rule } from '../../src/rules/types.ts';
import { CORPUS, preToolInput, readVerdict, type Case } from '../src/corpus.ts';
import { fakeMachine, ran } from '../src/fake-ports.ts';
import { hookOutput, inputRecord } from '../src/output.ts';

const ROOT = '/work/repo';
const HOME = '/home/dev';
const FEATURE = CORPUS.contexts['feature'] ?? {
  branch: 'x',
  gitleaks: 'clean',
  ghLogin: 'a',
  account: 'a',
};
const LS: Case = { label: 'ls', context: 'feature', tool: 'shell', input: 'ls', denies: [] };
const PUSH: Case = { ...LS, input: 'git push origin cor-7-login' };

/**
 * Runs a tool call and reads the host's verdict.
 * @param host The host.
 * @param stdin Hook input.
 * @param rules The rule table.
 * @param machine The fake machine.
 * @returns The verdict.
 */
function verdict(
  host: HostId,
  stdin: string,
  rules: readonly Rule[] = RULES,
  machine = fakeMachine(FEATURE, ROOT, HOME),
) {
  return readVerdict(host, runGuard(['--host', host], stdin, machine.ports, rules));
}

describe.each(HOST_IDS)('on %s, a tool call is denied when', (host) => {
  test('a rule throws', () => {
    const crashing: Rule = {
      id: 'crashing-rule',
      title: 'throws',
      profile: 'core',
      event: 'PreToolUse',
      tools: ['shell'],
      check() {
        throw new Error('boom');
      },
    };
    const result = verdict(host, preToolInput(host, LS, ROOT, HOME), [crashing]);
    expect(result.denied).toBe(true);
    expect(result.reason).toContain('boom');
  });

  test('git cannot run', () => {
    const machine = fakeMachine(FEATURE, ROOT, HOME, {
      git: () => ({ status: null, stdout: '', stderr: '', error: 'spawnSync git ENOENT' }),
    });
    expect(verdict(host, preToolInput(host, PUSH, ROOT, HOME), RULES, machine).denied).toBe(true);
  });

  test('the input is not JSON', () => {
    expect(verdict(host, '{not json').denied).toBe(true);
  });

  test('the input names no tool', () => {
    const stdin = inputRecord(preToolInput(host, LS, ROOT, HOME));
    const call = host === 'claude' ? stdin : (stdin['toolCall'] as Record<string, unknown>);
    Reflect.deleteProperty(call, host === 'claude' ? 'tool_name' : 'name');
    expect(verdict(host, JSON.stringify(stdin)).denied).toBe(true);
  });

  test('a shell call has no command', () => {
    const stdin = inputRecord(preToolInput(host, LS, ROOT, HOME));
    const call = host === 'claude' ? stdin : (stdin['toolCall'] as Record<string, unknown>);
    call[host === 'claude' ? 'tool_input' : 'args'] = {};
    expect(verdict(host, JSON.stringify(stdin)).denied).toBe(true);
  });

  test('the input has no cwd', () => {
    const stdin = inputRecord(preToolInput(host, LS, ROOT, HOME));
    delete stdin['cwd'];
    expect(verdict(host, JSON.stringify(stdin)).denied).toBe(true);
  });
});

test('a guard started without --host denies in a form both hosts block on', () => {
  const machine = fakeMachine(FEATURE, ROOT, HOME);
  const out = runGuard([], preToolInput('claude', LS, ROOT, HOME), machine.ports);
  expect(hookOutput(out.stdout)).toMatchObject({ decision: 'deny' });
  expect(out.exitCode).toBe(0);
});

describe('profiles', () => {
  const platformRule: Rule = {
    id: 'platform-only',
    title: 'denies everything',
    profile: 'platform',
    event: 'PreToolUse',
    tools: ['shell'],
    check: () => ['platform rule'],
  };

  test('a profile rule stays off when the lock names no profile', () => {
    expect(verdict('claude', preToolInput('claude', LS, ROOT, HOME), [platformRule]).denied).toBe(
      false,
    );
  });

  test('a profile rule runs when the lock names its profile', () => {
    const machine = fakeMachine(
      FEATURE,
      ROOT,
      HOME,
      {},
      {
        [`${ROOT}/atelier.lock.json`]: JSON.stringify({ profile: 'platform' }),
      },
    );
    const result = verdict(
      'claude',
      preToolInput('claude', LS, ROOT, HOME),
      [platformRule],
      machine,
    );
    expect(result.rules).toEqual(['platform-only']);
  });
});

/**
 * Builds a hook input for an event other than a tool call.
 * @param host The host.
 * @param event The event.
 * @param extra More fields.
 * @returns The stdin JSON.
 */
function eventInput(host: HostId, event: string, extra: Record<string, unknown> = {}): string {
  const key = host === 'claude' ? 'hook_event_name' : 'hookEventName';
  return JSON.stringify({ [key]: event, cwd: ROOT, ...extra });
}

describe('the rule card', () => {
  test('stays under 2 KB', () => {
    expect(Buffer.byteLength(RULE_CARD)).toBeLessThan(2048);
  });

  test('adds the pinned install command when the lock exists but the kit is missing', () => {
    const machine = fakeMachine(
      FEATURE,
      ROOT,
      HOME,
      {},
      {
        [`${ROOT}/atelier.lock.json`]: JSON.stringify({ version: '0.3.1' }),
      },
    );
    const out = runGuard(['--host', 'claude'], eventInput('claude', 'SessionStart'), machine.ports);
    const text = hookOutput(out.stdout).hookSpecificOutput?.additionalContext ?? '';
    expect(text).toContain(RULE_CARD);
    expect(text).toContain('npx @corado-mx/atelier@0.3.1 install');
  });

  test('adds no install command where the kit is installed', () => {
    const machine = fakeMachine(
      FEATURE,
      ROOT,
      HOME,
      {},
      {
        [`${ROOT}/atelier.lock.json`]: JSON.stringify({ version: '0.3.1' }),
        [`${ROOT}/.agents/plugins/atelier`]: '',
      },
    );
    const out = runGuard(
      ['--host', 'antigravity'],
      eventInput('antigravity', 'SessionStart'),
      machine.ports,
    );
    expect(hookOutput(out.stdout).injectSteps?.[0]?.systemMessage.systemMessage).toBe(RULE_CARD);
  });
});

describe.each(HOST_IDS)('on %s, when git cannot run', (host) => {
  const noGit = () =>
    fakeMachine(FEATURE, ROOT, HOME, {
      git: () => ({ status: null, stdout: '', stderr: '', error: 'spawnSync git ENOENT' }),
    });

  test('a command that needs no git is allowed', () => {
    expect(verdict(host, preToolInput(host, LS, ROOT, HOME), RULES, noGit()).denied).toBe(false);
  });

  test('the session still gets the rule card', () => {
    const out = runGuard(['--host', host], eventInput(host, 'SessionStart'), noGit().ports);
    const data = hookOutput(out.stdout);
    const text =
      host === 'claude'
        ? data.hookSpecificOutput?.additionalContext
        : data.injectSteps?.[0]?.systemMessage.systemMessage;
    expect(text).toBe(RULE_CARD);
  });
});

describe('PowerShell the POSIX reader cannot split', () => {
  /**
   * Builds a Claude Code PowerShell call.
   * @param command The command.
   * @returns The stdin JSON.
   */
  const powershell = (command: string): string =>
    JSON.stringify({
      hook_event_name: 'PreToolUse',
      cwd: ROOT,
      tool_name: 'PowerShell',
      tool_input: { command },
    });

  test('passes when it cannot run git or gh', () => {
    expect(verdict('claude', powershell('Write-Host "tab:`t"')).denied).toBe(false);
  });

  test('is denied when it names git', () => {
    expect(verdict('claude', powershell('git push origin main; Write-Host "`t"')).rules).toEqual([
      'unreadable-command',
    ]);
  });
});

test('a bare push reads @{push} through a remote whose name holds a slash', () => {
  const machine = fakeMachine(FEATURE, ROOT, HOME, {
    git: (args) => {
      const line = args.join(' ');
      if (line === 'rev-parse --symbolic-full-name @{push}')
        return ran(0, 'refs/remotes/my/fork/main\n');
      if (line === 'rev-parse --abbrev-ref --symbolic-full-name @{push}')
        return ran(0, 'my/fork/main\n');
      if (line === 'remote') return ran(0, 'origin\nmy/fork\n');
      return undefined;
    },
  });
  const push: Case = { ...LS, input: 'git push' };
  expect(verdict('claude', preToolInput('claude', push, ROOT, HOME), RULES, machine).rules).toEqual(
    ['protect-default-branch'],
  );
});

test('an unreadable lock file still adds the install command', () => {
  const machine = fakeMachine(
    FEATURE,
    ROOT,
    HOME,
    {},
    { [`${ROOT}/atelier.lock.json`]: '{not json' },
  );
  const out = runGuard(['--host', 'claude'], eventInput('claude', 'SessionStart'), machine.ports);
  expect(hookOutput(out.stdout).hookSpecificOutput?.additionalContext).toContain(
    'npx @corado-mx/atelier@<version> install',
  );
});

test('reports stop rule lines as the rule wrote them, with its id', () => {
  const reporting: Rule = {
    id: 'reporting-rule',
    title: 'reports',
    profile: 'core',
    event: 'Stop',
    check: () => ({ block: [], report: ['lint could not run'] }),
  };
  const machine = fakeMachine(FEATURE, ROOT, HOME);
  const out = runGuard(['--host', 'claude'], eventInput('claude', 'Stop'), machine.ports, [
    reporting,
  ]);
  expect(out.stdout).toBe('{"systemMessage":"[reporting-rule] lint could not run"}\n');
});
