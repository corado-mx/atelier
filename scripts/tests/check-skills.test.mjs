import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { checkSkills, parseFrontmatter } from '../../skills/author-kit-item/scripts/check-skills.mjs';

/** @type {string} */
let root;

/**
 * Writes a file below the temporary root, creating folders as needed.
 * @param {string} path Path relative to the root.
 * @param {string} text File contents.
 * @returns {void}
 */
function put(path, text) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

/**
 * Builds a valid SKILL.md.
 * @param {string} name Skill name.
 * @param {string} [body] Markdown body.
 * @returns {string} File contents.
 */
function skill(name, body = 'Body.\n') {
  return `---\nname: ${name}\ndescription: Does one thing. Use when that thing is needed.\n---\n\n${body}`;
}

/**
 * Returns the failure codes for the current root.
 * @returns {string[]} Codes, sorted.
 */
function codes() {
  return checkSkills(root)
    .failures.map((failure) => failure.code)
    .sort();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'check-skills-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('checkSkills', () => {
  it('passes a valid skill with a resolving link', () => {
    put('skills/alpha/SKILL.md', skill('alpha', 'See [rule](references/rule.md).\n'));
    put('skills/alpha/references/rule.md', '# Rule\n');
    assert.deepEqual(codes(), []);
  });

  it('fails a name that does not match the folder', () => {
    put('skills/alpha/SKILL.md', skill('beta'));
    assert.deepEqual(codes(), ['name-mismatch']);
  });

  it('fails a missing frontmatter block', () => {
    put('skills/alpha/SKILL.md', '# No frontmatter\n');
    assert.deepEqual(codes(), ['frontmatter-missing']);
  });

  it('fails a description of 1,024 characters or more', () => {
    put('skills/alpha/SKILL.md', `---\nname: alpha\ndescription: ${'a'.repeat(1024)}\n---\n`);
    assert.deepEqual(codes(), ['description-too-long']);
  });

  it('fails a first-person description', () => {
    put('skills/alpha/SKILL.md', '---\nname: alpha\ndescription: I write things.\n---\n');
    assert.deepEqual(codes(), ['description-person']);
  });

  it('fails more than 200 lines and more than 20,000 bytes', () => {
    put('skills/alpha/SKILL.md', skill('alpha', 'x\n'.repeat(201)));
    put('skills/beta/SKILL.md', skill('beta', `${'y'.repeat(20001)}\n`));
    assert.deepEqual(codes(), ['too-many-bytes', 'too-many-lines']);
  });

  it('fails home and absolute paths in any Markdown file', () => {
    put('skills/alpha/SKILL.md', skill('alpha', 'Write to ~/notes.\n'));
    put('skills/alpha/references/a.md', 'Open /Users/someone/file.\n');
    assert.deepEqual(codes(), ['personal-path', 'personal-path']);
  });

  it('fails broken, absolute and escaping links, and ignores links in code', () => {
    put(
      'skills/alpha/SKILL.md',
      skill(
        'alpha',
        '[a](missing.md) [b](/abs.md) [c](../beta/SKILL.md) [d](https://example.com) `[e](nope.md)`\n',
      ),
    );
    put('skills/beta/SKILL.md', skill('beta'));
    assert.deepEqual(codes(), ['link-absolute', 'link-broken', 'link-outside-skill']);
  });

  it('requires a hub row and an eval case for every skill when both exist', () => {
    put('skills/using-atelier/SKILL.md', skill('using-atelier', '| `using-atelier` | x | y |\n'));
    put('skills/alpha/SKILL.md', skill('alpha'));
    put('evals/using-atelier.case/prompt.md', 'Prompt.\n');
    assert.deepEqual(codes(), ['eval-missing', 'routing-row-missing']);
  });
});

describe('parseFrontmatter', () => {
  it('flags an unquoted colon-space and accepts the quoted form', () => {
    assert.equal(parseFrontmatter('description: Use when: always').problems.length, 1);
    const quoted = parseFrontmatter('description: "Use when: always"');
    assert.deepEqual(quoted.problems, []);
    assert.equal(quoted.values.get('description'), 'Use when: always');
  });

  it('reads folded block values', () => {
    const parsed = parseFrontmatter('description: >\n  Line one\n  line two');
    assert.equal(parsed.values.get('description'), 'Line one line two');
  });
});
