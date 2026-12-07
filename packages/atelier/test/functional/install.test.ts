import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLock } from '../../src/lock.ts';
import { KIT_ROOT, scratchRepo } from '../src/scratch.ts';

/** The guard package's committed registrations, which install must reuse unchanged. */
const REGISTRATIONS = join(KIT_ROOT, 'packages', 'guard', 'registrations');

/**
 * Reads a JSON file.
 * @param path Absolute path.
 * @returns The value.
 */
function json(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

describe('atelier install', () => {
  it('writes each host tree, the committed guard and the guard package registrations', async () => {
    using repo = scratchRepo();
    const result = await repo.cli('install', '--claude', '--antigravity', '--json');
    expect(result.exit, result.stdout).toBe(0);
    expect(existsSync(join(repo.root, '.claude/skills/atelier/.claude-plugin/plugin.json'))).toBe(
      true,
    );
    expect(
      existsSync(join(repo.root, '.agents/plugins/atelier/.antigravity-plugin/plugin.json')),
    ).toBe(true);
    expect(
      existsSync(join(repo.root, '.agents/plugins/atelier/skills/using-atelier/SKILL.md')),
    ).toBe(true);
    expect(readFileSync(join(repo.root, '.atelier/guard.mjs'))).toEqual(
      readFileSync(join(KIT_ROOT, '.atelier/guard.mjs')),
    );
    expect(json(join(repo.root, '.claude/settings.json'))).toEqual(
      json(join(REGISTRATIONS, 'claude-settings.json')),
    );
    expect(json(join(repo.root, '.agents/hooks.json'))).toEqual(
      json(join(REGISTRATIONS, 'antigravity-workspace.hooks.json')),
    );
  });

  it('keeps the user own settings and ignore lines, and adds no MCP server', async () => {
    using repo = scratchRepo();
    repo.write('package.json', '{}\n');
    repo.write(
      '.claude/settings.json',
      '{\n  "model": "mine",\n  "hooks": {\n    "Stop": []\n  }\n}\n',
    );
    repo.write(
      '.mcp.json',
      '{\n  "mcpServers": {\n    "mine": {\n      "command": "x"\n    }\n  }\n}\n',
    );
    repo.write('.gitignore', 'node_modules/\n');
    expect((await repo.cli('install', '--claude', '--antigravity')).exit).toBe(0);
    const settings = json(join(repo.root, '.claude/settings.json'));
    expect(settings).toMatchObject({ model: 'mine' });
    expect(repo.read('.mcp.json')).toBe(
      '{\n  "mcpServers": {\n    "mine": {\n      "command": "x"\n    }\n  }\n}\n',
    );
    expect(existsSync(join(repo.root, '.agents/mcp_config.json'))).toBe(false);
    expect(repo.read('.gitignore')).toBe(
      'node_modules/\n/.claude/skills/atelier/\n/.agents/plugins/atelier/\n',
    );
    const again = await repo.cli('install', '--claude', '--antigravity', '--json');
    expect(JSON.parse(again.stdout)).toMatchObject({
      ok: true,
      data: { written: [], removed: [] },
    });
  });

  it('registers the root guard in every monorepo package', async () => {
    using repo = scratchRepo();
    repo.write('package.json', '{}\n');
    repo.write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    repo.write('packages/api/package.json', '{}\n');
    expect((await repo.cli('install', '--claude', '--antigravity')).exit).toBe(0);
    const text = repo.read('packages/api/.claude/settings.json');
    expect(text).toContain('${CLAUDE_PROJECT_DIR}/../../.atelier/guard.mjs');
    const lock = parseLock(repo.read('atelier.lock.json'));
    if (typeof lock === 'string') throw new Error(lock);
    expect(lock.entries.some((e) => e.file === 'packages/api/.claude/settings.json')).toBe(true);
  });

  it('records a hash for every kit file and merged entry', async () => {
    using repo = scratchRepo();
    expect(
      (await repo.cli('install', '--claude', '--antigravity', '--profile', 'platform')).exit,
    ).toBe(0);
    const lock = parseLock(repo.read('atelier.lock.json'));
    if (typeof lock === 'string') throw new Error(lock);
    expect(lock.profile).toBe('platform');
    expect(lock.providers.claude?.skills).toContain('opentofu');
    for (const [path, hash] of Object.entries(lock.files)) {
      expect(existsSync(join(repo.root, path)), path).toBe(true);
      expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
    expect(new Set(lock.entries.map((e) => e.file))).toEqual(
      new Set(['.claude/settings.json', '.agents/hooks.json', '.gitignore']),
    );
  });

  it('installs for Codex with the guard package registrations, and Codex finds its skills', async () => {
    using repo = scratchRepo();
    expect((await repo.cli('install', '--codex')).exit).toBe(0);
    expect(json(join(repo.root, '.codex/hooks.json'))).toEqual(
      json(join(REGISTRATIONS, 'codex-hooks.json')),
    );
    expect(repo.read('.codex/skills/atelier/using-atelier/SKILL.md')).toBe(
      readFileSync(join(KIT_ROOT, 'skills/using-atelier/SKILL.md'), 'utf8'),
    );
    expect(existsSync(join(repo.root, '.claude'))).toBe(false);
    expect(existsSync(join(repo.root, '.agents'))).toBe(false);
  });
});

describe('atelier doctor', () => {
  it('is green after install, with the real kit and guard', async () => {
    using repo = scratchRepo();
    repo.write('package.json', '{}\n');
    repo.write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    repo.write('packages/api/package.json', '{}\n');
    expect((await repo.cli('install', '--claude', '--antigravity', '--codex')).exit).toBe(0);
    const result = await repo.cli('doctor', '--json');
    expect(result.exit, result.stdout).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: true,
      command: 'doctor',
      data: { installed: 'installed', profile: 'app-ts' },
      refusals: [],
    });
  });
});

describe('atelier uninstall', () => {
  it('leaves a monorepo with user settings as it was, byte for byte', async () => {
    using repo = scratchRepo();
    const user: Record<string, string> = {
      'package.json': '{}\n',
      'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
      'packages/api/package.json': '{}\n',
      '.gitignore': 'node_modules/\n',
      '.claude/settings.json': '{\n  "hooks": {\n    "PreToolUse": []\n  }\n}\n',
    };
    for (const [path, text] of Object.entries(user)) repo.write(path, text);
    const before = repo.snapshot();
    expect((await repo.cli('install', '--claude', '--antigravity', '--codex')).exit).toBe(0);
    expect(repo.snapshot()).not.toEqual(before);
    const result = await repo.cli('uninstall', '--json');
    expect(result.exit, result.stdout).toBe(0);
    expect(repo.snapshot()).toEqual(before);
  });
});
