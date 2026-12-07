import { describe, expect, it } from 'vitest';
import { compareVersions, makeLock, parseLock, renderLock } from '../../src/lock.ts';

/** A lock with one of everything. */
const LOCK = makeLock({
  version: '1.2.3',
  profile: 'ops',
  added: ['extra'],
  removed: [],
  skills: ['core-a', 'extra'],
  files: { 'b.txt': 'sha256:b', 'a.txt': 'sha256:a' },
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
  ])('refuses %s', (text, message) => {
    expect(parseLock(text)).toContain(message);
  });

  it('compares versions by number', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBeLessThan(0);
  });
});
