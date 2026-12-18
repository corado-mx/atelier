import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import {
  PROFILES,
  readSkillSet,
  resolveSelection,
  type SkillEntry,
} from '../../src/kit/profiles.ts';

/** A kit with one skill of each kind. */
const SKILLS: readonly SkillEntry[] = [
  { name: 'core-a', set: { kind: 'core' } },
  { name: 'core-b', set: { kind: 'core' } },
  { name: 'py', set: { kind: 'profiles', profiles: ['app-python'] } },
  { name: 'infra', set: { kind: 'profiles', profiles: ['platform', 'ops'] } },
  { name: 'extra', set: { kind: 'optional' } },
];

describe('readSkillSet', () => {
  it('reads core, profiles and optional from the frontmatter comment', () => {
    expect(readSkillSet('---\nname: a\n---\nbody')).toEqual({ kind: 'core' });
    expect(readSkillSet('---\nname: a\n# profiles: platform ops\n---\n')).toEqual({
      kind: 'profiles',
      profiles: ['platform', 'ops'],
    });
    expect(readSkillSet('---\nname: a\n# profiles: optional\n---\n')).toEqual({ kind: 'optional' });
  });

  it('ignores a profiles line in the body', () => {
    expect(readSkillSet('---\nname: a\n---\n# profiles: ops\n')).toEqual({ kind: 'core' });
  });

  it('rejects an unknown profile and a repeated line', () => {
    expect(readSkillSet('---\n# profiles: web\n---\n')).toMatch(/names web/);
    expect(readSkillSet('---\n# profiles: ops\n# profiles: platform\n---\n')).toMatch(
      /more than one/,
    );
  });
});

describe('resolveSelection', () => {
  it('installs the core and the profile, plus added optional skills', () => {
    const { skills, refusals } = resolveSelection(SKILLS, {
      profile: 'ops',
      added: ['extra'],
      removed: [],
    });
    expect(skills).toEqual(['core-a', 'core-b', 'extra', 'infra']);
    expect(refusals).toEqual([]);
  });

  it('installs only the core without a profile', () => {
    expect(resolveSelection(SKILLS, { profile: null, added: [], removed: [] }).skills).toEqual([
      'core-a',
      'core-b',
    ]);
  });

  it('leaves out a removed profile skill', () => {
    const result = resolveSelection(SKILLS, { profile: 'platform', added: [], removed: ['infra'] });
    expect(result.skills).toEqual(['core-a', 'core-b']);
  });

  it('removes a core skill when asked, and names unknown skills', () => {
    const { skills, refusals } = resolveSelection(SKILLS, {
      profile: null,
      added: ['nope'],
      removed: ['core-a'],
    });
    expect(skills).toEqual(['core-b']);
    expect(refusals.map((r) => r.code)).toEqual(['unknown-skill']);
  });

  test.prop([
    fc.constantFrom(null, ...PROFILES),
    fc.subarray(SKILLS.map((s) => s.name)),
    fc.subarray(SKILLS.map((s) => s.name)),
  ])(
    'offers every core skill the selection does not leave out, and nothing it does',
    (profile, added, removed) => {
      const { skills } = resolveSelection(SKILLS, { profile, added, removed });
      for (const core of ['core-a', 'core-b'])
        expect(skills.includes(core)).toBe(!removed.includes(core));
      for (const name of removed) expect(skills).not.toContain(name);
    },
  );
});
