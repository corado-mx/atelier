import { describe, expect, it } from 'vitest';
import { carryNotices } from '../../src/kit/notice.ts';
import { NOTICE } from '../src/kit.ts';

describe('carryNotices', () => {
  it('keeps the rows for copied files and the licence texts they name', () => {
    const carried = carryNotices(
      NOTICE,
      { files: ['skills/adapted/SKILL.md', 'skills/writing/references/short.md'], bundled: [] },
      ['Apache-2.0'],
    );
    expect(carried.licenses).toEqual(['Apache-2.0']);
    expect(carried.notice).toContain('`skills/adapted/SKILL.md`');
    expect(carried.notice).toContain('`skills/writing/references/*.md`');
    expect(carried.notice).not.toContain('guard source');
    expect(carried.notice).toMatch(/^# Notice\n/);
  });

  it('ships no Apache text when only MIT rows apply', () => {
    const carried = carryNotices(NOTICE, { files: ['skills/python/SKILL.md'], bundled: [] }, [
      'Apache-2.0',
    ]);
    expect(carried.licenses).toEqual([]);
    expect(carried.notice).toContain('`skills/python/SKILL.md`');
  });

  it('carries rows for a bundled folder', () => {
    const carried = carryNotices(NOTICE, { files: [], bundled: ['packages/guard/'] }, []);
    expect(carried.notice).toContain('Guard Person');
  });

  it('ships nothing when no row applies', () => {
    expect(carryNotices(NOTICE, { files: ['skills/other/SKILL.md'], bundled: [] }, [])).toEqual({
      notice: undefined,
      licenses: [],
    });
  });
});
