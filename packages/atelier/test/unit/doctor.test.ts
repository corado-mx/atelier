import { describe, expect, it } from 'vitest';
import { COMMON_FLAGS, readCommandLine } from '../../src/cli/args.ts';
import { runnable, type Runnable } from '../../src/cli/command.ts';
import { doctor } from '../../src/commands/doctor.ts';
import { install } from '../../src/commands/install.ts';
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
async function installed(repo: Record<string, string> = { 'package.json': '{}' }) {
  const files = machine(repo);
  expect((await run(installCmd, files)).exit).toBe(0);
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
    files.write(`${REPO}/.atelier/guard.mjs`, '// edited\n');
    const { envelope, exit } = await run(doctorCmd, files);
    expect(exit).toBe(1);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['guard-bundle']);
  });

  it('fails when a hook registration is missing, in the root or a new package', async () => {
    const files = await installed();
    files.write(`${REPO}/packages/new/package.json`, '{}');
    const { envelope } = await run(doctorCmd, files);
    expect(envelope.refusals.map((r) => r.code)).toEqual(['registrations']);
    expect(envelope.refusals[0]?.message).toContain('packages/new/.claude/settings.json');
  });

  it('fails when Claude Code is older than the minimum, and only warns when it is missing', async () => {
    const files = await installed();
    const old = await run(doctorCmd, files, {
      claude: { stdout: '2.1.200 (Claude Code)' },
      agy: 'missing',
    });
    expect(old.envelope.refusals.map((r) => r.code)).toEqual(['claude-code']);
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
    );
    const other = await run(doctorCmd, files);
    expect(other.envelope.refusals[0]?.message).toContain('npx @corado-mx/atelier@0.9.0 doctor');
  });

  it('warns when the repository type differs from the installed profile', async () => {
    const files = await installed();
    files.write(`${REPO}/infra/main.tf`, '');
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
