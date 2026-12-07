import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { HOST_IDS, HOST_TOOLS, readEvent, render, TOOL_KINDS } from '../../src/host.ts';
import {
  antigravityHooks,
  claudeHooks,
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
