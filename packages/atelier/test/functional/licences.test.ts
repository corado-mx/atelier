// An install must carry the NOTICE.md rows and licence texts of every adapted file it copies.
// This fails when an Apache-2.0-derived skill is installed without them.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROFILES } from '../../src/kit/profiles.ts';
import { parseLock } from '../../src/lock.ts';
import { KIT_ROOT, scratchRepo } from '../src/scratch.ts';

/** Rows of the repository's NOTICE.md: the paths each names and its licence. */
const ROWS = readFileSync(join(KIT_ROOT, 'NOTICE.md'), 'utf8')
  .split('\n')
  .filter((line) => line.startsWith('| `'))
  .map((line) => ({
    line,
    paths: [...(line.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ''),
    apache: (line.split('|').at(-2) ?? '').includes('Apache-2.0'),
  }));

/**
 * Tells whether a NOTICE path names a file of an installed skill.
 * @param path The row's path, which may end in a glob.
 * @param skills Installed skills.
 * @returns True when it does.
 */
function installed(path: string, skills: readonly string[]): boolean {
  return skills.some((skill) => path.startsWith(`skills/${skill}/`));
}

describe('licence carry-over', () => {
  it('the kit has Apache-2.0-derived skills, so this test is not empty', () => {
    expect(ROWS.some((row) => row.apache && row.paths.some((p) => p.startsWith('skills/')))).toBe(
      true,
    );
  });

  it.each([null, ...PROFILES])(
    'profile %s ships every needed NOTICE row and licence text',
    async (profile) => {
      using repo = scratchRepo();
      const providers = ['--claude', '--antigravity', '--codex'];
      const argv = ['install', ...providers, ...(profile === null ? [] : ['--profile', profile])];
      expect((await repo.cli(...argv)).exit).toBe(0);
      const lock = parseLock(repo.read('atelier.lock.json'));
      if (typeof lock === 'string') throw new Error(lock);
      const skills = lock.providers.claude?.skills ?? [];
      const needed = ROWS.filter((row) => row.paths.some((path) => installed(path, skills)));
      expect(needed.some((row) => row.apache)).toBe(true);
      for (const base of [
        '.claude/skills/atelier',
        '.agents/plugins/atelier',
        '.codex/skills/atelier',
      ]) {
        const notice = repo.read(`${base}/NOTICE.md`);
        for (const row of needed)
          expect(notice, `${base}: ${row.paths.join(', ')}`).toContain(row.line);
        const apache = join(repo.root, base, 'LICENSES', 'Apache-2.0.txt');
        expect(existsSync(apache), `${base} lacks LICENSES/Apache-2.0.txt`).toBe(true);
        expect(readFileSync(apache)).toEqual(
          readFileSync(join(KIT_ROOT, 'LICENSES', 'Apache-2.0.txt')),
        );
        expect(existsSync(join(repo.root, base, 'LICENSE'))).toBe(true);
      }
    },
  );

  it('ships the guard sources notices beside the committed guard', async () => {
    using repo = scratchRepo();
    expect((await repo.cli('install', '--claude', '--antigravity')).exit).toBe(0);
    const notice = repo.read('.atelier/NOTICE.md');
    for (const row of ROWS.filter((r) => r.paths.some((p) => p.startsWith('packages/guard/')))) {
      expect(notice).toContain(row.line);
    }
  });
});
