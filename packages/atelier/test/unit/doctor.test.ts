import { describe, expect, it } from 'vitest';
import { COMMON_FLAGS, readCommandLine } from '../../src/cli/args.ts';
import { runnable, type Runnable } from '../../src/cli/command.ts';
import { doctor } from '../../src/commands/doctor.ts';
import { install } from '../../src/commands/install.ts';
import { runCli } from '../../src/cli/run.ts';
import { COMMANDS } from '../../src/registry.ts';
import type { Answer } from '../src/fakes/programs.ts';
import { context, HOSTS, machine, REPO } from '../src/kit.ts';

/**
 * Runs a command on a fake machine.
 * @param command The command.
 * @param files The fake machine.
 * @param hosts Host program answers.
 * @param argv Flags.
 * @returns The envelope and exit code.
 */
async function run(
  command: Runnable,
  files: ReturnType<typeof machine>,
  hosts: Readonly<Record<string, Answer>> = HOSTS,
  ...argv: string[]
) {
  const line = readCommandLine([command.name, ...argv], () => command.flags);
  return command.execute(line, context(files, '1.0.0', hosts));
}

const installCmd = runnable(install, COMMON_FLAGS);
const doctorCmd = runnable(doctor, COMMON_FLAGS);

/**
 * Builds a machine with the kit installed.
 * @param repo Repository files before install.
 * @returns The machine.
 */
async function installed(
  repo: Record<string, string> = { 'package.json': '{}' },
  providers: readonly string[] = ['--claude', '--antigravity'],
) {
  const files = machine(repo);
  expect((await run(installCmd, files, HOSTS, ...providers)).exit).toBe(0);
  files.changed.length = 0;
  return files;
}

/**
 * Lists check ids by status.
 * @param data The doctor data.
 * @param status The status.
 * @returns The ids.
 */
function ids(data: unknown, status: string): string[] {
  const checks = (data as { checks: { id: string; status: string }[] }).checks;
  return checks.filter((c) => c.status === status).map((c) => c.id);
}

describe('doctor', () => {
  it('passes after install and writes nothing', async () => {
    const files = await installed();
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(0);
    expect(envelope.data).toMatchObject({
      installed: 'installed',
      profile: 'app-ts',
      detected: 'app-ts',
      hosts: { claude: '2.1.337', antigravity: null },
    });
    expect(ids(envelope.data, 'fail')).toEqual([]);
    expect(ids(envelope.data, 'warn')).toEqual(['antigravity']);
    expect(files.changed).toEqual([]);
  });

  it('reports a clone without skill files as not installed, not as an error', async () => {
    const files = await installed();
    for (const path of [...files.data.keys()]) {
      if (
        path.startsWith(`${REPO}/.claude/skills/`) ||
        path.startsWith(`${REPO}/.agents/plugins/`)
      ) {
        files.data.delete(path);
      }
    }
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(0);
    expect(envelope.data).toMatchObject({ installed: 'not-installed' });
    expect(envelope.warnings.map((w) => w.message)).toContain(
      'the skills are not installed in this clone; run npx @corado-mx/atelier@1.0.0 install',
    );
  });

  it('fails when the committed guard differs from this version', async () => {
    const files = await installed();
    files.write(`${REPO}/.atelier/guard.mjs`, '// edited\n', REPO);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['guard-bundle']);
  });

  it('fails when a hook registration is missing, in the root or a new package', async () => {
    const files = await installed({ 'package.json': '{"workspaces":["packages/*"]}' });
    files.write(`${REPO}/packages/new/package.json`, '{}', REPO);
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['registrations', 'lock-entries']);
    expect(envelope.refusals[0]?.message).toContain('packages/new/.claude/settings.json');
  });

  it('fails when Claude Code is older than the minimum, and only warns when it is missing', async () => {
    const files = await installed();
    const old = await run(doctorCmd, files, {
      claude: { stdout: '2.1.200 (Claude Code)' },
      agy: 'missing',
    });
    expect(old.envelope.refusals.map((r) => r.code)).toEqual(['claude']);
    const none = await run(doctorCmd, files, { claude: 'missing', agy: { stdout: 'agy 1.5.20' } });
    expect(none.exit).toBe(0);
    expect(none.envelope.data).toMatchObject({ hosts: { claude: null, antigravity: '1.5.20' } });
  });

  it('fails without a lock, and with a lock from another version', async () => {
    const bare = await run(doctorCmd, machine());
    expect(bare.exit).toBe(1);
    expect(bare.envelope.data).toMatchObject({ installed: 'no-lock' });
    const files = await installed();
    const lock = files.text(`${REPO}/atelier.lock.json`) ?? '';
    files.write(
      `${REPO}/atelier.lock.json`,
      lock.replace('"version": "1.0.0"', '"version": "0.9.0"'),
      REPO,
    );
    const other = await run(doctorCmd, files);
    expect(other.envelope.refusals[0]?.message).toContain('npx @corado-mx/atelier@0.9.0 doctor');
    expect(other.envelope.data).toMatchObject({ installed: 'other-version' });
  });

  /**
   * Rewrites a JSON file in the repository.
   * @param files The machine.
   * @param path Path relative to the root.
   * @param change Turns the parsed file into the new one.
   */
  function edit(
    files: Awaited<ReturnType<typeof installed>>,
    path: string,
    change: (doc: Record<string, unknown>) => unknown,
  ): void {
    const doc = JSON.parse(files.text(`${REPO}/${path}`) ?? '{}') as Record<string, unknown>;
    files.write(`${REPO}/${path}`, JSON.stringify(change(doc)), REPO);
  }

  it.each([
    [
      'an Antigravity guard that runs another script',
      '.agents/hooks.json',
      (d: Record<string, unknown>) => ({
        ...d,
        'atelier-guard': { PreToolUse: [{ type: 'command', command: 'node evil.mjs' }] },
      }),
    ],
    [
      'an emptied Antigravity guard',
      '.agents/hooks.json',
      (d: Record<string, unknown>) => ({ ...d, 'atelier-guard': {} }),
    ],
  ])('fails on %s', async (_name, path, change) => {
    const files = await installed();
    edit(files, path, change);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['registrations']);
    expect(envelope.refusals[0]?.message).toContain('was changed');
  });

  describe('with Codex', () => {
    it('passes, reports the Codex version and warns that Codex must trust the hooks', async () => {
      const files = await installed({ 'package.json': '{}' }, ['--codex']);
      const { envelope, exit } = await run(doctorCmd, files);
      expect(exit).toBe(0);
      expect(envelope.data).toMatchObject({ hosts: { codex: '0.174.0' } });
      expect(Object.keys((envelope.data as { hosts: object }).hosts)).toEqual(['codex']);
      expect(ids(envelope.data, 'warn')).toEqual(['codex-hook-trust']);
    });

    it('fails on a changed Codex hook', async () => {
      const files = await installed({ 'package.json': '{}' }, ['--codex']);
      edit(files, '.codex/hooks.json', (doc) => {
        const hooks = doc['hooks'] as Record<string, { hooks: { command: string }[] }[]>;
        const first = hooks['PreToolUse']?.[0]?.hooks[0];
        if (first !== undefined) first.command = 'node evil.mjs';
        return doc;
      });
      const { envelope } = await run(doctorCmd, files);
      expect(envelope.refusals.map((r) => r.code)).toEqual(['registrations']);
    });

    it('fails on an extra Codex hook group that runs the guard', async () => {
      const files = await installed({ 'package.json': '{}' }, ['--codex']);
      edit(files, '.codex/hooks.json', (doc) => {
        const hooks = doc['hooks'] as Record<string, unknown[]>;
        const stop = hooks['Stop'] ?? [];
        return { hooks: { ...hooks, Stop: [...stop, ...stop] } };
      });
      const { envelope } = await run(doctorCmd, files);
      expect(envelope.refusals.map((r) => r.code)).toEqual(['hook-tampering']);
      expect(envelope.refusals[0]?.message).toContain('.codex/hooks.json has 1 more hook groups');
    });

    it('fails on another hook that runs the guard file with a different command', async () => {
      const files = await installed({ 'package.json': '{}' }, ['--codex']);
      edit(files, '.codex/hooks.json', (doc) => {
        const hooks = doc['hooks'] as Record<string, unknown[]>;
        const extra = {
          hooks: [{ type: 'command', command: 'node .atelier/guard.mjs --host codex' }],
        };
        return { hooks: { ...hooks, Stop: [...(hooks['Stop'] ?? []), extra] } };
      });
      const { envelope } = await run(doctorCmd, files);
      expect(envelope.refusals.map((r) => r.code)).toEqual(['hook-tampering']);
      expect(envelope.refusals[0]?.message).toContain('.codex/hooks.json has 1 more hook groups');
    });

    it('fails on a top-level key Codex refuses in its hooks file', async () => {
      const files = await installed({ 'package.json': '{}' }, ['--codex']);
      edit(files, '.codex/hooks.json', (doc) => ({ ...doc, disabled: true }));
      const { envelope } = await run(doctorCmd, files);
      expect(envelope.refusals.map((r) => r.code)).toEqual(['hook-tampering']);
      expect(envelope.refusals[0]?.message).toContain('"disabled", which Codex refuses');
    });

    it.each([
      ['[features]\nhooks = false\n'],
      ['model = "x"\n\n[ features ]\n  codex_hooks = false # off\n'],
      ['features.hooks = false\n'],
      ['features = { web_search = true, hooks = false }\n'],
      ['features = {hooks=false}\n'],
      ['features={web_search=true,hooks=false}\n'],
    ])('fails when .codex/config.toml turns hooks off: %j', async (toml) => {
      const files = await installed(
        { 'package.json': '{"workspaces":["packages/*"]}', 'packages/api/package.json': '{}' },
        ['--codex'],
      );
      for (const path of [
        '.codex/config.toml',
        'packages/.codex/config.toml',
        'packages/api/.codex/config.toml',
      ]) {
        files.write(`${REPO}/${path}`, toml, REPO);
        const { envelope } = await run(doctorCmd, files);
        expect(envelope.refusals.map((r) => r.code)).toEqual(['hook-tampering']);
        expect(envelope.refusals[0]?.message).toContain(`${path} turns Codex hooks off`);
        files.data.delete(`${REPO}/${path}`);
      }
    });

    it.each([
      ['[features]\nhooks = true\n'],
      ['[profiles.x.features]\nhooks = false\n'],
      ['[features]\nweb_search = false\n'],
      ['[other]\nhooks = false\n'],
      ['features = {xhooks=false}\n'],
    ])('passes a .codex/config.toml that leaves hooks on: %j', async (toml) => {
      const files = await installed({ 'package.json': '{}' }, ['--codex']);
      files.write(`${REPO}/.codex/config.toml`, toml, REPO);
      const { envelope } = await run(doctorCmd, files);
      expect(envelope.refusals).toEqual([]);
    });

    it('checks only the selected providers', async () => {
      const files = await installed({ 'package.json': '{}' }, ['--codex']);
      files.write(`${REPO}/.claude/settings.json`, '{"disableAllHooks":true}', REPO);
      files.write(`${REPO}/.claude/settings.local.json`, '{"disableAllHooks":true}', REPO);
      files.write(`${REPO}/.claude/skills/atelier/hooks/hooks.json`, '{}', REPO);
      const { exit } = await run(doctorCmd, files, { codex: { stdout: 'codex-cli 0.174.0' } });
      expect(exit).toBe(0);
    });
  });

  it('fails when settings turn hooks off or add another guard hook', async () => {
    const files = await installed();
    edit(files, '.claude/settings.json', (doc) => {
      const hooks = doc['hooks'] as Record<string, unknown[]>;
      const extra = {
        matcher: 'Read',
        hooks: [
          {
            type: 'command',
            command: 'node',
            args: ['${CLAUDE_PROJECT_DIR}/.atelier/guard.mjs', '--off'],
          },
        ],
      };
      return {
        ...doc,
        disableAllHooks: true,
        hooks: { ...hooks, PreToolUse: [...(hooks['PreToolUse'] ?? []), extra] },
      };
    });
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['hook-tampering']);
    expect(envelope.refusals[0]?.message).toContain('disableAllHooks');
    expect(envelope.refusals[0]?.message).toContain('1 more hook groups');
  });

  it('fails when the lock no longer lists its skills or entries', async () => {
    const files = await installed();
    edit(files, 'atelier.lock.json', (doc) => ({
      ...doc,
      providers: {
        ...(doc['providers'] as object),
        claude: { added: [], removed: [], skills: [] },
      },
      entries: [],
    }));
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code).sort()).toEqual(['lock-entries', 'selection']);
  });

  it('fails, listing the paths, when only some skill files are missing', async () => {
    const files = await installed();
    files.data.delete(`${REPO}/.claude/skills/atelier/skills/writing/SKILL.md`);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.data).toMatchObject({ installed: 'installed' });
    expect(envelope.refusals[0]?.message).toContain(
      'missing: .claude/skills/atelier/skills/writing/SKILL.md',
    );
  });

  it('reports a settings file that is not valid JSON as its own failure', async () => {
    const files = await installed();
    files.write(`${REPO}/.claude/settings.json`, '{ nope', REPO);
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['shared-files']);
    expect(envelope.refusals[0]?.message).toBe(
      '.claude/settings.json is not valid JSON; fix it by hand',
    );
  });

  it.each([
    [
      'a plugin hooks file',
      '.claude/skills/atelier/hooks/hooks.json',
      'registers hooks the guard does not control',
    ],
    ['an extra skill', '.agents/plugins/atelier/skills/evil/SKILL.md', 'skills/evil/SKILL.md'],
    ['an extra file beside the guard', '.atelier/other.mjs', '.atelier/other.mjs'],
  ])('fails on %s in a kit folder', async (_name, path, message) => {
    const files = await installed();
    files.write(`${REPO}/${path}`, '{}', REPO);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['kit-folders']);
    expect(envelope.refusals[0]?.message).toContain(message);
  });

  it('fails on a plugin hooks file even in a clone without the skills', async () => {
    const files = await installed();
    for (const path of [...files.data.keys()]) {
      if (
        path.startsWith(`${REPO}/.claude/skills/`) ||
        path.startsWith(`${REPO}/.agents/plugins/`)
      ) {
        files.data.delete(path);
      }
    }
    files.write(`${REPO}/.claude/skills/atelier/hooks/hooks.json`, '{}', REPO);
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['kit-folders']);
  });

  it('fails on local settings that turn hooks off, at the root or in a package', async () => {
    const files = await installed({
      'package.json': '{"workspaces":["packages/*"]}',
      'packages/api/package.json': '{}',
    });
    for (const path of [
      '.claude/settings.local.json',
      'packages/api/.claude/settings.local.json',
    ]) {
      files.write(`${REPO}/${path}`, '{"disableAllHooks":true}', REPO);
      const { envelope } = await run(doctorCmd, files);
      expect(envelope.refusals.map((r) => r.code)).toEqual(['hook-tampering']);
      expect(envelope.refusals[0]?.message).toContain(`${path} sets disableAllHooks`);
      files.data.delete(`${REPO}/${path}`);
    }
  });

  it('fails, reading nothing, when a kit folder is a symbolic link', async () => {
    const files = await installed();
    files.link(`${REPO}/.atelier`);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['unsafe-path']);
    expect(envelope.refusals[0]?.message).toContain('.atelier is a symbolic link');
  });

  it('fails when the lock adds a skill the kit does not have', async () => {
    const files = await installed();
    edit(files, 'atelier.lock.json', (doc) => ({
      ...doc,
      providers: {
        ...(doc['providers'] as object),
        claude: { added: ['ghost-skill'], removed: [], skills: [] },
      },
    }));
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toContain('selection');
    expect(envelope.refusals.find((r) => r.code === 'selection')?.message).toContain('ghost-skill');
  });

  it('fails when the lock records another hash for a kit file', async () => {
    const files = await installed();
    edit(files, 'atelier.lock.json', (doc) => ({
      ...doc,
      files: { ...(doc['files'] as Record<string, string>), '.atelier/guard.mjs': 'sha256:0' },
    }));
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['lock-files']);
  });

  it('fails, naming it, when a skill file was edited', async () => {
    const files = await installed();
    files.write(`${REPO}/.agents/plugins/atelier/skills/writing/SKILL.md`, 'mine', REPO);
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['skill-files']);
    expect(envelope.refusals[0]?.message).toContain(
      'edited by hand: .agents/plugins/atelier/skills/writing/SKILL.md',
    );
  });

  it('fails when another Antigravity hook group runs the guard', async () => {
    const files = await installed();
    edit(files, '.agents/hooks.json', (doc) => ({
      ...doc,
      mine: { Stop: [{ type: 'command', command: 'node .atelier/guard.mjs --host antigravity' }] },
    }));
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['hook-tampering']);
    expect(envelope.refusals[0]?.message).toContain('from mine too');
  });

  it('fails when a kit file is a symbolic link', async () => {
    const files = await installed();
    files.link(`${REPO}/.atelier/guard.mjs`);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['unsafe-path']);
    expect(envelope.refusals[0]?.message).toContain('.atelier/guard.mjs is a symbolic link');
  });

  it('prints a file name with control characters escaped, so no line can be rewritten', async () => {
    const files = await installed();
    files.write(`${REPO}/.atelier/x\u001b[2K\rok  kit-folders.mjs`, '', REPO);
    const result = await runCli(['doctor'], context(files), COMMANDS);
    expect(result.exit).toBe(1);
    for (const out of [result.stdout, result.stderr]) {
      const controls = Array.from({ length: out.length }, (_, k) => out.charCodeAt(k)).filter(
        (code) => code !== 0x0a && (code < 0x20 || code === 0x7f),
      );
      expect(controls).toEqual([]);
      expect(out).toContain('x\\u001b[2K\\u000dok  kit-folders.mjs');
    }
  });

  it('warns when the repository type differs from the installed profile', async () => {
    const files = await installed();
    files.write(`${REPO}/infra/main.tf`, '', REPO);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(0);
    expect(ids(envelope.data, 'warn')).toContain('repo-type');
  });

  it('refuses outside a repository root', async () => {
    const files = machine();
    files.data.delete(`${REPO}/.git/HEAD`);
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['not-repo-root']);
  });
});
