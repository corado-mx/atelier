// A small kit and a repository in the in-memory file system, for unit tests of the commands.

import type { Context } from '../../src/cli/command.ts';
import { fakeFiles, type FakeFiles } from './fakes/files.ts';
import { fakePrograms, type Answer } from './fakes/programs.ts';

/** The kit folder in the fake file system. */
const KIT = '/kit';

/** The repository root in the fake file system. */
export const REPO = '/repo';

/**
 * Builds a SKILL.md.
 * @param name The skill name.
 * @param marker A `# profiles:` value, or undefined for a core skill.
 * @returns The text.
 */
function skill(name: string, marker?: string): string {
  const line = marker === undefined ? '' : `# profiles: ${marker}\n`;
  return `---\nname: ${name}\ndescription: Does ${name}. Use when testing.\n${line}---\n\n# ${name}\n`;
}

/** The kit's NOTICE.md: one Apache-2.0 row, one MIT glob row, one guard row. */
export const NOTICE = `# Notice

Third-party files.

| File | Source | Commit | License |
| ---- | ------ | ------ | ------- |
| \`skills/adapted/SKILL.md\` | upstream | abc | Apache-2.0, Example |
| \`skills/writing/references/*.md\` | other | def | MIT, Copyright (c) 2026 Someone |
| \`packages/guard/src/paths.ts\` | guard source | 123 | MIT, Copyright (c) 2026 Guard Person |
| \`skills/python/SKILL.md\` | py | 456 | MIT |
`;

/** The kit's files, by absolute path. */
const KIT_FILES: Readonly<Record<string, string>> = {
  [`${KIT}/skills/writing/SKILL.md`]: skill('writing'),
  [`${KIT}/skills/writing/references/short.md`]: 'Keep it short.\n',
  [`${KIT}/skills/adapted/SKILL.md`]: skill('adapted'),
  [`${KIT}/skills/python/SKILL.md`]: skill('python', 'app-python'),
  [`${KIT}/skills/infra/SKILL.md`]: skill('infra', 'platform ops'),
  [`${KIT}/skills/author-kit-item/SKILL.md`]: skill('author-kit-item', 'optional'),
  [`${KIT}/skills/author-kit-item/references/host-tools.json`]: JSON.stringify({
    actions: {
      'read-file': { 'claude-code': 'Read', antigravity: 'read_file' },
      'search-content': { 'claude-code': 'Grep', antigravity: null },
    },
  }),
  [`${KIT}/agents/reviewer.md`]:
    '---\nname: reviewer\ndescription: Reviews.\n# Claude names\ntools:\n  - Read\n  - Grep\nmodel: inherit\n---\n\nReview.\n',
  [`${KIT}/.claude-plugin/plugin.json`]: '{ "name": "atelier", "description": "The kit." }\n',
  [`${KIT}/NOTICE.md`]: NOTICE,
  [`${KIT}/LICENSE`]: 'MIT License\n',
  [`${KIT}/LICENSES/Apache-2.0.txt`]: 'Apache License 2.0\n',
  [`${KIT}/.atelier/guard.mjs`]: '// guard\n',
};

/**
 * Builds a fake file system holding the kit and a repository.
 * @param repo Repository files, by path relative to the root.
 * @returns The fake.
 */
export function machine(repo: Readonly<Record<string, string>> = {}): FakeFiles {
  return fakeFiles({
    ...KIT_FILES,
    [`${REPO}/.git/HEAD`]: 'ref: refs/heads/main\n',
    ...Object.fromEntries(Object.entries(repo).map(([path, text]) => [`${REPO}/${path}`, text])),
  });
}

/** Hosts as a machine with a recent Claude Code and no Antigravity CLI reports them. */
export const HOSTS: Readonly<Record<string, Answer>> = {
  claude: { stdout: '2.1.337 (Claude Code)\n' },
  agy: 'missing',
  codex: { stdout: 'codex-cli 0.174.0\n' },
};

/**
 * Builds a command context over a fake file system.
 * @param files The fake.
 * @param version The kit version.
 * @param hosts Answers for the host programs.
 * @returns The context.
 */
export function context(
  files: FakeFiles,
  version = '1.0.0',
  hosts: Readonly<Record<string, Answer>> = HOSTS,
): Context {
  return {
    cwd: REPO,
    ports: { files, programs: fakePrograms(hosts) },
    kit: { root: KIT, version },
  };
}
