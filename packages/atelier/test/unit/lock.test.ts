import { describe, expect, it } from 'vitest';
import { compareVersions, makeLock, parseLock, renderLock } from '../../src/lock.ts';

/** A lock with one of everything. */
const LOCK = makeLock({
  version: '1.2.3',
  profile: 'ops',
  added: ['extra'],
  removed: [],
  skills: ['core-a', 'extra'],
  files: { '.atelier/b.txt': 'sha256:b', '.atelier/a.txt': 'sha256:a' },
  entries: [
    {
      kind: 'json-key',
      file: '.mcp.json',
      at: ['mcpServers'],
      key: 'atelier-linear',
      hash: 'sha256:c',
    },
    { kind: 'line', file: '.gitignore', at: [], hash: 'sha256:d' },
  ],
  created: ['.mcp.json'],
});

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
    expect(parseLock(text)).toContain('names a file the kit does not merge into');
  });

  it('accepts a merged entry in a workspace package settings file', () => {
    const entry = {
      kind: 'json-item',
      file: 'apps/web/.claude/settings.json',
      at: ['hooks'],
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
    expect(parseLock(JSON.stringify({ ...LOCK, added: ['../x'] }))).toContain('not a skill name');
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
