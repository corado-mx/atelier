import { describe, expect, it } from 'vitest';
import { compareVersions, makeLock, parseLock, renderLock, sha256 } from '../../src/lock.ts';

/** A lock with one of everything. */
const LOCK = makeLock({
  version: '1.2.3',
  profile: 'ops',
  providers: {
    claude: { added: ['extra'], removed: [], skills: ['core-a', 'extra'] },
    antigravity: { added: [], removed: ['core-a'], skills: [] },
    codex: { added: [], removed: [], skills: ['core-a'] },
  },
  files: {
    '.atelier/b.txt': 'sha256:b',
    '.atelier/a.txt': 'sha256:a',
    '.codex/skills/atelier/x': 'h',
  },
  entries: [
    {
      kind: 'json-key',
      file: '.agents/hooks.json',
      at: [],
      key: 'atelier-guard',
      hash: 'sha256:c',
    },
    { kind: 'line', file: '.gitignore', at: [], hash: sha256('/.claude/skills/atelier/') },
    { kind: 'line', file: '.gitignore', at: [], hash: sha256('/.codex/skills/atelier/') },
    { kind: 'json-item', file: '.codex/hooks.json', at: ['hooks', 'Stop'], hash: 'sha256:d' },
    {
      kind: 'json-item',
      file: '.claude/settings.json',
      at: ['hooks', 'PreToolUse'],
      hash: 'sha256:e',
      owns: 2,
    },
  ],
  created: ['.codex/hooks.json'],
});

/**
 * Builds a lock with only some providers, from the full one.
 * @param providers Providers to keep.
 * @returns The lock's JSON.
 */
function withProviders(...providers: string[]): Record<string, unknown> {
  const all = LOCK.providers as Record<string, unknown>;
  return {
    ...LOCK,
    entries: [],
    files: {},
    created: [],
    providers: Object.fromEntries(providers.map((p) => [p, all[p]])),
  };
}

describe('lock', () => {
  it('reads back what it renders, with files sorted', () => {
    const text = renderLock(LOCK);
    expect(parseLock(text)).toEqual(LOCK);
    expect(text.indexOf('a.txt')).toBeLessThan(text.indexOf('b.txt'));
  });

  it.each([
    ['not json', 'not valid JSON'],
    ['[]', 'not a JSON object'],
    [JSON.stringify({ ...LOCK, lockfileVersion: 2 }), 'lockfileVersion'],
    [JSON.stringify({ ...LOCK, version: 'latest' }), 'x.y.z'],
    [JSON.stringify({ ...LOCK, profile: 'web' }), 'unknown'],
    [
      JSON.stringify({ ...LOCK, entries: [{ kind: 'json-key', file: 'x', at: [], hash: 'h' }] }),
      'wrong shape',
    ],
  ])('refuses %s', (text, message) => {
    expect(parseLock(text)).toContain(message);
  });

  it.each([
    '../../victim.txt',
    '.git/HEAD',
    '/etc/passwd',
    '.atelier/../.git/HEAD',
    '.claude/skills/atelier/./x',
    '.claude/skills/atelier//x',
    '.claude/skills/other/x',
    '.atelier\\..\\x',
    'C:/x',
    '.atelier/\u001b[2Jx',
    '.atelier/a\rb',
    '.atelier/a\u0000b',
    '.atelier/a\u007fb',
  ])('refuses a lock that lists the file %j', (path) => {
    const text = JSON.stringify({ ...LOCK, files: { [path]: 'sha256:x' } });
    expect(parseLock(text)).toContain('is not inside');
  });

  it.each([
    ['../../.gitconfig', 'line'],
    ['.git/config', 'line'],
    ['.git/hooks/x/.claude/settings.json', 'json-item'],
    ['packages/.hidden/.claude/settings.json', 'json-item'],
    ['/etc/.claude/settings.json', 'json-item'],
    ['.mcp.json', 'line'],
    ['.gitignore', 'json-key'],
  ])('refuses a merged entry in %s as a %s', (file, kind) => {
    const entry = { kind, file, at: [], key: 'k', hash: 'sha256:x' };
    const text = JSON.stringify({ ...LOCK, entries: [entry] });
    expect(parseLock(text)).toContain('the kit does not write');
  });

  it.each([
    ['a user .gitignore line', { kind: 'line', file: '.gitignore', at: [], hash: sha256('.env') }],
    [
      'a user settings key',
      { kind: 'json-key', file: '.claude/settings.json', at: [], key: 'permissions', hash: 'h' },
    ],
    [
      'a user MCP server',
      { kind: 'json-key', file: '.mcp.json', at: ['mcpServers'], key: 'linear', hash: 'h' },
    ],
    [
      'a user atelier- MCP server',
      { kind: 'json-key', file: '.mcp.json', at: ['mcpServers'], key: 'atelier-x', hash: 'h' },
    ],
    [
      'another Antigravity group',
      { kind: 'json-key', file: '.agents/hooks.json', at: [], key: 'mine', hash: 'h' },
    ],
    [
      'a hook group outside hooks',
      { kind: 'json-item', file: '.claude/settings.json', at: ['permissions', 'allow'], hash: 'h' },
    ],
    [
      'a hook group under an unknown event',
      { kind: 'json-item', file: '.claude/settings.json', at: ['hooks', 'Nope'], hash: 'h' },
    ],
    [
      'an item in an MCP list',
      { kind: 'json-item', file: '.mcp.json', at: ['hooks', 'Stop'], hash: 'h' },
    ],
  ])('refuses an entry that claims %s', (_name, entry) => {
    expect(parseLock(JSON.stringify({ ...LOCK, entries: [entry] }))).toContain(
      'the kit does not write',
    );
  });

  it('accepts a merged entry in a workspace package settings file', () => {
    const entry = {
      kind: 'json-item',
      file: 'apps/web/.claude/settings.json',
      at: ['hooks', 'Stop'],
      hash: 'h',
    };
    expect(parseLock(JSON.stringify({ ...LOCK, entries: [entry] }))).not.toBeTypeOf('string');
  });

  it('refuses a created file the kit does not merge into', () => {
    expect(parseLock(JSON.stringify({ ...LOCK, created: ['.git/config'] }))).toContain(
      'not a file the kit merges into',
    );
  });

  it('refuses a selection name that is not a skill name', () => {
    const providers = { claude: { added: ['../x'], removed: [], skills: [] } };
    expect(parseLock(JSON.stringify({ ...LOCK, providers }))).toContain('not a skill name');
  });

  it.each([
    [{}, 'names no provider'],
    [{ copilot: { added: [], removed: [], skills: [] } }, 'not a provider'],
    [{ claude: ['x'] }, 'must list its skills'],
  ])('refuses providers %j', (providers, message) => {
    expect(parseLock(JSON.stringify({ ...LOCK, providers }))).toContain(message);
  });

  it.each([
    ['codex', '.codex/skills/atelier/x', 'claude'],
    ['claude', '.claude/skills/atelier/x', 'codex'],
    ['antigravity', '.agents/plugins/atelier/x', 'claude'],
  ])('refuses %s files in a lock that does not select it', (_provider, path, other) => {
    const lock = { ...withProviders(other), files: { [path]: 'h' } };
    expect(parseLock(JSON.stringify(lock))).toContain('is not inside');
  });

  it.each([
    ['codex', { kind: 'json-item', file: '.codex/hooks.json', at: ['hooks', 'Stop'], hash: 'h' }],
    [
      'claude',
      { kind: 'json-item', file: '.claude/settings.json', at: ['hooks', 'Stop'], hash: 'h' },
    ],
    [
      'antigravity',
      { kind: 'json-key', file: '.agents/hooks.json', at: [], key: 'atelier-guard', hash: 'h' },
    ],
    [
      'codex',
      { kind: 'line', file: '.gitignore', at: [], hash: sha256('/.codex/skills/atelier/') },
    ],
  ])('refuses a %s entry in a lock that does not select it', (provider, entry) => {
    const other = provider === 'claude' ? 'codex' : 'claude';
    const lock = { ...withProviders(other), entries: [entry] };
    expect(parseLock(JSON.stringify(lock))).toContain('the kit does not write');
    expect(
      parseLock(JSON.stringify({ ...withProviders(provider), entries: [entry] })),
    ).not.toBeTypeOf('string');
  });

  it('reads a pre-release version it wrote', () => {
    const next = makeLock({ ...LOCK, version: '0.2.0-next.0' });
    expect(parseLock(renderLock(next))).toEqual(next);
  });

  it('compares versions by semver precedence', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBeLessThan(0);
    expect(compareVersions('1.0.0-next.0', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0-next.2', '1.0.0-next.10')).toBeLessThan(0);
    expect(compareVersions('1.0.0-alpha', '1.0.0-1')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-next', '1.0.0-next.1')).toBeLessThan(0);
  });
});
