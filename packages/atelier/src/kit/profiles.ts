// Which skills a repository gets: the core always, one profile for its type, and the optional
// skills someone adds. A skill names its profiles in its SKILL.md frontmatter with a comment line,
// `# profiles: platform ops`, or `# profiles: optional`; a skill without the line is core.

import type { Notice } from '../cli/notice.ts';

/** Repository types, one profile each. */
export const PROFILES = ['platform', 'app-ts', 'app-python', 'ops'] as const;

/** One profile. */
export type Profile = (typeof PROFILES)[number];

/** Where a skill belongs. */
export type SkillSet =
  | { readonly kind: 'core' }
  | { readonly kind: 'optional' }
  | { readonly kind: 'profiles'; readonly profiles: readonly Profile[] };

/** A skill and where it belongs. */
export interface SkillEntry {
  /** The skill's folder name. */
  readonly name: string;
  /** Where it belongs. */
  readonly set: SkillSet;
}

/** The skills a repository asked for. */
export interface Selection {
  /** The profile, or null for the core only. */
  readonly profile: Profile | null;
  /** Skills added beyond the profile, sorted. */
  readonly added: readonly string[];
  /** Profile skills left out, sorted. */
  readonly removed: readonly string[];
}

/**
 * Tells whether a name is a profile.
 * @param name Any text.
 * @returns True for a profile name.
 */
export function isProfile(name: unknown): name is Profile {
  return PROFILES.some((profile) => profile === name);
}

/**
 * Reads where a skill belongs from its SKILL.md.
 * @param text The SKILL.md text.
 * @returns The set, or a message when the marker line is wrong.
 */
export function readSkillSet(text: string): SkillSet | string {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const lines = block.split(/\r?\n/).filter((line) => /^#\s*profiles\s*:/.test(line));
  if (lines.length === 0) return { kind: 'core' };
  if (lines.length > 1) return 'more than one "# profiles:" line';
  const names = (lines[0] ?? '')
    .replace(/^#\s*profiles\s*:/, '')
    .trim()
    .split(/\s+/);
  if (names.length === 1 && names[0] === 'optional') return { kind: 'optional' };
  const unknown = names.filter((name) => !isProfile(name));
  if (unknown.length > 0 || names.length === 0) {
    return `"# profiles:" names ${unknown.join(', ') || 'nothing'}; use ${PROFILES.join(', ')} or optional`;
  }
  return { kind: 'profiles', profiles: names.filter(isProfile) };
}

/**
 * Tells whether a skill is in a profile's default set.
 * @param skill The skill.
 * @param profile The profile, or null for the core only.
 * @returns True for core skills and the profile's own.
 */
function inProfile(skill: SkillEntry, profile: Profile | null): boolean {
  if (skill.set.kind === 'core') return true;
  if (skill.set.kind === 'optional' || profile === null) return false;
  return skill.set.profiles.includes(profile);
}

/**
 * Resolves a selection into skill names.
 * @param skills Every skill in the kit.
 * @param selection What the repository asked for.
 * @returns The skills to install, sorted, and every refusal: an unknown skill, or a core skill
 *   someone tried to remove.
 */
export function resolveSelection(
  skills: readonly SkillEntry[],
  selection: Selection,
): { skills: string[]; refusals: Notice[] } {
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  const refusals: Notice[] = [];
  for (const name of [...selection.added, ...selection.removed]) {
    if (!byName.has(name)) {
      refusals.push({ code: 'unknown-skill', message: `the kit has no skill named "${name}"` });
    }
  }
  for (const name of selection.removed) {
    if (byName.get(name)?.set.kind === 'core') {
      refusals.push({
        code: 'core-skill',
        message: `"${name}" is a core skill; core skills and guards cannot be removed`,
      });
    }
  }
  const chosen = skills
    .filter((skill) => inProfile(skill, selection.profile) || selection.added.includes(skill.name))
    .filter((skill) => skill.set.kind === 'core' || !selection.removed.includes(skill.name))
    .map((skill) => skill.name)
    .sort();
  return { skills: chosen, refusals };
}
