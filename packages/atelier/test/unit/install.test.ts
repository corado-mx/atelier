import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { install } from '../../src/commands/install.ts';
import { readCommandLine } from '../../src/cli/args.ts';
import { runnable } from '../../src/cli/command.ts';
import { COMMON_FLAGS } from '../../src/cli/args.ts';
import { CODEX_GUARD_COMMAND } from '../../../guard/src/registrations.ts';
import { parseLock, sha256 } from '../../src/lock.ts';
import { context, machine, REPO } from '../src/kit.ts';

/** The install command, wrapped as the CLI runs it. */
const command = runnable(install, COMMON_FLAGS);

/** The provider flags. */
const PROVIDER_FLAGS = ['--claude', '--antigravity', '--codex'];

/**
 * Runs install on a fake machine, for Claude Code and Antigravity unless the flags name providers.
 * @param files The fake machine.
 * @param argv Flags after `install`.
 * @returns The envelope and exit code.
 */
async function run(files: ReturnType<typeof machine>, ...argv: string[]) {
  const providers = argv.some((a) => PROVIDER_FLAGS.includes(a))
    ? []
    : ['--claude', '--antigravity'];
  return runExact(files, ...providers, ...argv);
}

/**
 * Runs install on a fake machine with exactly these flags.
 * @param files The fake machine.
 * @param argv Flags after `install`.
 * @returns The envelope and exit code.
 */
async function runExact(files: ReturnType<typeof machine>, ...argv: string[]) {
  const line = readCommandLine(['install', ...argv], () => command.flags);
  return command.execute(line, context(files));
}

/**
 * Reads the lock a run wrote.
 * @param files The fake machine.
 * @returns The lock.
 */
function lockOf(files: ReturnType<typeof machine>) {
  const lock = parseLock(files.text(`${REPO}/atelier.lock.json`) ?? '');
  if (typeof lock === 'string') throw new Error(lock);
  return lock;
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
    expect(lock.providers.claude?.skills).toEqual(['adapted', 'python', 'writing']);
    expect(lock.providers.codex).toBeUndefined();
    expect(Object.keys(lock.files)).toContain('.atelier/guard.mjs');
    expect(lock.created).toEqual(['.agents/hooks.json', '.claude/settings.json', '.gitignore']);
    expect(files.exists(`${REPO}/.mcp.json`)).toBe(false);
    expect(files.exists(`${REPO}/.agents/mcp_config.json`)).toBe(false);
    expect(files.exists(`${REPO}/.codex`)).toBe(false);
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
    const lock = lockOf(files);
    expect(lock).toMatchObject({
      profile: 'ops',
      providers: { claude: { added: ['author-kit-item'], removed: ['infra'] } },
    });
    expect(lock.providers.claude?.skills).toEqual(['adapted', 'author-kit-item', 'writing']);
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
    expect(envelope.data).toMatchObject({
      profile: null,
      providers: { claude: ['adapted', 'writing'] },
    });
  });

  it.each([
    ['outside a repository root', { '.git/HEAD': undefined }, [], 'not-repo-root'],
    [
      'a lock from a newer kit',
      {
        'atelier.lock.json':
          '{"lockfileVersion":1,"version":"9.0.0","profile":null,"providers":{"claude":{"added":[],"removed":[],"skills":[]}},"files":{},"entries":[],"created":[]}',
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
      providers: { claude: { added: [], removed: [], skills: [] } },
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
    expect(lockOf(files).providers.claude?.added).toEqual([]);
  });

  it('still refuses an unknown skill named on the command line', async () => {
    const { envelope } = await run(machine({ 'package.json': '{}' }), '--add', 'renamed-skill');
    expect(envelope.refusals.map((r) => r.code)).toEqual(['unknown-skill']);
  });

  it('installs and reinstalls with a pre-release kit version', async () => {
    const files = machine({ 'package.json': '{}' });
    const line = readCommandLine(['install', '--claude'], () => command.flags);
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

  it('refuses to run with no provider and no lock, listing the provider flags', async () => {
    const files = machine({ 'package.json': '{}' });
    const { envelope, exit } = await runExact(files);
    expect(exit).toBe(2);
    expect(envelope.refusals).toEqual([
      { code: 'usage', message: 'name at least one provider: --claude, --antigravity, --codex' },
    ]);
    expect(files.changed).toEqual([]);
  });

  it('installs for Codex only: skill folders, its hooks and its ignore line, nothing else', async () => {
    const files = machine({ 'package.json': '{}' });
    const { exit } = await runExact(files, '--codex');
    expect(exit).toBe(0);
    expect(files.text(`${REPO}/.codex/skills/atelier/writing/SKILL.md`)).toContain('name: writing');
    expect(files.text(`${REPO}/.codex/skills/atelier/NOTICE.md`)).toContain(
      'skills/adapted/SKILL.md',
    );
    expect(files.exists(`${REPO}/.codex/skills/atelier/agents`)).toBe(false);
    expect(files.exists(`${REPO}/.claude`)).toBe(false);
    expect(files.exists(`${REPO}/.agents`)).toBe(false);
    const hooks = JSON.parse(files.text(`${REPO}/.codex/hooks.json`) ?? '{}') as {
      hooks: Record<string, { hooks: { command: string }[] }[]>;
    };
    const commands = Object.values(hooks.hooks).flatMap((g) =>
      g.flatMap((x) => x.hooks.map((h) => h.command)),
    );
    expect(new Set(commands)).toEqual(new Set([CODEX_GUARD_COMMAND]));
    expect(files.text(`${REPO}/.gitignore`)).toBe('/.codex/skills/atelier/\n');
    expect(Object.keys(lockOf(files).providers)).toEqual(['codex']);
  });

  it('puts different skills in different providers', async () => {
    const files = machine({ 'package.json': '{}' });
    const { exit } = await runExact(
      files,
      '--claude',
      '--codex',
      '--remove',
      'codex:adapted',
      '--add',
      'claude:author-kit-item',
    );
    expect(exit).toBe(0);
    expect(files.exists(`${REPO}/.codex/skills/atelier/adapted/SKILL.md`)).toBe(false);
    expect(files.exists(`${REPO}/.claude/skills/atelier/skills/adapted/SKILL.md`)).toBe(true);
    expect(files.exists(`${REPO}/.claude/skills/atelier/skills/author-kit-item/SKILL.md`)).toBe(
      true,
    );
    expect(files.exists(`${REPO}/.codex/skills/atelier/author-kit-item/SKILL.md`)).toBe(false);
    expect(lockOf(files).providers).toEqual({
      claude: {
        added: ['author-kit-item'],
        removed: [],
        skills: ['adapted', 'author-kit-item', 'writing'],
      },
      codex: { added: [], removed: ['adapted'], skills: ['writing'] },
    });
  });

  it.each([
    [['--add', 'writing', '--remove', 'codex:writing']],
    [['--remove', 'codex:writing', '--add', 'writing']],
  ])('lets a scoped --remove win over a global --add, in %j', async (choices) => {
    const files = machine({ 'package.json': '{}' });
    const { exit } = await runExact(files, '--claude', '--codex', ...choices);
    expect(exit).toBe(0);
    const providers = lockOf(files).providers;
    expect(providers.claude?.skills).toContain('writing');
    expect(providers.codex?.skills).not.toContain('writing');
  });

  it.each([
    [['--remove', 'author-kit-item', '--add', 'codex:author-kit-item']],
    [['--add', 'codex:author-kit-item', '--remove', 'author-kit-item']],
  ])('lets a scoped --add win over a global --remove, in %j', async (choices) => {
    const files = machine({ 'package.json': '{}' });
    const { exit } = await runExact(files, '--claude', '--codex', ...choices);
    expect(exit).toBe(0);
    const providers = lockOf(files).providers;
    expect(providers.claude?.skills).not.toContain('author-kit-item');
    expect(providers.codex?.skills).toContain('author-kit-item');
  });

  it('keeps the providers in the lock when a run names none', async () => {
    const files = machine({ 'package.json': '{}' });
    await runExact(files, '--codex');
    files.changed.length = 0;
    const { exit } = await runExact(files);
    expect(exit).toBe(0);
    expect(files.changed).toEqual([]);
  });

  it('removes a provider the run no longer names, with its tree, hooks and ignore line', async () => {
    const files = machine({ 'package.json': '{}', '.gitignore': 'node_modules/\n' });
    await runExact(files, '--claude', '--codex');
    expect(files.exists(`${REPO}/.codex/hooks.json`)).toBe(true);
    await runExact(files, '--claude');
    expect(files.exists(`${REPO}/.codex`)).toBe(false);
    expect(files.text(`${REPO}/.gitignore`)).toBe('node_modules/\n/.claude/skills/atelier/\n');
    expect(Object.keys(lockOf(files).providers)).toEqual(['claude']);
  });

  it.each([
    [['--claude', '--add', 'codex:writing'], 'names Codex, which this install does not select'],
    [['--claude', '--add', 'copilot:writing'], '"copilot" is not a provider'],
  ])('refuses %j as a usage error', async (argv, message) => {
    const files = machine({ 'package.json': '{}' });
    const { envelope, exit } = await runExact(files, ...argv);
    expect(exit).toBe(2);
    expect(envelope.refusals[0]?.message).toContain(message);
    expect(files.changed).toEqual([]);
  });

  it.each(
    readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('npx @corado-mx/atelier@<version> install'))
      .map((line) => [line.replace(/#.*/, '').trim().split(/\s+/).slice(3)]),
  )('accepts the README example install %j', async (argv) => {
    const files = machine({ 'package.json': '{}' });
    const { envelope } = await runExact(files, ...argv);
    expect(envelope.refusals.filter((r) => r.code === 'usage')).toEqual([]);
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
