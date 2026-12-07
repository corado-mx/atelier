import { describe, expect, it } from 'vitest';
import { COMMON_FLAGS, readCommandLine } from '../../src/cli/args.ts';
import { runnable, type Runnable } from '../../src/cli/command.ts';
import { install } from '../../src/commands/install.ts';
import { uninstall } from '../../src/commands/uninstall.ts';
import { runCli } from '../../src/cli/run.ts';
import { COMMANDS } from '../../src/registry.ts';
import { sha256 } from '../../src/lock.ts';
import { context, machine, REPO } from '../src/kit.ts';

/**
 * Runs a command on a fake machine.
 * @param command The command.
 * @param files The fake machine.
 * @param argv Flags.
 * @returns The envelope and exit code.
 */
async function run(command: Runnable, files: ReturnType<typeof machine>, ...argv: string[]) {
  // Install names every provider unless a test names its own.
  const providers = ['--claude', '--antigravity', '--codex'];
  const named = argv.some((a) => providers.includes(a));
  const flags = command.name === 'install' && !named ? [...providers, ...argv] : argv;
  const line = readCommandLine([command.name, ...flags], () => command.flags);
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
      cleaned: ['.claude/settings.json', '.gitignore'],
    });
  });

  it('keeps what the user added to a file the kit created', async () => {
    const files = machine({ 'package.json': '{}' });
    await run(installCmd, files);
    const hooks = JSON.parse(files.text(`${REPO}/.agents/hooks.json`) ?? '{}') as Record<
      string,
      unknown
    >;
    files.write(`${REPO}/.agents/hooks.json`, JSON.stringify({ ...hooks, mine: {} }), REPO);
    await run(uninstallCmd, files);
    expect(JSON.parse(files.text(`${REPO}/.agents/hooks.json`) ?? '')).toEqual({ mine: {} });
  });

  it('writes nothing with --dry-run', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    files.changed.length = 0;
    const { envelope } = await run(uninstallCmd, files, '--dry-run');
    expect(files.changed).toEqual([]);
    expect(envelope.data).toMatchObject({ lockRemoved: true });
    expect((envelope.data as { removed: string[] }).removed).not.toContain('atelier.lock.json');
  });

  it('refuses, and removes nothing, when a kit file was edited', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    files.write(`${REPO}/.atelier/guard.mjs`, '// mine\n', REPO);
    files.changed.length = 0;
    const { envelope, exit } = await run(uninstallCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['kit-file-edited']);
    expect(files.changed).toEqual([]);
  });

  it('refuses, and changes nothing, when a kit entry was changed by hand', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    const hooks = JSON.parse(files.text(`${REPO}/.agents/hooks.json`) ?? '{}') as Record<
      string,
      unknown
    >;
    hooks['atelier-guard'] = { Stop: [{ type: 'command', command: 'node mine.mjs' }] };
    files.write(`${REPO}/.agents/hooks.json`, JSON.stringify(hooks), REPO);
    files.changed.length = 0;
    const { envelope, exit } = await run(uninstallCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['kit-entry-edited']);
    expect(files.changed).toEqual([]);
  });

  it('refuses a lock from a newer kit', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    const lock = files.text(`${REPO}/atelier.lock.json`) ?? '';
    files.write(
      `${REPO}/atelier.lock.json`,
      lock.replace('"version": "1.0.0"', '"version": "2.0.0"'),
      REPO,
    );
    files.changed.length = 0;
    const { envelope, exit } = await run(uninstallCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['lock-newer']);
    expect(files.changed).toEqual([]);
  });

  it('refuses to change a file below a symbolic link', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    files.link(`${REPO}/.agents`);
    files.changed.length = 0;
    const { envelope } = await run(uninstallCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toContain('unsafe-path');
    expect(files.changed).toEqual([]);
  });

  it('stops on a failed write, reports what it changed, and keeps the lock', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    const failing = {
      ...files,
      write(path: string, data: Uint8Array | string, root: string) {
        if (path.endsWith('.gitignore')) throw new Error('EACCES: permission denied');
        files.write(path, data, root);
      },
    };
    const line = readCommandLine(['uninstall'], () => uninstallCmd.flags);
    const { envelope, exit } = await uninstallCmd.execute(line, {
      ...context(files),
      ports: { ...context(files).ports, files: failing },
    });
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['partial']);
    expect(envelope.refusals[0]?.message).toContain('stopped at .gitignore');
    expect(files.exists(`${REPO}/atelier.lock.json`)).toBe(true);
    const again = await run(uninstallCmd, files);
    expect(again.exit).toBe(0);
    expect(files.exists(`${REPO}/atelier.lock.json`)).toBe(false);
  });

  describe('a lock edited to claim the user own entries', () => {
    /** A user hook group, written with its keys sorted so its JSON is its canonical form. */
    const userHook = { hooks: [{ command: 'prettier', type: 'command' }], matcher: 'Write' };
    const userFiles = {
      'package.json': '{}',
      '.gitignore': '.env\n',
      '.claude/settings.json': JSON.stringify({
        permissions: { allow: [] },
        hooks: { PreToolUse: [userHook] },
      }),
      '.mcp.json': JSON.stringify({ mcpServers: { linear: { url: 'https://mine.test' } } }),
    };

    it.each([
      ['the .env ignore line', { kind: 'line', file: '.gitignore', at: [], hash: sha256('.env') }],
      [
        'permissions',
        { kind: 'json-key', file: '.claude/settings.json', at: [], key: 'permissions', hash: 'h' },
      ],
      [
        'a user hook',
        {
          kind: 'json-item',
          file: '.claude/settings.json',
          at: ['hooks', 'PreToolUse'],
          hash: sha256(JSON.stringify(userHook)),
        },
      ],
      [
        'a user MCP server',
        { kind: 'json-key', file: '.mcp.json', at: ['mcpServers'], key: 'linear', hash: 'h' },
      ],
    ])('refuses a lock that claims %s, and removes nothing', async (_name, claim) => {
      const files = machine(userFiles);
      await run(installCmd, files);
      const lock = JSON.parse(files.text(`${REPO}/atelier.lock.json`) ?? '{}') as {
        entries: unknown[];
      };
      lock.entries.push(claim);
      files.write(`${REPO}/atelier.lock.json`, JSON.stringify(lock), REPO);
      const before = new Map(files.data);
      files.changed.length = 0;
      const { envelope, exit } = await run(uninstallCmd, files);
      expect(exit).toBe(1);
      expect(envelope.refusals.map((r) => r.code)).toEqual(['lock-invalid']);
      expect(files.changed).toEqual([]);
      expect(files.data).toEqual(before);
    });
  });

  it('refuses, and changes nothing, when a kit hook group was edited', async () => {
    const files = machine(USER);
    await run(installCmd, files);
    const settings = JSON.parse(files.text(`${REPO}/.claude/settings.json`) ?? '{}') as {
      hooks: Record<string, { matcher?: string }[]>;
    };
    const group = settings.hooks['PreToolUse']?.[0];
    if (group === undefined) throw new Error('no PreToolUse group');
    group.matcher = 'Bash';
    files.write(`${REPO}/.claude/settings.json`, JSON.stringify(settings), REPO);
    files.changed.length = 0;
    const { envelope, exit } = await run(uninstallCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['kit-entry-edited']);
    expect(files.changed).toEqual([]);
  });

  it('removes the kit hook registrations even from a lock that lost its entries', async () => {
    const lookalike = {
      matcher: 'Write',
      hooks: [{ type: 'command', command: 'node', args: ['.atelier/guard.mjs', '--dry'] }],
    };
    const files = machine({
      ...USER,
      '.claude/settings.json': JSON.stringify({ hooks: { Stop: [lookalike] } }),
    });
    await run(installCmd, files);
    const lock = JSON.parse(files.text(`${REPO}/atelier.lock.json`) ?? '{}') as Record<
      string,
      unknown
    >;
    files.write(`${REPO}/atelier.lock.json`, JSON.stringify({ ...lock, entries: [] }), REPO);
    const { exit } = await run(uninstallCmd, files);
    expect(exit).toBe(0);
    expect(JSON.parse(files.text(`${REPO}/.claude/settings.json`) ?? '')).toEqual({
      hooks: { Stop: [lookalike] },
    });
    expect(files.exists(`${REPO}/.agents/hooks.json`)).toBe(false);
    expect(files.exists(`${REPO}/.codex/hooks.json`)).toBe(false);
  });

  it('skips a package folder whose name the lock could not hold, so uninstall still works', async () => {
    const files = machine({
      'package.json': '{"workspaces":["pkg*"]}',
      'pkg\u001b[2K/package.json': '{}',
      'pkg-ok/package.json': '{}',
    });
    expect((await run(installCmd, files)).exit).toBe(0);
    expect(files.exists(`${REPO}/pkg\u001b[2K/.claude/settings.json`)).toBe(false);
    expect(files.exists(`${REPO}/pkg-ok/.claude/settings.json`)).toBe(true);
    const result = await runCli(['uninstall'], context(files), COMMANDS);
    expect(result.exit).toBe(0);
  });

  it('refuses without a lock', async () => {
    const { envelope, exit } = await run(uninstallCmd, machine());
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['no-lock']);
  });
});
