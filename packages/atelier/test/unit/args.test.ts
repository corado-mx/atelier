import { describe, expect, it } from 'vitest';
import { readCommandLine, type FlagName } from '../../src/cli/args.ts';

/** Flags the test command takes. */
const takes = (): readonly FlagName[] => ['json', 'dry-run', 'help', 'profile', 'add'];

describe('readCommandLine', () => {
  it('reads the command, switches and repeated values', () => {
    const line = readCommandLine(['install', '--json', '--add', 'a', '--add=b'], takes);
    expect(line.command).toBe('install');
    expect([...line.switches]).toEqual(['json']);
    expect(line.values.get('add')).toEqual(['a', 'b']);
    expect(line.refusals).toEqual([]);
  });

  it('returns every refusal at once', () => {
    const line = readCommandLine(
      [
        'install',
        'extra',
        '--bogus',
        '--json=yes',
        '--profile',
        'a',
        '--profile',
        'b',
        '--remove',
        'x',
        '--add',
      ],
      takes,
    );
    expect(line.refusals.map((r) => r.message)).toEqual([
      'unexpected argument "extra"',
      'unknown flag --bogus',
      '--json takes no value',
      '--profile may appear once',
      '--add needs a value',
      'install does not take --remove',
    ]);
    expect(line.refusals.every((r) => r.code === 'usage')).toBe(true);
  });

  it('never takes the next flag as a value', () => {
    const line = readCommandLine(['install', '--profile', '--dry-run'], takes);
    expect(line.refusals.map((r) => r.message)).toEqual(['--profile needs a value']);
    expect(line.switches.has('dry-run')).toBe(false);
  });

  it('accepts a value that starts with a dash only when written inline', () => {
    const line = readCommandLine(['install', '--add=-odd'], takes);
    expect(line.values.get('add')).toEqual(['-odd']);
    expect(line.refusals).toEqual([]);
  });
});
