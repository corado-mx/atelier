import { describe, expect, it } from 'vitest';
import { install } from '../../src/commands/install.ts';
import { readCommandLine } from '../../src/cli/args.ts';
import { runnable } from '../../src/cli/command.ts';
import { COMMON_FLAGS } from '../../src/cli/args.ts';
import { parseLock } from '../../src/lock.ts';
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
          '{"lockfileVersion":1,"version":"9.0.0","profile":null,"added":[],"removed":[],"skills":[],"files":{}}',
      },
      [],
      'lock-newer',
    ],
    ['an unreadable lock', { 'atelier.lock.json': '{' }, [], 'lock-invalid'],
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

  it('refuses to overwrite a kit file someone edited, and writes nothing', async () => {
    const files = machine({ 'package.json': '{}' });
    await run(files);
    files.write(`${REPO}/.claude/skills/atelier/skills/writing/SKILL.md`, 'mine');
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
