import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  checkSkills,
  parseFrontmatter,
} from '../../skills/author-kit-item/scripts/check-skills.mjs';

/** @type {string} */
let root;

const CHECK = '\n## Check\n\nRun the check.\n';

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
 * Writes a skill's SKILL.md plus one eval case with a grader, so only the rule under test fails.
 * @param {string} name Skill folder name.
 * @param {string} text SKILL.md contents.
 * @returns {void}
 */
function putSkill(name, text) {
  put(`skills/${name}/SKILL.md`, text);
  put(`evals/${name}.case/prompt.md`, 'Prompt.\n');
  put(`evals/${name}.case/graders/check.md`, '---\ntype: regex\n---\n');
}

/**
 * Builds a valid SKILL.md that ends with a check section.
 * @param {string} name Skill name.
 * @param {string} [body] Markdown body placed before the check section.
 * @param {string} [frontmatter] Extra frontmatter lines.
 * @returns {string} File contents.
 */
function skill(name, body = 'Body.\n', frontmatter = '') {
  return `---\nname: ${name}\ndescription: Does one thing. Use when that thing is needed.\n${frontmatter}---\n\n${body}${CHECK}`;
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
  it('passes a valid skill with a resolving link and a list value', () => {
    putSkill(
      'alpha',
      skill('alpha', 'See [rule](references/rule.md).\n', 'paths:\n  - src\n  - test\n'),
    );
    put('skills/alpha/references/rule.md', '# Rule\n');
    assert.deepEqual(codes(), []);
  });

  it('fails a name that does not match the folder', () => {
    putSkill('alpha', skill('beta'));
    assert.deepEqual(codes(), ['name-mismatch']);
  });

  it('fails a missing frontmatter block', () => {
    putSkill('alpha', `# No frontmatter\n${CHECK}`);
    assert.deepEqual(codes(), ['frontmatter-missing']);
  });

  it('fails a description of 1,024 characters or more', () => {
    putSkill('alpha', `---\nname: alpha\ndescription: ${'a'.repeat(1024)}\n---\n${CHECK}`);
    assert.deepEqual(codes(), ['description-too-long']);
  });

  it('fails a first-person description', () => {
    putSkill('alpha', `---\nname: alpha\ndescription: I write things.\n---\n${CHECK}`);
    assert.deepEqual(codes(), ['description-person']);
  });

  it('fails nested frontmatter values', () => {
    putSkill('alpha', skill('alpha', 'Body.\n', 'metadata:\n  owner: someone\n'));
    assert.deepEqual(codes(), ['frontmatter-yaml']);
  });

  it('fails unclosed quoted and flow values', () => {
    putSkill('alpha', skill('alpha', 'Body.\n', 'tags: [one, two\n'));
    putSkill('beta', skill('beta', 'Body.\n', 'hint: "not closed\n'));
    putSkill('gamma', skill('gamma', 'Body.\n', "hint: 'not closed\n"));
    assert.deepEqual(codes(), ['frontmatter-yaml', 'frontmatter-yaml', 'frontmatter-yaml']);
  });

  it('fails a skill with no body', () => {
    putSkill('alpha', '---\nname: alpha\ndescription: Does one thing.\n---\n\n');
    assert.deepEqual(codes(), ['body-empty']);
  });

  it('fails a skill whose last section is not a check, ignoring headings in code', () => {
    putSkill('alpha', `${skill('alpha')}\n## Notes\n\nMore.\n`);
    putSkill('beta', `${skill('beta')}\n\`\`\`md\n## Not a heading\n\`\`\`\n`);
    assert.deepEqual(codes(), ['check-section-missing']);
  });

  it('fails host tool names and passes plain action words', () => {
    putSkill('alpha', skill('alpha', 'Use the `Grep` tool.\n'));
    putSkill('beta', skill('beta', 'Call run_command to build.\n'));
    putSkill('gamma', skill('gamma', 'Read the file, then edit it and run the tests.\n'));
    assert.deepEqual(codes(), ['host-tool-name', 'host-tool-name']);
  });

  it('fails more than 200 lines and more than 20,000 bytes', () => {
    putSkill('alpha', skill('alpha', 'x\n'.repeat(201)));
    putSkill('beta', skill('beta', `${'y'.repeat(20001)}\n`));
    assert.deepEqual(codes(), ['too-many-bytes', 'too-many-lines']);
  });

  it('fails home and absolute paths in any Markdown file', () => {
    putSkill('alpha', skill('alpha', 'Write to ~/notes.\n'));
    put('skills/alpha/references/a.md', 'Open /Users/someone/file.\n');
    assert.deepEqual(codes(), ['personal-path', 'personal-path']);
  });

  it('lets a server-paths waiver allow /etc, /usr, /var, /var/tmp, /srv and /run', () => {
    const waiver = '# allow: server-paths writes files on the target server\n';
    putSkill('alpha', skill('alpha', 'Write `/etc/ssh/sshd_config.d/00-a.conf`.\n', waiver));
    put(
      'skills/alpha/references/a.md',
      'dest: /usr/local/bin/caddy\nRead /var/lib/caddy and /srv/www.\nScratch: /var/tmp/restore\nKey: /run/key\n',
    );
    assert.deepEqual(codes(), []);
  });

  for (const path of ['/tmp/out', '/private/x', '/opt/tool', '/mnt/data']) {
    it(`still flags ${path} under a server-paths waiver`, () => {
      const waiver = '# allow: server-paths writes files on the target server\n';
      putSkill('alpha', skill('alpha', `Save it to ${path}.\n`, waiver));
      assert.deepEqual(codes(), ['personal-path']);
    });
  }

  for (const text of [
    'Run `echo x >/tmp/x`.',
    'Read /etc/../tmp/x.',
    'Use /dev/shm/x.',
    'Set dir=/opt/y.',
    'Write "/mnt/z".',
    'Run `cat </tmp/x`.',
  ]) {
    it(`flags the path in ${JSON.stringify(text)} under a server-paths waiver`, () => {
      const waiver = '# allow: server-paths writes files on the target server\n';
      putSkill('alpha', skill('alpha', `${text}\n`, waiver));
      assert.deepEqual(codes(), ['personal-path']);
    });
  }

  it('allows sinks, URLs, closing tags, placeholders and regex groups under the waiver', () => {
    const waiver = '# allow: server-paths writes files on the target server\n';
    putSkill(
      'alpha',
      skill(
        'alpha',
        [
          'Probe with `curl -o /dev/null https://example.com/tmp/x`.',
          '<zone><interface name="tailscale0"/></zone>',
          'Run `node <this-skill-folder>/scripts/check.mjs`.',
          'Label `/srv/www(/.*)?` and read file:/run/key.',
          'Mount at `<mnt>/.autorelabel`; route 100.64.0.0/10.',
        ].join('\n'),
        waiver,
      ),
    );
    assert.deepEqual(codes(), []);
  });

  for (const path of ['/var/home/someone/notes', '/mnt/c/Users/someone/notes', '/home/someone']) {
    it(`flags the home folder in ${path}, with or without a waiver`, () => {
      const waiver = '# allow: server-paths writes files on the target server\n';
      putSkill('alpha', skill('alpha', `Open ${path}.\n`, waiver));
      putSkill('beta', skill('beta', `Open ${path}.\n`));
      const failures = checkSkills(root).failures.filter((f) => f.code === 'personal-path');
      assert.ok(failures.some((f) => f.skill === 'alpha' && /user folder/.test(f.message)));
      assert.ok(failures.some((f) => f.skill === 'beta' && /user folder/.test(f.message)));
    });
  }

  it('accepts a profiles line naming known profiles, or optional alone', () => {
    putSkill('alpha', skill('alpha', 'Body.\n', '# profiles: platform ops\n'));
    putSkill('beta', skill('beta', 'Body.\n', '# profiles: optional\n'));
    assert.deepEqual(codes(), []);
  });

  for (const [line, why] of [
    ['# profile: ops', 'misspelt marker'],
    ['#profiles: ops', 'no space after #'],
    ['# profiles: web', 'unknown profile'],
    ['# profiles: optional ops', 'optional mixed with a profile'],
    ['# profiles: ops\n# profiles: platform', 'two lines'],
  ]) {
    it(`fails a profiles line with a ${why}`, () => {
      putSkill('alpha', skill('alpha', 'Body.\n', `${line}\n`));
      assert.deepEqual(codes(), ['bad-profiles']);
    });
  }

  it('fails a waiver with an unknown rule or a short reason, and applies neither', () => {
    putSkill(
      'alpha',
      skill('alpha', 'Open /etc/hosts.\n', '# allow: user-paths needed for this\n'),
    );
    putSkill('beta', skill('beta', 'Open /etc/hosts.\n', '# allow: server-paths short\n'));
    assert.deepEqual(codes(), ['bad-waiver', 'bad-waiver', 'personal-path', 'personal-path']);
  });

  it('fails broken, absolute and escaping links, and ignores links in code', () => {
    putSkill(
      'alpha',
      skill(
        'alpha',
        '[a](missing.md) [b](/abs.md) [c](../beta/SKILL.md) [d](https://example.com) `[e](nope.md)`\n',
      ),
    );
    putSkill('beta', skill('beta'));
    assert.deepEqual(codes(), ['link-absolute', 'link-broken', 'link-outside-skill']);
  });

  it('reports eval-missing for every skill when there is no evals folder', () => {
    put('skills/alpha/SKILL.md', skill('alpha'));
    put('skills/beta/SKILL.md', skill('beta'));
    assert.deepEqual(codes(), ['eval-missing', 'eval-missing']);
  });

  it('requires a hub row and an eval case for every skill when both exist', () => {
    put('skills/using-atelier/SKILL.md', skill('using-atelier', '| `using-atelier` | x | y |\n'));
    put('skills/alpha/SKILL.md', skill('alpha'));
    put('evals/using-atelier.case/prompt.md', 'Prompt.\n');
    put('evals/using-atelier.case/graders/fired.md', '---\ntype: tool_used\n---\n');
    assert.deepEqual(codes(), ['eval-missing', 'routing-row-missing']);
  });

  it('fails an eval case with no graders, and accepts graders in case.yaml', () => {
    put('skills/alpha/SKILL.md', skill('alpha'));
    put('evals/alpha.no-graders/prompt.md', 'Prompt.\n');
    put('evals/alpha.yaml-graders/case.yaml', 'name: x\ngraders:\n  - name: y\n');
    assert.deepEqual(codes(), ['eval-graders-missing']);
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
