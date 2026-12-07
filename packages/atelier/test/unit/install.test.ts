import { describe, expect, it } from 'vitest';
import { install } from '../../src/commands/install.ts';
import { readCommandLine } from '../../src/cli/args.ts';
import { runnable } from '../../src/cli/command.ts';
import { COMMON_FLAGS } from '../../src/cli/args.ts';
import { parseLock, sha256 } from '../../src/lock.ts';
import { context, machine, REPO } from '../src/kit.ts';

/** The install command, wrapped as the CLI runs it. */
const command = runnable(install, COMMON_FLAGS);

/**
 * Runs install on a fake machine.
 * @param files The fake machine.
 * @param argv Flags after `install`.
 * @returns The envelope and exit code.
 */
async function run(files: ReturnType<typeof machine>, ...argv: string[]) {
  const line = readCommandLine(['install', ...argv], () => command.flags);
  return command.execute(line, context(files));
}

describe('install', () => {
  it('writes both host trees, the guard, the licences and the lock', async () => {
    const files = machine({ 'pyproject.toml': '' });
    const { exit, envelope } = await run(files);
    expect(exit).toBe(0);
    expect(envelope.ok).toBe(true);
    for (const base of ['.claude/skills/atelier', '.agents/plugins/atelier']) {
      expect(files.text(`${REPO}/${base}/skills/python/SKILL.md`)).toContain('name: python');
      expect(files.text(`${REPO}/${base}/LICENSES/Apache-2.0.txt`)).toBe('Apache License 2.0\n');
      expect(files.text(`${REPO}/${base}/NOTICE.md`)).toContain('skills/adapted/SKILL.md');
      expect(files.exists(`${REPO}/${base}/skills/infra`)).toBe(false);
    }
    expect(files.text(`${REPO}/.claude/skills/atelier/.claude-plugin/plugin.json`)).toContain(
      'The kit.',
    );
    expect(
      JSON.parse(
        files.text(`${REPO}/.agents/plugins/atelier/.antigravity-plugin/plugin.json`) ?? '',
      ),
    ).toEqual({
      name: 'atelier',
      version: '1.0.0',
      description: 'The kit.',
    });
    expect(files.text(`${REPO}/.agents/plugins/atelier/agents/reviewer.md`)).toContain(
      '  - read_file',
    );
    expect(files.text(`${REPO}/.atelier/guard.mjs`)).toBe('// guard\n');
    expect(files.text(`${REPO}/.atelier/NOTICE.md`)).toContain('Guard Person');
    const lock = parseLock(files.text(`${REPO}/atelier.lock.json`) ?? '');
    if (typeof lock === 'string') throw new Error(lock);
    expect(lock.profile).toBe('app-python');
    expect(lock.skills).toEqual(['adapted', 'python', 'writing']);
    expect(Object.keys(lock.files)).toContain('.atelier/guard.mjs');
    expect(lock.created).toEqual([
      '.agents/hooks.json',
      '.agents/mcp_config.json',
      '.claude/settings.json',
      '.gitignore',
      '.mcp.json',
    ]);
  });

  it('registers the root guard in every workspace package', async () => {
    const files = machine({
      'package.json': '{"workspaces":["packages/*"]}',
      'packages/api/package.json': '{}',
    });
    await run(files);
    const settings = files.text(`${REPO}/packages/api/.claude/settings.json`) ?? '';
    expect(settings).toContain('${CLAUDE_PROJECT_DIR}/../../.atelier/guard.mjs');
  });

  it('writes nothing on a second run', async () => {
    const files = machine({ 'package.json': '{}' });
    await run(files);
    files.changed.length = 0;
    const { envelope } = await run(files);
    expect(files.changed).toEqual([]);
    expect(envelope.data).toMatchObject({ written: [], removed: [] });
  });

  it('writes nothing with --dry-run and reports the plan', async () => {
    const files = machine({ 'package.json': '{}' });
    const { envelope, exit } = await run(files, '--dry-run');
    expect(exit).toBe(0);
    expect(files.changed).toEqual([]);
    expect(envelope.data).toMatchObject({ dryRun: true });
    expect((envelope.data as { written: string[] }).written).toContain('atelier.lock.json');
  });

  it('adds an optional skill, removes a profile skill and records both', async () => {
    const files = machine({ 'main.tf': '' });
    await run(files, '--add', 'author-kit-item', '--remove', 'infra');
    const lock = parseLock(files.text(`${REPO}/atelier.lock.json`) ?? '');
    if (typeof lock === 'string') throw new Error(lock);
    expect(lock).toMatchObject({ profile: 'ops', added: ['author-kit-item'], removed: ['infra'] });
    expect(lock.skills).toEqual(['adapted', 'author-kit-item', 'writing']);
  });

  it('removes the files of a skill that leaves the selection', async () => {
    const files = machine({ 'main.tf': '' });
    await run(files);
    expect(files.exists(`${REPO}/.claude/skills/atelier/skills/infra/SKILL.md`)).toBe(true);
    await run(files, '--remove', 'infra');
    expect(files.exists(`${REPO}/.claude/skills/atelier/skills/infra/SKILL.md`)).toBe(false);
  });

  it('warns and installs the core only when no repository type is found', async () => {
    const { envelope } = await run(machine());
    expect(envelope.warnings.map((w) => w.code)).toEqual(['no-repo-type']);
    expect(envelope.data).toMatchObject({ profile: null, skills: ['adapted', 'writing'] });
  });

  it.each([
    ['outside a repository root', { '.git/HEAD': undefined }, [], 'not-repo-root'],
    [
      'a lock from a newer kit',
      {
        'atelier.lock.json':
          '{"lockfileVersion":1,"version":"9.0.0","profile":null,"added":[],"removed":[],"skills":[],"files":{},"entries":[],"created":[]}',
      },
      [],
      'lock-newer',
    ],
    ['an unreadable lock', { 'atelier.lock.json': '{' }, [], 'lock-invalid'],
    [
      'a settings file that is not JSON',
      { '.claude/settings.json': '{ nope' },
      [],
      'shared-file-unreadable',
    ],
    ['removing a core skill', {}, ['--remove', 'writing'], 'core-skill'],
  ])('refuses %s and writes nothing', async (_name, repo, argv, code) => {
    const files = machine(
      Object.fromEntries(Object.entries(repo).filter(([, v]) => v !== undefined)) as Record<
        string,
        string
      >,
    );
    if ('.git/HEAD' in repo) files.data.delete(`${REPO}/.git/HEAD`);
    const { envelope, exit } = await run(files, ...argv);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toContain(code);
    expect(files.changed).toEqual([]);
  });

  it('refuses a committed lock that names a file outside the kit folders, deleting nothing', async () => {
    const lock = JSON.stringify({
      lockfileVersion: 1,
      version: '1.0.0',
      profile: null,
      added: [],
      removed: [],
      skills: [],
      files: { '../victim.txt': 'sha256:x', '.git/HEAD': 'sha256:y' },
    });
    const files = machine({ 'atelier.lock.json': lock });
    files.data.set('/victim.txt', new TextEncoder().encode('keep'));
    const { envelope, exit } = await run(files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['lock-invalid']);
    expect(files.changed).toEqual([]);
    expect(files.text('/victim.txt')).toBe('keep');
  });

  it('refuses to write below a symbolic link, and writes nothing', async () => {
    const files = machine({ 'package.json': '{}' });
    files.link(`${REPO}/.claude`);
    const { envelope, exit } = await run(files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toContain('unsafe-path');
    expect(envelope.refusals[0]?.message).toContain('.claude is a symbolic link');
    expect(files.changed).toEqual([]);
  });

  it('refuses a kit file that is a symbolic link, even when its content matches', async () => {
    const files = machine({ 'package.json': '{}' });
    await run(files);
    files.link(`${REPO}/.atelier/guard.mjs`);
    files.changed.length = 0;
    const { envelope, exit } = await run(files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.message)).toContain(
      'will not write .atelier/guard.mjs: .atelier/guard.mjs is a symbolic link',
    );
    expect(files.changed).toEqual([]);
  });

  it('drops a lock skill name the kit no longer has, with a warning', async () => {
    const files = machine({ 'package.json': '{}' });
    await run(files, '--add', 'author-kit-item');
    const text = files.text(`${REPO}/atelier.lock.json`) ?? '';
    files.write(
      `${REPO}/atelier.lock.json`,
      text.replace('"author-kit-item"', '"renamed-skill"'),
      REPO,
    );
    const { envelope, exit } = await run(files);
    expect(exit).toBe(0);
    expect(envelope.warnings.map((w) => w.code)).toEqual(['skill-gone']);
    const lock = parseLock(files.text(`${REPO}/atelier.lock.json`) ?? '');
    if (typeof lock === 'string') throw new Error(lock);
    expect(lock.added).toEqual([]);
  });

  it('still refuses an unknown skill named on the command line', async () => {
    const { envelope } = await run(machine({ 'package.json': '{}' }), '--add', 'renamed-skill');
    expect(envelope.refusals.map((r) => r.code)).toEqual(['unknown-skill']);
  });

  it('installs and reinstalls with a pre-release kit version', async () => {
    const files = machine({ 'package.json': '{}' });
    const line = readCommandLine(['install'], () => command.flags);
    expect((await command.execute(line, context(files, '0.2.0-next.0'))).exit).toBe(0);
    expect((await command.execute(line, context(files, '0.2.0-next.0'))).exit).toBe(0);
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
      await run(files);
      const lock = JSON.parse(files.text(`${REPO}/atelier.lock.json`) ?? '{}') as {
        entries: unknown[];
      };
      lock.entries.push(claim);
      files.write(`${REPO}/atelier.lock.json`, JSON.stringify(lock), REPO);
      const before = new Map(files.data);
      files.changed.length = 0;
      const { envelope, exit } = await run(files);
      expect(exit).toBe(1);
      expect(envelope.refusals.map((r) => r.code)).toEqual(['lock-invalid']);
      expect(files.changed).toEqual([]);
      expect(files.data).toEqual(before);
    });
  });

  it('refuses to overwrite a kit file someone edited, and writes nothing', async () => {
    const files = machine({ 'package.json': '{}' });
    await run(files);
    files.write(`${REPO}/.claude/skills/atelier/skills/writing/SKILL.md`, 'mine', REPO);
    files.changed.length = 0;
    const { envelope, exit } = await run(files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['kit-file-edited']);
    expect(files.changed).toEqual([]);
  });

  it('refuses usage errors before reading anything', () => {
    const line = readCommandLine(
      ['install', '--profile', 'web', '--add', 'a', '--remove', 'a'],
      () => command.flags,
    );
    const parsed = install.parse(line);
    expect(parsed.refusals.map((r) => r.message)).toEqual([
      '--profile must be one of platform, app-ts, app-python, ops',
      '"a" is in both --add and --remove',
    ]);
  });
});
