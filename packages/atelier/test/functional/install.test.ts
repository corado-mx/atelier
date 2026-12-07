import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLock } from '../../src/lock.ts';
import { KIT_ROOT, scratchRepo } from '../src/scratch.ts';

describe('atelier install', () => {
  it('writes each host tree and the guard byte for byte from the kit', async () => {
    using repo = scratchRepo();
    const result = await repo.cli('install', '--json');
    expect(result.exit, result.stdout).toBe(0);
    expect(existsSync(join(repo.root, '.claude/skills/atelier/.claude-plugin/plugin.json'))).toBe(
      true,
    );
    expect(
      existsSync(join(repo.root, '.agents/plugins/atelier/.antigravity-plugin/plugin.json')),
    ).toBe(true);
    expect(repo.read('.agents/plugins/atelier/skills/using-atelier/SKILL.md')).toBe(
      readFileSync(join(KIT_ROOT, 'skills/using-atelier/SKILL.md'), 'utf8'),
    );
    expect(readFileSync(join(repo.root, '.atelier/guard.mjs'))).toEqual(
      readFileSync(join(KIT_ROOT, '.atelier/guard.mjs')),
    );
    const again = await repo.cli('install', '--json');
    expect(JSON.parse(again.stdout)).toMatchObject({
      ok: true,
      data: { written: [], removed: [] },
    });
  });

  it('records a hash for every kit file', async () => {
    using repo = scratchRepo();
    expect((await repo.cli('install', '--profile', 'platform')).exit).toBe(0);
    const lock = parseLock(repo.read('atelier.lock.json'));
    if (typeof lock === 'string') throw new Error(lock);
    expect(lock.profile).toBe('platform');
    expect(lock.skills).toContain('opentofu');
    for (const [path, hash] of Object.entries(lock.files)) {
      expect(existsSync(join(repo.root, path)), path).toBe(true);
      expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });
});
