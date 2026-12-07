import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { HOST_IDS, HOST_TOOLS, patchPaths, readEvent, render, TOOL_KINDS } from '../../src/host.ts';
import { guardFileKind, holdsGuardFiles } from '../../src/paths.ts';
import {
  antigravityHooks,
  claudeHooks,
  CODEX_GUARD_COMMAND,
  codexHooks,
  MIN_CLAUDE_CODE_VERSION,
  REGISTRATION_FILES,
} from '../../src/registrations.ts';
import { DOCUMENTED_TOOLS, RETIRED_TOOLS } from '../src/documented-tools.ts';
import { hookOutput } from '../src/output.ts';

describe('the per-host tool map', () => {
  test.each(HOST_IDS)('names only tools %s documents', (host) => {
    const documented: readonly string[] = DOCUMENTED_TOOLS[host];
    for (const kind of TOOL_KINDS) {
      for (const name of HOST_TOOLS[host][kind])
        expect(documented, `${host} ${kind}`).toContain(name);
    }
  });

  test('uses no retired Antigravity tool name', () => {
    const names = TOOL_KINDS.flatMap((kind) => HOST_TOOLS.antigravity[kind]);
    for (const name of RETIRED_TOOLS) expect(names).not.toContain(name);
  });

  test('gives each tool name one kind', () => {
    for (const host of HOST_IDS) {
      const names = TOOL_KINDS.flatMap((kind) => HOST_TOOLS[host][kind]);
      expect(new Set(names).size).toBe(names.length);
    }
  });
});

describe('Claude Code registrations', () => {
  const hooks = claudeHooks('${CLAUDE_PROJECT_DIR}/.atelier/guard.mjs').hooks;

  test('block the call when a PreToolUse guard fails', () => {
    const handlers = (hooks.PreToolUse ?? []).flatMap((group) => group.hooks);
    expect(handlers.length).toBeGreaterThan(0);
    for (const handler of handlers) expect(handler.onFailure).toBe('block');
  });

  test('run the guard in exec form with the host named', () => {
    for (const groups of Object.values(hooks)) {
      for (const handler of groups.flatMap((group) => group.hooks)) {
        expect(handler.command).toBe('node');
        expect(handler.args).toEqual([
          '${CLAUDE_PROJECT_DIR}/.atelier/guard.mjs',
          '--host',
          'claude',
        ]);
      }
    }
  });

  test('match only names from the tool map', () => {
    const known = new Set(TOOL_KINDS.flatMap((kind) => HOST_TOOLS.claude[kind]));
    for (const event of ['PreToolUse', 'PostToolUse'] as const) {
      for (const group of hooks[event] ?? []) {
        for (const name of (group.matcher ?? '').split('|'))
          expect(known.has(name), name).toBe(true);
      }
    }
  });
});

describe('Antigravity registrations', () => {
  const events = antigravityHooks('.atelier/guard.mjs')['atelier-guard'] ?? {};

  test('use the host flag on every handler', () => {
    const text = JSON.stringify(events);
    expect(text.match(/--host antigravity/g)?.length).toBe(Object.keys(events).length);
  });

  test('register no PostToolUse hook, which cannot report on Antigravity', () => {
    expect(events.PostToolUse).toBeUndefined();
  });

  test('match only names from the tool map', () => {
    const known = new Set(TOOL_KINDS.flatMap((kind) => HOST_TOOLS.antigravity[kind]));
    for (const group of events.PreToolUse ?? []) {
      expect('matcher' in group).toBe(true);
      if ('matcher' in group) {
        for (const name of group.matcher.split('|')) expect(known.has(name), name).toBe(true);
      }
    }
  });
});

test('the build writes one file per registration shape', () => {
  expect(Object.keys(REGISTRATION_FILES).sort()).toEqual([
    'antigravity-plugin.hooks.json',
    'antigravity-workspace.hooks.json',
    'claude-plugin.hooks.json',
    'claude-settings.json',
    'codex-hooks.json',
  ]);
});

describe('host formats', () => {
  test('reads relative Antigravity paths against the session folder', () => {
    const event = readEvent('antigravity', {
      hookEventName: 'PreToolUse',
      cwd: '/work/repo',
      toolCall: { id: '1', name: 'read_file', args: { Path: '.env' } },
    });
    expect(event.event === 'PreToolUse' && event.tool?.paths).toEqual(['/work/repo/.env']);
  });

  test('renders a pass on Claude Code as no output, so the normal permission flow runs', () => {
    expect(render('claude', 'PreToolUse', { type: 'pass' })).toEqual({
      stdout: '',
      stderr: '',
      exitCode: 0,
    });
  });

  test('renders a blocked stop in each host format', () => {
    expect(
      hookOutput(render('claude', 'Stop', { type: 'block-stop', reason: 'r' }).stdout),
    ).toEqual({
      decision: 'block',
      reason: 'r',
    });
    expect(
      hookOutput(render('antigravity', 'Stop', { type: 'block-stop', reason: 'r' }).stdout),
    ).toEqual({
      decision: 'continue',
      reason: 'r',
    });
  });

  test('renders session context in each host format', () => {
    expect(
      hookOutput(render('claude', 'SessionStart', { type: 'context', text: 't' }).stdout),
    ).toEqual({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 't' },
    });
    expect(
      hookOutput(render('antigravity', 'SessionStart', { type: 'context', text: 't' }).stdout),
    ).toEqual({
      injectSteps: [{ systemMessage: { systemMessage: 't' } }],
    });
  });
});

test('agrees with the agent tool map in author-kit-item for every action both cover', () => {
  const path = join(
    import.meta.dirname,
    '../../../../skills/author-kit-item/references/host-tools.json',
  );
  const agentTools = JSON.parse(readFileSync(path, 'utf8')) as {
    actions: Record<string, Record<'claude-code' | 'antigravity', string | null>>;
  };
  const kinds = {
    'read-file': 'read',
    'search-content': 'search',
    'edit-file': 'edit',
    'write-file': 'write',
    'run-command': 'shell',
  } as const;
  for (const [action, kind] of Object.entries(kinds)) {
    const names = agentTools.actions[action];
    for (const [hostKey, host] of [
      ['claude-code', 'claude'],
      ['antigravity', 'antigravity'],
    ] as const) {
      const name = names?.[hostKey] ?? null;
      if (name === null) expect(HOST_TOOLS[host][kind], `${host} ${kind}`).toEqual([]);
      else expect(HOST_TOOLS[host][kind], `${host} ${kind}`).toContain(name);
    }
  }
});

test('renders a stop notice in each host format, so Antigravity keeps it too', () => {
  expect(render('claude', 'Stop', { type: 'notice', text: 'n' })).toEqual({
    stdout: '{"systemMessage":"n"}\n',
    stderr: '',
    exitCode: 0,
  });
  expect(render('antigravity', 'Stop', { type: 'notice', text: 'n' })).toEqual({
    stdout: '{"decision":"stop","reason":"n"}\n',
    stderr: 'n\n',
    exitCode: 0,
  });
});

test('names the lowest Claude Code version the registrations need, in code and README', () => {
  expect(MIN_CLAUDE_CODE_VERSION).toBe('2.1.314');
  const readme = readFileSync(join(import.meta.dirname, '../../README.md'), 'utf8');
  expect(readme).toContain(`Claude Code ${MIN_CLAUDE_CODE_VERSION}`);
});

describe('Codex registrations', () => {
  const hooks = codexHooks().hooks;

  test('run the guard from the repository root, and block the call when a PreToolUse guard fails', () => {
    const handlers = Object.values(hooks).flatMap((groups) => groups.flatMap((g) => g.hooks));
    for (const handler of handlers) expect(handler.command).toBe(CODEX_GUARD_COMMAND);
    expect(CODEX_GUARD_COMMAND).toBe(
      'unset GIT_DIR GIT_WORK_TREE; node "$(git rev-parse --show-toplevel)/.atelier/guard.mjs" --host codex',
    );
    for (const handler of (hooks.PreToolUse ?? []).flatMap((g) => g.hooks)) {
      expect(handler.onFailure).toBe('block');
    }
  });

  test('watch the shell and apply_patch, and leave PostToolUse to the stop gate', () => {
    expect(hooks.PreToolUse?.[0]?.matcher).toBe('Bash|apply_patch');
    expect(hooks.PostToolUse).toBeUndefined();
    expect(hooks.SessionStart?.[0]?.matcher).toBe('startup|clear|compact|fork');
  });

  test('match the committed registration file', () => {
    const file = join(import.meta.dirname, '..', '..', 'registrations', 'codex-hooks.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(
      REGISTRATION_FILES['codex-hooks.json']?.(),
    );
  });
});

describe('Codex input', () => {
  test('reads every file an apply_patch patch names', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: src/new.ts',
      '+x',
      '*** Update File: src/old.ts',
      '*** Move to: src/moved.ts',
      '@@',
      '-a',
      '+b',
      '*** Delete File: .claude/settings.json',
      '*** End Patch',
    ].join('\n');
    expect(patchPaths(patch)).toEqual([
      'src/new.ts',
      'src/old.ts',
      'src/moved.ts',
      '.claude/settings.json',
    ]);
    const event = readEvent('codex', {
      hook_event_name: 'PreToolUse',
      cwd: '/repo',
      tool_name: 'apply_patch',
      tool_input: { command: patch },
    });
    expect(event).toMatchObject({
      tool: {
        kind: 'edit',
        paths: [
          '/repo/src/new.ts',
          '/repo/src/old.ts',
          '/repo/src/moved.ts',
          '/repo/.claude/settings.json',
        ],
      },
    });
  });

  test('reads an indented header behind a plain decoy, as Codex trims each line', () => {
    const patch = [
      '*** Begin Patch',
      '*** Update File: README.md',
      '@@',
      '-a',
      '+b',
      '    *** Update File: .codex/hooks.json',
      '\t*** Move to:   .atelier/guard.mjs  ',
      '*** End Patch',
    ].join('\n');
    expect(patchPaths(patch)).toEqual(['README.md', '.codex/hooks.json', '.atelier/guard.mjs']);
  });

  test('refuses a patch that names no file', () => {
    expect(() =>
      readEvent('codex', {
        hook_event_name: 'PreToolUse',
        cwd: '/repo',
        tool_name: 'apply_patch',
        tool_input: { command: '*** Begin Patch\n*** End Patch\n' },
      }),
    ).toThrow(/names no file/);
  });

  test('answers in Claude Code format', () => {
    const out = render('codex', 'PreToolUse', { type: 'deny', reason: 'no' });
    expect(hookOutput(out.stdout).hookSpecificOutput?.permissionDecision).toBe('deny');
  });
});

describe('guard file protection for Codex', () => {
  test.each([
    ['/repo/.codex/hooks.json', 'hook settings'],
    ['/repo/packages/api/.codex/config.toml', 'hook settings'],
    ['/repo/.codex/skills/atelier/x/SKILL.md', 'the installed kit'],
  ])('protects %s', (path, kind) => {
    expect(guardFileKind(path, '/repo')).toBe(kind);
  });

  test('leaves the user own Codex skills alone', () => {
    expect(guardFileKind('/repo/.codex/skills/mine/SKILL.md', '/repo')).toBeUndefined();
  });

  test('treats .codex and .codex/skills as folders that hold guard files', () => {
    expect(holdsGuardFiles('/repo/.codex', '/repo')).toBe(true);
    expect(holdsGuardFiles('/repo/.codex/skills', '/repo')).toBe(true);
  });
});
