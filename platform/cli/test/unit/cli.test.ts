import { describe, expect, it } from 'vitest';
import { readCommandLine, type FlagName } from '../../src/cli/args.ts';
import { internalFailure, runCli } from '../../src/cli/run.ts';
import { COMMANDS } from '../../src/registry.ts';
import { fakeHarness } from '../src/fakes/support.ts';

const takes = (): readonly FlagName[] => ['json', 'dry-run', 'help', 'env', 'manifest'];

describe('readCommandLine', () => {
  it('reads command, positionals, switches, and values', () => {
    const line = readCommandLine(
      ['flag', 'set', 'appointment-reminders', 'on', '--env', 'candidate', '--json'],
      takes,
    );
    expect(line.command).toBe('flag');
    expect(line.positionals).toEqual(['set', 'appointment-reminders', 'on']);
    expect([...line.switches]).toEqual(['json']);
    expect(line.values.get('env')).toEqual(['candidate']);
    expect(line.refusals).toEqual([]);
  });

  it('reports every flag problem at once', () => {
    const line = readCommandLine(
      ['status', '--bogus', '--json=1', '--env', 'a', '--env', 'b', '--manifest'],
      (): readonly FlagName[] => ['json', 'dry-run', 'help', 'env'],
    );
    expect(line.refusals.map((r) => r.message)).toEqual([
      'unknown flag --bogus',
      '--json takes no value',
      '--env may appear once',
      '--manifest needs a value',
    ]);
  });
});

describe('platform CLI contract', () => {
  it.each(COMMANDS.map((c) => c.name))('%s accepts --json, --dry-run, and --help', (name) => {
    const command = COMMANDS.find((c) => c.name === name);
    expect(command?.flags).toEqual(expect.arrayContaining(['json', 'dry-run', 'help']));
  });

  it('prints help listing deploy, status, flag, rollback, reset and contract exit codes', async () => {
    const { ctx } = fakeHarness();
    const result = await runCli(['--help'], ctx, COMMANDS);
    expect(result.exit).toBe(0);
    expect(result.stdout).toContain('atelier-platform (ap)');
    expect(result.stdout).toContain('deploy --env <env> --manifest <file>');
    expect(result.stdout).toContain('status [--env <env>]');
    expect(result.stdout).toContain('flag set <name> on|off --env <env>');
    expect(result.stdout).toContain('rollback --env <env>');
    expect(result.stdout).toContain('reset --env candidate');
    expect(result.stdout).toContain(
      'Exit codes: 0 ok, 1 error or refused, 2 usage, 3 blocked by a gate.',
    );
  });

  it('exits 2 for unknown or missing commands and prints the envelope with --json', async () => {
    const { ctx } = fakeHarness();
    const missing = await runCli(['--json'], ctx, COMMANDS);
    expect(missing.exit).toBe(2);
    expect(JSON.parse(missing.stdout)).toMatchObject({
      ok: false,
      command: null,
      refusals: [{ code: 'usage', message: 'name a command' }],
    });

    const unknown = await runCli(['bogus'], ctx, COMMANDS);
    expect(unknown.exit).toBe(2);
    expect(unknown.stderr).toContain('unknown command "bogus"');
  });

  it('renders an uncaught failure as exit 1 inside the JSON envelope', () => {
    const result = internalFailure(['deploy', '--json'], new Error('disk full'));
    expect(result.exit).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      command: 'deploy',
      refusals: [{ code: 'internal', message: 'disk full' }],
    });
  });
});
