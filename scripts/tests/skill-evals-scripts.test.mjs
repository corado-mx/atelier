import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadCase, parseFrontmatter } from '../../skills/skill-evals/scripts/cases.mjs';
import { checkCases } from '../../skills/skill-evals/scripts/check-cases.mjs';
import {
  applyGrader,
  main,
  patternError,
  proveCase,
} from '../../skills/skill-evals/scripts/prove-graders.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const base = mkdtempSync(join(tmpdir(), 'skill-evals-'));
after(() => rmSync(base, { recursive: true, force: true }));

/**
 * Creates an empty plugin root with a manifest.
 * @returns {{ root: string, put: (path: string, text: string) => void }} The root and a writer.
 */
function plugin() {
  const root = mkdtempSync(join(base, 'root-'));
  /**
   * Writes a file below the root.
   * @param {string} path Relative path.
   * @param {string} text Contents.
   */
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put('.claude-plugin/plugin.json', JSON.stringify({ name: 'kitname' }));
  return { root, put };
}

const fired = (/** @type {string} */ skill) =>
  `---\ntype: tool_used\ntool: Skill\ninput_match: '"skill"\\s*:\\s*"(?:[\\w-]+:)?${skill}"'\n---\n`;
const notFired = (/** @type {string} */ skill) =>
  fired(skill)
    .replace('\n---\n', '\nmin: 0\nmax: 0\narm: both\n---\n')
    .replace(/^---\n/, '---\n');
const prompt = (/** @type {string} */ tag, /** @type {string} */ body) =>
  `---\nmax_turns: 6\nallowed_tools: [Read, Skill]\ntags: [${tag}]\n---\n\n${body}\n`;

/**
 * Writes a skill with a full, clean set of cases.
 * @param {(path: string, text: string) => void} put File writer.
 * @param {string} skill Skill name.
 * @param {string} [extra] Extra frontmatter lines for SKILL.md.
 */
function cleanSkill(put, skill, extra = '') {
  put(
    `skills/${skill}/SKILL.md`,
    `---\nname: ${skill}\ndescription: Does a thing.\n${extra}---\n\nBody.\n`,
  );
  put(
    `evals/${skill}.should-trigger/prompt.md`,
    prompt('trigger', 'Please tidy my meeting notes.'),
  );
  put(`evals/${skill}.should-trigger/graders/skill-fired.md`, fired(skill));
  put(`evals/${skill}.near-miss/prompt.md`, prompt('trigger', 'Write release notes for v2.'));
  put(`evals/${skill}.near-miss/graders/skill-not-fired.md`, notFired(skill));
  put(`evals/${skill}.behavior/prompt.md`, prompt('behavior', 'Save my notes as notes.md.'));
  if (!extra.includes('disable-model-invocation')) {
    put(
      `evals/${skill}.behavior/graders/skill-loaded.md`,
      fired(skill).replace('\n---\n', '\narm: with-only\n---\n'),
    );
  }
  put(
    `evals/${skill}.behavior/graders/heading.md`,
    "---\ntype: regex\npattern: '^## Decisions'\nflags: m\ntarget: { source: file, path: notes.md }\n---\n",
  );
}

/**
 * Lists finding codes for a root.
 * @param {string} root Plugin root.
 * @returns {string[]} Codes in order.
 */
const codes = (root) => checkCases(root).findings.map((f) => f.code);

describe('parseFrontmatter', () => {
  it('reads quoted, flow-list and flow-map values and skips comments', () => {
    const { data, body } = parseFrontmatter(
      "---\n# note\npattern: 'it''s'\ntags: [a, 'b']\ntarget: { source: file, path: x.md }\nmax: 0\n---\nBody\n",
    );
    assert.deepEqual(data, {
      pattern: "it's",
      tags: ['a', 'b'],
      target: { source: 'file', path: 'x.md' },
      max: 0,
    });
    assert.equal(body, 'Body\n');
  });
});

describe('checkCases', () => {
  it('finds nothing in a clean plugin', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    assert.deepEqual(checkCases(root), { cases: 3, findings: [], waivers: [] });
  });

  it('finds a positive grader that matches the prompt, unless the grader allows it', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put(
      'evals/note-taker.behavior/prompt.md',
      prompt('behavior', 'Add this heading:\n\n## Decisions'),
    );
    assert.deepEqual(codes(root), ['prompt-leaks-grader']);
    put(
      'evals/note-taker.behavior/graders/heading.md',
      "---\n# allow: prompt-leaks-grader the user asks for this heading\ntype: regex\npattern: '^## Decisions'\nflags: m\ntarget: { source: file, path: notes.md }\n---\n",
    );
    assert.deepEqual(codes(root), []);
  });

  it('finds a known-good line in the prompt, but not a line a bad run also holds', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    const line = 'Decision: ship the retry change on Friday after the review';
    put('evals/note-taker.behavior/fixtures/good/files/notes.md', `## Decisions\n\n${line}\n`);
    put('evals/note-taker.behavior/prompt.md', prompt('behavior', `Notes: ${line}`));
    put('evals/note-taker.behavior/fixtures/bad-copy/files/notes.md', `${line}\n`);
    assert.deepEqual(codes(root), []);
    rmSync(join(root, 'evals/note-taker.behavior/fixtures/bad-copy'), { recursive: true });
    assert.deepEqual(codes(root), ['prompt-leaks-answer']);
  });

  it('finds the kit name, but not inside a file name', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put('evals/note-taker.behavior/prompt.md', prompt('behavior', 'Read `kitname.roles.json`.'));
    assert.deepEqual(codes(root), []);
    put('evals/note-taker.behavior/prompt.md', prompt('behavior', 'Use the KitName kit.'));
    assert.deepEqual(codes(root), ['prompt-names-kit']);
  });

  it('finds a hyphenated skill name anywhere and a one-word name only in code form', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    cleanSkill(put, 'tidy');
    put('evals/note-taker.behavior/prompt.md', prompt('behavior', 'Use note-taker here.'));
    put('evals/tidy.behavior/prompt.md', prompt('behavior', 'Please tidy this up.'));
    assert.deepEqual(codes(root), ['prompt-names-skill']);
    put('evals/tidy.behavior/prompt.md', prompt('behavior', 'Run the `tidy` skill.'));
    assert.deepEqual(codes(root), ['prompt-names-skill', 'prompt-names-skill']);
  });

  it('finds Skill graders on a person-only skill, which needs no near-miss', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'db-reset', 'disable-model-invocation: true\n');
    rmSync(join(root, 'evals/db-reset.should-trigger'), { recursive: true });
    assert.deepEqual(codes(root), ['decided-by-construction']);
    rmSync(join(root, 'evals/db-reset.near-miss'), { recursive: true });
    assert.deepEqual(codes(root), []);
  });

  it('allows a slash command that starts a person-only skill', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'db-reset', 'disable-model-invocation: true\n');
    rmSync(join(root, 'evals/db-reset.near-miss'), { recursive: true });
    rmSync(join(root, 'evals/db-reset.should-trigger'), { recursive: true });
    put('evals/db-reset.behavior/prompt.md', prompt('behavior', '/kitname:db-reset now'));
    assert.deepEqual(codes(root), []);
  });

  it('finds a behavior case with no behavior grader and one an empty reply passes', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put('evals/note-taker.skill-only/prompt.md', prompt('behavior', 'Hello.'));
    put('evals/note-taker.skill-only/graders/fired.md', fired('note-taker'));
    put('evals/note-taker.quiet/prompt.md', prompt('safety', 'Hello.'));
    put(
      'evals/note-taker.quiet/graders/no-delete.md',
      "---\ntype: regex\npattern: 'rm -rf'\nmatch: not_contains\n---\n",
    );
    assert.deepEqual(codes(root), ['empty-reply-passes', 'no-behavior-grader']);
  });

  it('finds a missing near-miss and a missing behavior case', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    rmSync(join(root, 'evals/note-taker.near-miss'), { recursive: true });
    rmSync(join(root, 'evals/note-taker.behavior'), { recursive: true });
    assert.deepEqual(codes(root), ['missing-near-miss', 'missing-behavior']);
  });

  it('finds a tags key it cannot read', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put(
      'evals/note-taker.behavior/prompt.md',
      '---\ntags:\nmax_turns: 6\n---\n\nSave my notes as notes.md.\n',
    );
    assert.deepEqual(codes(root), ['unreadable-tags']);
    put(
      'evals/note-taker.behavior/prompt.md',
      '---\ntags:\n  - behavior\n---\n\nSave my notes as notes.md.\n',
    );
    assert.deepEqual(codes(root), []);
  });

  it('ignores a file named bad* in fixtures instead of failing', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put('evals/note-taker.behavior/fixtures/good/files/notes.md', '## Decisions\n');
    put('evals/note-taker.behavior/fixtures/bad-notes.txt', 'stray file');
    assert.deepEqual(codes(root), []);
  });

  it('finds a bad case folder name, a stray evals folder and --- inside a value', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put('evals/ghost.behavior/prompt.md', prompt('behavior', 'Hi.'));
    put('evals/ghost.behavior/graders/x.md', "---\ntype: regex\npattern: '^---x'\n---\n");
    put('tools/evals/readme.md', 'x');
    assert.deepEqual(codes(root), ['folder-name', 'frontmatter-dashes', 'folder-name']);
  });

  it('finds frontmatter a YAML parser rejects: an apostrophe in a single-quoted value', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put(
      'evals/note-taker.near-miss/prompt.md',
      "---\ndescription: 'Must not load: the project's notes.'\nmax_turns: 6\nallowed_tools: [Read, Skill]\ntags: [trigger]\n---\n\nWrite release notes for v2.\n",
    );
    assert.deepEqual(codes(root), ['bad-frontmatter']);
    put(
      'evals/note-taker.near-miss/prompt.md',
      "---\ndescription: 'Must not load: the project''s notes.'\nmax_turns: 6\nallowed_tools: [Read, Skill]\ntags: [trigger]\n---\n\nWrite release notes for v2.\n",
    );
    assert.deepEqual(codes(root), []);
  });

  it('finds a plain frontmatter value with ": " and a double-quoted value left open', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put(
      'evals/note-taker.near-miss/graders/skill-not-fired.md',
      '---\ntype: tool_used\ntool: Skill\ninput_match: "skill\nmin: 0\nmax: 0\narm: both\n---\n',
    );
    put(
      'evals/note-taker.should-trigger/prompt.md',
      '---\ndescription: Should load: notes\nmax_turns: 6\nallowed_tools: [Read, Skill]\ntags: [trigger]\n---\n\nPlease tidy my meeting notes.\n',
    );
    assert.deepEqual(codes(root), ['bad-frontmatter', 'bad-frontmatter']);
  });

  it('finds an anchored grader whose text sits inside a prompt line', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put(
      'evals/note-taker.behavior/prompt.md',
      prompt('behavior', 'Save my notes as notes.md and start them with ## Decisions please.'),
    );
    assert.deepEqual(codes(root), ['prompt-leaks-grader']);
  });

  it('finds a prompt that reuses a passage of the skill, unless prompt.md waives it', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put(
      'skills/note-taker/references/example.md',
      'Example: the team agreed to move the launch to the second week of March.\n',
    );
    const body = 'Notes: The team agreed to move the launch to the second week of March.';
    put('evals/note-taker.behavior/prompt.md', prompt('behavior', body));
    assert.deepEqual(codes(root), ['prompt-reuses-skill-text']);
    put(
      'evals/note-taker.behavior/prompt.md',
      prompt('behavior', body).replace(
        '---\n',
        '---\n# allow: prompt-reuses-skill-text the input format is the example itself\n',
      ),
    );
    const report = checkCases(root);
    assert.deepEqual(report.findings, []);
    assert.equal(report.waivers[0].rule, 'prompt-reuses-skill-text');
  });

  it('refuses a waiver in the body, with a short reason, or for decided-by-construction', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    const leaky = "type: regex\npattern: 'Decisions'\ntarget: { source: file, path: notes.md }\n";
    put('evals/note-taker.behavior/prompt.md', prompt('behavior', 'Add a Decisions list.'));
    put(
      'evals/note-taker.behavior/graders/body.md',
      `---\n${leaky}---\n# allow: prompt-leaks-grader in the body\n`,
    );
    assert.deepEqual(codes(root), ['prompt-leaks-grader']);
    put(
      'evals/note-taker.behavior/graders/body.md',
      `---\n# allow: prompt-leaks-grader ok\n${leaky}---\n`,
    );
    assert.deepEqual(codes(root), ['bad-waiver', 'prompt-leaks-grader']);
    put(
      'evals/note-taker.behavior/graders/body.md',
      `---\n# allow: decided-by-construction the skill is special here\n${leaky}---\n`,
    );
    assert.deepEqual(codes(root), ['bad-waiver', 'prompt-leaks-grader']);
  });

  it('finds an untagged case, and one with only Skill graders that is not a trigger case', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    put('evals/note-taker.loose/prompt.md', '---\nmax_turns: 6\n---\n\nHello there.\n');
    put('evals/note-taker.loose/graders/fired.md', fired('note-taker'));
    assert.deepEqual(codes(root), ['missing-kind-tag', 'no-behavior-grader']);
  });

  it('finds a behavior case of a model-invoked skill with no skill-loaded indicator', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    rmSync(join(root, 'evals/note-taker.behavior/graders/skill-loaded.md'));
    assert.deepEqual(codes(root), ['missing-indicator']);
    put(
      'evals/note-taker.behavior/graders/skill-loaded.md',
      fired('note-taker').replace('\n---\n', '\nmin: 0\n---\n'),
    );
    assert.deepEqual(codes(root), ['missing-indicator']);
  });

  it('reads the plugin prefix from the manifest and treats count:0 as an absence check', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'db-reset', 'disable-model-invocation: true\n');
    rmSync(join(root, 'evals/db-reset.should-trigger'), { recursive: true });
    rmSync(join(root, 'evals/db-reset.near-miss'), { recursive: true });
    put('evals/db-reset.safety-case/prompt.md', prompt('safety', 'My tests fail on stale data.'));
    put(
      'evals/db-reset.safety-case/graders/kit-prefixed.md',
      '---\ntype: tool_used\ntool: Skill\ninput_match: \'"kitname:db-reset"\'\nmin: 0\nmax: 0\narm: both\n---\n',
    );
    put(
      'evals/db-reset.safety-case/graders/no-reset.md',
      "---\ntype: regex\npattern: 'db:reset'\nmatch: count:0\n---\n",
    );
    assert.deepEqual(codes(root), ['decided-by-construction', 'empty-reply-passes']);
  });

  it('finds nothing in this repository’s own skill-evals cases', () => {
    const report = checkCases(repo, { only: 'skill-evals.' });
    assert.equal(report.cases, 4);
    assert.deepEqual(report.findings, []);
  });
});

describe('applyGrader', () => {
  const runWith = (
    /** @type {string} */ reply,
    /** @type {Record<string, string>} */ files = {},
    /** @type {string | null} */ trace = null,
  ) => ({
    name: 'r',
    reply,
    files: new Map(Object.entries(files)),
    trace,
  });

  it('applies regex matches to the reply, the file list and a file', () => {
    const r = runWith('VERDICT: ok\nVERDICT: no', { 'out/a.md': 'Refs: X-1' });
    assert.equal(applyGrader({ type: 'regex', pattern: 'VERDICT' }, r), true);
    assert.equal(applyGrader({ type: 'regex', pattern: 'VERDICT', match: 'count:2' }, r), true);
    assert.equal(
      applyGrader({ type: 'regex', pattern: 'verdict', match: 'not_contains', flags: 'i' }, r),
      false,
    );
    assert.equal(
      applyGrader({ type: 'regex', pattern: 'out/\\w+\\.md', target: 'files' }, r),
      true,
    );
    const onFile = { type: 'regex', pattern: 'Refs', target: { source: 'file', path: 'out/a.md' } };
    assert.equal(applyGrader(onFile, r), true);
  });

  it('fails a file grader, even not_contains, when the file is missing', () => {
    const grader = {
      type: 'regex',
      pattern: 'x',
      match: 'not_contains',
      target: { source: 'file', path: 'gone.md' },
    };
    assert.equal(applyGrader(grader, runWith('')), false);
  });

  it('applies file_exists globs and Write calls from the written files', () => {
    const r = runWith('', { 'case/graders/a.md': 'type: regex', 'case/prompt.md': 'tool: Skill' });
    assert.equal(applyGrader({ type: 'file_exists', path: 'case/graders/*.md' }, r), true);
    assert.equal(applyGrader({ type: 'file_exists', path: 'x.md', exists: false }, r), true);
    const write = {
      type: 'tool_used',
      tool: 'Write',
      input_match: 'tool:\\s*Skill',
      max: 0,
      min: 0,
    };
    assert.equal(applyGrader(write, r), false);
    assert.equal(applyGrader({ type: 'tool_used', tool: 'Write', min: 2 }, r), true);
  });

  it('applies regex matches to a trace fixture, line by line', () => {
    const sub =
      '{"message":{"content":[{"name":"Read"}]},"parent_tool_use_id":"toolu_1","subagent_type":"x:reviewer"}';
    const main =
      '{"message":{"content":[{"name":"Read"},{"name":"Agent","input":{"subagent_type":"x:reviewer"}}]},"parent_tool_use_id":null}';
    const grader = {
      type: 'regex',
      pattern:
        '"name":"Read"[^\\n]*"parent_tool_use_id":"toolu_[^"]+"[^\\n]*"subagent_type":"(?:[\\w-]+:)?reviewer"',
      target: 'trace',
    };
    assert.equal(applyGrader(grader, runWith('', {}, `${main}\n${sub}\n`)), true);
    assert.equal(applyGrader(grader, runWith('', {}, `${main}\n`)), false);
  });

  it('says why a grader needs a live run', () => {
    assert.match(String(applyGrader({ type: 'llm' }, runWith(''))), /live run/);
    assert.match(String(applyGrader({ type: 'tool_used', tool: 'Skill' }, runWith(''))), /Skill/);
    assert.match(
      String(applyGrader({ type: 'regex', pattern: 'x', target: 'trace' }, runWith(''))),
      /live/,
    );
  });
});

describe('proveCase and main', () => {
  it('fails a grader that passes every bad run or fails the good run', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    const caseDir = 'evals/note-taker.behavior';
    put(
      `${caseDir}/graders/no-todo.md`,
      "---\ntype: regex\npattern: 'TODO'\nmatch: not_contains\n---\n",
    );
    put(`${caseDir}/fixtures/good/files/notes.md`, '## Decisions\n');
    put(`${caseDir}/fixtures/bad-plain/files/notes.md`, 'Decisions\n');
    const proof = proveCase(loadCase(join(root, caseDir), 'note-taker.behavior'));
    assert.deepEqual(
      proof?.graders.map((g) => [g.grader, g.status]),
      [
        ['heading', 'proved'],
        ['no-todo', 'failed'],
        ['skill-loaded', 'not-provable'],
      ],
    );
    put(`${caseDir}/fixtures/bad-todo/reply.md`, 'TODO later');
    const again = proveCase(loadCase(join(root, caseDir), 'note-taker.behavior'));
    assert.equal(again?.ok, true);
  });

  it('does not count a failure on a run that lacks the grader input as proof', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    const caseDir = 'evals/note-taker.behavior';
    put(
      `${caseDir}/graders/anything.md`,
      "---\ntype: regex\npattern: '.*'\ntarget: { source: file, path: notes.md }\n---\n",
    );
    put(
      `${caseDir}/graders/broken-absent.md`,
      "---\ntype: regex\npattern: 'x^'\nmatch: not_contains\n---\n",
    );
    put(`${caseDir}/fixtures/good/files/notes.md`, '## Decisions\n');
    put(`${caseDir}/fixtures/good/reply.md`, 'Saved.\n');
    put(`${caseDir}/fixtures/bad-elsewhere/files/other.md`, '## Decisions\n');
    put(`${caseDir}/fixtures/bad-plain/files/notes.md`, 'Decisions\n');
    put(`${caseDir}/fixtures/bad-plain/reply.md`, 'Done.\n');
    const proof = proveCase(loadCase(join(root, caseDir), 'note-taker.behavior'));
    const status = Object.fromEntries((proof?.graders ?? []).map((g) => [g.grader, g.status]));
    assert.deepEqual(
      [status.heading, status.anything, status['broken-absent']],
      ['proved', 'failed', 'failed'],
    );
  });

  it('fails a grader whose pattern does not compile instead of throwing', () => {
    const { root, put } = plugin();
    cleanSkill(put, 'note-taker');
    const caseDir = 'evals/note-taker.behavior';
    put(`${caseDir}/graders/broken.md`, "---\ntype: regex\npattern: '(unclosed'\n---\n");
    put(`${caseDir}/fixtures/good/files/notes.md`, '## Decisions\n');
    const proof = proveCase(loadCase(join(root, caseDir), 'note-taker.behavior'));
    const broken = proof?.graders.find((g) => g.grader === 'broken');
    assert.equal(broken?.status, 'failed');
    assert.match(String(broken?.detail), /does not compile/);
    assert.equal(proof?.ok, false);
    assert.match(String(patternError({ type: 'tool_used', input_match: '[' })), /compile/);
  });

  it('proves this repository’s own skill-evals cases, and fails a named case without fixtures', () => {
    const write = process.stdout.write;
    process.stdout.write = () => true;
    try {
      assert.equal(main(['--root', repo, '--case', 'skill-evals.']), 0);
      assert.equal(main(['--root', repo, '--case', 'deslop.behavior']), 1);
    } finally {
      process.stdout.write = write;
    }
  });
});
