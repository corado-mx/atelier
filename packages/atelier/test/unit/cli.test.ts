import { describe, expect, it } from 'vitest';
import { internalFailure, runCli } from '../../src/cli/run.ts';
import { COMMANDS } from '../../src/registry.ts';
import { context, machine } from '../src/kit.ts';

describe('the CLI contract', () => {
  it.each(COMMANDS.map((c) => c.name))('%s takes --json and --dry-run', (name) => {
    const command = COMMANDS.find((c) => c.name === name);
    expect(command?.flags).toEqual(expect.arrayContaining(['json', 'dry-run']));
  });

  it.each(COMMANDS.map((c) => c.name))(
    '%s --json --dry-run prints one envelope and writes nothing',
    async (name) => {
      const files = machine({ 'package.json': '{}' });
      const result = await runCli([name, '--json', '--dry-run'], context(files), COMMANDS);
      const envelope: unknown = JSON.parse(result.stdout);
      expect(Object.keys(envelope as object).sort()).toEqual([
        'command',
        'data',
        'ok',
        'refusals',
        'warnings',
      ]);
      expect(result.stderr).toBe('');
      expect(files.changed).toEqual([]);
    },
  );

  it('exits 2 with every usage refusal in the envelope', async () => {
    const result = await runCli(
      ['install', '--nope', '--json=1', '--json'],
      context(machine()),
      COMMANDS,
    );
    expect(result.exit).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      command: 'install',
      refusals: [{ message: 'unknown flag --nope' }, { message: '--json takes no value' }],
    });
  });

  it('exits 2 for an unknown or missing command', async () => {
    expect((await runCli(['frobnicate'], context(machine()), COMMANDS)).exit).toBe(2);
    expect((await runCli([], context(machine()), COMMANDS)).exit).toBe(2);
  });

  it('exits 3 with an internal refusal when the kit is broken', async () => {
    const files = machine({ 'package.json': '{}' });
    files.data.delete('/kit/.atelier/guard.mjs');
    const result = await runCli(['install', '--json'], context(files), COMMANDS);
    expect(result.exit).toBe(3);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      refusals: [{ code: 'internal' }],
    });
  });

  it('reads --json from the parsed flags, not from a value', async () => {
    const files = machine({ 'package.json': '{}' });
    const result = await runCli(['install', '--add=--json', '--dry-run'], context(files), COMMANDS);
    expect(result.stdout).not.toMatch(/^\{/);
  });

  it('renders a failure outside any command as exit 3, in the envelope with --json', () => {
    const result = internalFailure(['install', '--json'], new Error('package.json is missing'));
    expect(result.exit).toBe(3);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      command: 'install',
      refusals: [{ code: 'internal', message: 'package.json is missing' }],
    });
    expect(internalFailure(['install'], new Error('x')).stderr).toContain('refused: x');
  });

  it('prints help and exits 0', async () => {
    const result = await runCli(['--help'], context(machine()), COMMANDS);
    expect(result.exit).toBe(0);
    expect(result.stdout).toContain('Usage: npx @corado-mx/atelier@<version> <command>');
    expect(result.stdout).toContain('the unscoped `atelier` package on npm belongs');
    for (const flag of ['--claude', '--antigravity', '--codex'])
      expect(result.stdout).toContain(flag);
  });
});
