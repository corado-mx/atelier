import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanPath, realPorts } from '../../src/adapters.ts';

describe('the real Programs adapter', () => {
  it('runs a program from a fresh empty folder, removed afterwards', () => {
    const result = realPorts().programs.run('node', ['-e', 'process.stdout.write(process.cwd())']);
    expect(result.status).toBe(0);
    const cwd = result.stdout;
    expect(cwd.startsWith(realpathSync(tmpdir()))).toBe(true);
    expect(cwd).not.toBe(realpathSync(tmpdir()));
    expect(existsSync(cwd)).toBe(false);
  });

  it('gives the program a PATH with no empty or relative entry', () => {
    const before = process.env['PATH'];
    process.env['PATH'] = `${delimiter}${before ?? ''}${delimiter}.${delimiter}bin`;
    try {
      const result = realPorts().programs.run('node', [
        '-e',
        'process.stdout.write(process.env.PATH)',
      ]);
      expect(
        result.stdout
          .split(delimiter)
          .every((entry) => entry !== '' && entry !== '.' && entry !== 'bin'),
      ).toBe(true);
    } finally {
      process.env['PATH'] = before;
    }
  });

  it('reports a missing program with an error and empty output', () => {
    const result = realPorts().programs.run('atelier-no-such-program', ['--version']);
    expect(result.error).toBeDefined();
    expect(result.stdout).toBe('');
  });

  it('drops empty and relative PATH entries', () => {
    expect(cleanPath(['', '/usr/bin', '.', 'bin', '/bin', ''].join(delimiter))).toBe(
      ['/usr/bin', '/bin'].join(delimiter),
    );
    expect(cleanPath(undefined)).toBe('');
  });
});
