import { describe, expect, it } from 'vitest';
import { COMMON_FLAGS, readCommandLine } from '../../src/cli/args.ts';
import { runnable, type Runnable } from '../../src/cli/command.ts';
import { install } from '../../src/commands/install.ts';
import { uninstall } from '../../src/commands/uninstall.ts';
import { context, machine, REPO } from '../src/kit.ts';

/**
 * Runs a command on a fake machine.
 * @param command The command.
 * @param files The fake machine.
 * @param argv Flags.
 * @returns The envelope and exit code.
 */
async function run(command: Runnable, files: ReturnType<typeof machine>, ...argv: string[]) {
  const line = readCommandLine([command.name, ...argv], () => command.flags);
  return command.execute(line, context(files));
}

const installCmd = runnable(install, COMMON_FLAGS);
const uninstallCmd = runnable(uninstall, COMMON_FLAGS);

/** The user's own files before install. */
const USER = {
  'package.json': '{}',
  '.claude/settings.json': '{\n  "model": "mine"\n}\n',
  '.mcp.json': '{\n  "mcpServers": {\n    "mine": {\n      "command": "x"\n    }\n  }\n}\n',
  '.gitignore': 'node_modules/\n',
};

/**
 * Snapshots every file as text.
 * @param files The fake machine.
 * @returns Text by path.
 */
function snapshot(files: ReturnType<typeof machine>): Record<string, string> {
  return Object.fromEntries(
    [...files.data.keys()].sort().map((path) => [path, files.text(path) ?? '']),
  );
}

describe('uninstall', () => {
  it('leaves the repository as it was before install', async () => {
    const files = machine(USER);
    const before = snapshot(files);
    expect((await run(installCmd, files)).exit).toBe(0);
    const { exit, envelope } = await run(uninstallCmd, files);
    expect(exit).toBe(0);
    expect(snapshot(files)).toEqual(before);
    expect(envelope.data).toMatchObject({
      cleaned: ['.claude/settings.json', '.mcp.json', '.gitignore'],
    });
  });

  it('keeps what the user added to a file the kit created', async () => {
    const files = machine({ 'package.json': '{}' });
    await run(installCmd, files);
    const hooks = JSON.parse(files.text(`${REPO}/.agents/hooks.json`) ?? '{}') as Record<
      string,
      unknown
    >;
    files.write(`${REPO}/.agents/hooks.json`, JSON.stringify({ ...hooks, mine: {} }));
    await run(uninstallCmd, files);
    expect(JSON.parse(files.text(`${REPO}/.agents/hooks.json`) ?? '')).toEqual({ mine: {} });
  });

  it('writes nothing with --dry-run', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    files.changed.length = 0;
    const { envelope } = await run(uninstallCmd, files, '--dry-run');
    expect(files.changed).toEqual([]);
    expect((envelope.data as { removed: string[] }).removed).toContain('atelier.lock.json');
  });

  it('refuses, and removes nothing, when a kit file was edited', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    files.write(`${REPO}/.atelier/guard.mjs`, '// mine\n');
    files.changed.length = 0;
    const { envelope, exit } = await run(uninstallCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['kit-file-edited']);
    expect(files.changed).toEqual([]);
  });

  it('refuses without a lock', async () => {
    const { envelope, exit } = await run(uninstallCmd, machine());
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['no-lock']);
  });
});
