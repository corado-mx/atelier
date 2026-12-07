// The real kit's skill metadata: every skill's profile line reads, and the profiles hold the
// skills the design puts in them.

import { describe, expect, it } from 'vitest';
import { realPorts } from '../../src/adapters.ts';
import { readCatalog } from '../../src/kit/catalog.ts';
import { resolveSelection } from '../../src/kit/profiles.ts';
import { KIT_ROOT } from '../src/scratch.ts';

const catalog = readCatalog(realPorts().files, { root: KIT_ROOT, version: '0.0.0' });

/**
 * Lists the skills a profile installs.
 * @param profile The profile.
 * @returns Skill names.
 */
function skillsOf(profile: Parameters<typeof resolveSelection>[1]['profile']): string[] {
  return resolveSelection(catalog.skills, { profile, added: [], removed: [] }).skills;
}

describe('the kit catalog', () => {
  it('puts python-guidelines only in app-python', () => {
    expect(skillsOf('app-python')).toContain('python-guidelines');
    for (const profile of ['platform', 'app-ts', 'ops', null] as const) {
      expect(skillsOf(profile)).not.toContain('python-guidelines');
    }
  });

  it('puts the infrastructure skills in platform and ops only', () => {
    for (const profile of ['platform', 'ops'] as const)
      expect(skillsOf(profile)).toContain('opentofu');
    expect(skillsOf('app-ts')).not.toContain('opentofu');
  });

  it('installs the core everywhere and author-kit-item only when added', () => {
    const core = skillsOf(null);
    expect(core).toEqual(
      expect.arrayContaining(['using-atelier', 'pr-review', 'testing-strategy', 'skill-evals']),
    );
    expect(core).not.toContain('author-kit-item');
  });
});
