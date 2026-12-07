// Packs @corado-mx/atelier with `pnpm pack`, unpacks the tarball, and runs its CLI as a user
// would: install into a scratch repository, doctor, then uninstall. The CLI runs with a temporary
// HOME and a PATH holding only a link to Node, so it never reads the machine's real config or
// runs host CLIs (Node's own folder can hold global npm bins such as `claude`).

import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** The package folder. */
const PACKAGE = join(import.meta.dirname, '..', '..');

const temp = mkdtempSync(join(tmpdir(), 'atelier-e2e-'));
const home = join(temp, 'home');
const unpacked = join(temp, 'unpacked');
const bin = join(temp, 'bin');
const scratchTmp = join(temp, 'tmp');
let tarball = '';

/** pnpm's home, cache, store, config and temporary files live in the temp folder, never the user's. */
const pnpmEnv = {
  PATH: process.env['PATH'] ?? '',
  HOME: home,
  TMPDIR: scratchTmp,
  XDG_CACHE_HOME: join(temp, 'cache'),
  XDG_CONFIG_HOME: join(temp, 'config'),
  XDG_DATA_HOME: join(temp, 'data'),
  XDG_STATE_HOME: join(temp, 'state'),
};

/**
 * Runs a program and returns what it printed.
 * @param program The program.
 * @param args Its arguments.
 * @param cwd Where to run it.
 * @param env Its environment.
 * @returns Exit code and output.
 */
function run(program: string, args: readonly string[], cwd: string, env: Record<string, string>) {
  const result = spawnSync(program, args, { cwd, env, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout,
    output: `${result.stdout}${result.stderr}`,
  };
}

/** The packed CLI's environment: only Node on PATH, and home and temporary files in the temp folder. */
const cliEnv = { PATH: bin, HOME: home, TMPDIR: scratchTmp };

/**
 * Runs the packed CLI in a repository, with only a link to Node on PATH.
 * @param repo The repository.
 * @param args CLI arguments.
 * @returns Exit code and output.
 */
function atelier(repo: string, ...args: string[]) {
  return run(
    process.execPath,
    [join(unpacked, 'package', 'dist', 'atelier.mjs'), ...args],
    repo,
    cliEnv,
  );
}

/**
 * Reads every file and folder below a repository, except `.git`.
 * @param root The repository.
 * @returns Bytes as base64 by path; folders map to `<dir>`.
 */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = relative(root, join(entry.parentPath, entry.name));
    if (path === '.git' || path.startsWith('.git/')) continue;
    out[path] = entry.isDirectory() ? '<dir>' : readFileSync(join(root, path)).toString('base64');
  }
  return out;
}

/**
 * Makes a scratch repository with the user's own files.
 * @param name Folder name.
 * @param files Files by path.
 * @returns The repository root.
 */
function scratch(name: string, files: Record<string, string>): string {
  const root = join(temp, name);
  mkdirSync(join(root, '.git'), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

beforeAll(() => {
  mkdirSync(home, { recursive: true });
  mkdirSync(unpacked, { recursive: true });
  mkdirSync(bin, { recursive: true });
  mkdirSync(scratchTmp, { recursive: true });
  symlinkSync(process.execPath, join(bin, 'node'));
  const packed = run('pnpm', ['pack', '--pack-destination', temp], PACKAGE, pnpmEnv);
  expect(packed.status, packed.output).toBe(0);
  tarball = readdirSync(temp).find((name) => name.endsWith('.tgz')) ?? '';
  const untar = run('tar', ['-xzf', join(temp, tarball), '-C', unpacked], temp, pnpmEnv);
  expect(untar.status, untar.output).toBe(0);
}, 300_000);

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe('the packed CLI', () => {
  it('keeps the temporary files of every program it runs inside the temp folder', () => {
    for (const env of [pnpmEnv, cliEnv]) {
      expect(relative(temp, env.TMPDIR).startsWith('..')).toBe(false);
      const probe = run(process.execPath, ['-p', 'require("node:os").tmpdir()'], temp, env);
      expect(probe.stdout.trim()).toBe(scratchTmp);
    }
  });

  it('ships the bundle, the kit and the licences, and nothing secret', () => {
    const listing = run('tar', ['-tzf', join(temp, tarball)], temp, pnpmEnv)
      .stdout.trim()
      .split('\n');
    for (const path of [
      'package/package.json',
      'package/LICENSE',
      'package/README.md',
      'package/dist/atelier.mjs',
      'package/kit/.atelier/guard.mjs',
      'package/kit/.claude-plugin/plugin.json',
      'package/kit/NOTICE.md',
      'package/kit/LICENSE',
      'package/kit/LICENSES/Apache-2.0.txt',
      'package/kit/skills/using-atelier/SKILL.md',
    ]) {
      expect(listing).toContain(path);
    }
    expect(listing.every((path) => path.startsWith('package/'))).toBe(true);
    for (const path of listing)
      expect(path).not.toMatch(
        /(^|\/)(\.env|\.npmrc|id_[a-z0-9]+)|\.(pem|key|p12)$|\/test\/|\/evals\//i,
      );
    const manifest = readFileSync(join(unpacked, 'package', 'package.json'), 'utf8');
    expect(manifest).not.toMatch(/"(catalog|workspace):/);
  });

  it.each([
    [
      'a TypeScript monorepo',
      {
        'package.json': '{}\n',
        'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
        'apps/web/package.json': '{}\n',
        '.gitignore': 'node_modules/\r\n/.agents/plugins/atelier/\r\n',
        '.claude/settings.json': '{\n\t"model": "mine"\n}\n',
      },
    ],
    [
      'an ops repository',
      {
        'infra/envs/prod/main.tf': '',
        '.mcp.json': '{\n  "mcpServers": {\n    "mine": {\n      "command": "x"\n    }\n  }\n}\n',
      },
    ],
  ])(
    'installs into %s for every provider, doctor is green, and uninstall restores it',
    (name, files) => {
      const repo = scratch(name.replaceAll(' ', '-'), files);
      const before = snapshot(repo);

      const installed = atelier(repo, 'install', '--claude', '--antigravity', '--codex', '--json');
      expect(installed.status, installed.output).toBe(0);
      const after = snapshot(repo);
      for (const path of [
        '.claude/skills/atelier/.claude-plugin/plugin.json',
        '.claude/skills/atelier/skills/using-atelier/SKILL.md',
        '.agents/plugins/atelier/.antigravity-plugin/plugin.json',
        '.agents/plugins/atelier/agents/reviewer.md',
        '.claude/settings.json',
        '.agents/hooks.json',
        '.codex/skills/atelier/using-atelier/SKILL.md',
        '.codex/hooks.json',
        '.atelier/guard.mjs',
        'atelier.lock.json',
      ]) {
        expect(Object.keys(after), path).toContain(path);
      }

      const doctor = atelier(repo, 'doctor', '--json');
      expect(doctor.status, doctor.output).toBe(0);
      expect(JSON.parse(doctor.stdout)).toMatchObject({
        ok: true,
        data: { installed: 'installed' },
        refusals: [],
      });

      const removed = atelier(repo, 'uninstall', '--json');
      expect(removed.status, removed.output).toBe(0);
      expect(snapshot(repo)).toEqual(before);
    },
  );
});
