// The last line of defence when something swaps a folder or file for a symbolic link between the
// path check and the write: the write refuses instead of following it.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeNoFollow } from '../../src/adapters.ts';

let base = '';
let root = '';
let outside = '';

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'atelier-nofollow-'));
  root = join(base, 'repo');
  outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(outside, 'victim.txt'), 'keep');
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('writeNoFollow', () => {
  it('refuses a folder that resolves outside the root', () => {
    symlinkSync(outside, join(root, '.claude'), 'dir');
    expect(() => {
      writeNoFollow(join(root, '.claude', 'victim.txt'), 'gone', root);
    }).toThrow(/outside/);
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('keep');
  });

  it.skipIf(process.platform === 'win32')('refuses a file that is a symbolic link', () => {
    symlinkSync(join(outside, 'victim.txt'), join(root, 'settings.json'));
    expect(() => {
      writeNoFollow(join(root, 'settings.json'), 'gone', root);
    }).toThrow();
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('keep');
  });

  it('writes a plain file inside the root', () => {
    writeNoFollow(join(root, 'a.txt'), 'hello', root);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('hello');
  });
});
