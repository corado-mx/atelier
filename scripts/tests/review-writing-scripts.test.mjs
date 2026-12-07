import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import {
  checkText,
  longSentencePattern,
  phrasePattern,
} from '../../skills/deslop/scripts/slop-check.mjs';
import { checkComment } from '../../skills/leaving-pr-comments/scripts/check-comment.mjs';
import { checkFindings } from '../../skills/pr-review/scripts/check-findings.mjs';
import { compareModels } from '../../skills/pr-review/scripts/models.mjs';
import {
  MARKER,
  addedLines,
  buildPackage,
  effectiveLines,
  parseNumstat,
  selectPanel,
} from '../../skills/pr-review/scripts/review-package.mjs';

const dir = mkdtempSync(join(tmpdir(), 'review-writing-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// Keep every git call in these tests away from the user's and the system's git config.
process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = '1';

const SLOP = [
  '## Summary',
  '',
  'Great question! In this PR, we add a robust retry layer — it really helps. 🚀',
  '',
  'This change is not just a refactor but a whole new way of thinking about how requests are retried across every single service that we own and run today.',
  '',
  'Hope this helps!',
].join('\n');

const CLEAN = [
  'Retries failed GET and PUT requests 3 times, waiting 1, 2 and 4 seconds.',
  '',
  '- The client never retries POST, so it cannot create an order twice.',
  '- `RETRY_LIMIT` sets the limit. Requests time out after 30 seconds.',
  '',
  'Fixes #412.',
].join('\n');

/**
 * Reads a grader's `pattern` value from its YAML frontmatter (single-quoted).
 * @param {string} file Grader file path.
 * @returns {string} The pattern.
 */
function graderPattern(file) {
  const match = /^pattern: '((?:[^']|'')*)'$/m.exec(readFileSync(file, 'utf8'));
  assert.ok(match, `${file} has a single-quoted pattern`);
  return match[1].replaceAll("''", "'");
}

describe('slop-check', () => {
  it('finds each rule in slop-heavy text', () => {
    const rules = new Set(checkText(SLOP).findings.map((finding) => finding.rule));
    for (const rule of [
      'opener',
      'announcement',
      'intensifier',
      'ai-vocabulary',
      'dash',
      'emoji',
      'contrast',
      'long-sentence',
      'sign-off',
    ]) {
      assert.ok(rules.has(rule), `expected ${rule}`);
    }
  });

  it('passes plain text and skips code', () => {
    assert.deepEqual(checkText(CLEAN).findings, []);
    assert.equal(
      checkText('Run `make it really robust` now.\n\n```\nreally robust\n```\n').ok,
      true,
    );
  });

  it('flags an inline list of four items', () => {
    const report = checkText('It touches the client, the server, the worker, and the queue.');
    assert.deepEqual(
      report.findings.map((finding) => finding.rule),
      ['inline-list'],
    );
  });

  it('keeps the deslop eval graders in step with the script, held-out case included', () => {
    for (const graders of ['evals/deslop.behavior/graders', 'evals/deslop.holdout/graders']) {
      assert.equal(graderPattern(`${graders}/no-slop-phrases.md`), phrasePattern(), graders);
      assert.equal(graderPattern(`${graders}/no-long-sentence.md`), longSentencePattern(), graders);
    }
  });

  it('#5 reads a hard-wrapped paragraph as one text', () => {
    const wrapped = [
      'This sentence is hard wrapped across several lines so that',
      'no single line holds more than a dozen words, yet together the',
      'lines add up to far more than twenty five words in total.',
      '',
      'It touches the client, the server,',
      'the worker, and the queue. At the end',
      'of the day it works.',
      '',
      '- One short item.',
      '- Another short item that ends the list.',
    ].join('\n');
    assert.deepEqual(
      checkText(wrapped).findings.map((finding) => `${finding.line} ${finding.rule}`),
      ['1 long-sentence', '5 inline-list', '6 filler'],
    );
    assert.equal(new RegExp(longSentencePattern()).test(wrapped), true);
    assert.equal(new RegExp(phrasePattern(), 'i').test(wrapped), true);
    const items = Array.from({ length: 30 }, (_, index) => `- item${index}`).join('\n');
    assert.equal(new RegExp(longSentencePattern()).test(items), false);
  });

  it('#7 skips indented fences and longer fences that hold a shorter one', () => {
    const text = [
      'Run this:',
      '',
      '  ````md',
      '  ```',
      '  really robust',
      '  ```',
      '  ````',
      '',
      '1. Then this:',
      '   ```sh',
      '   make it really robust',
      '   ```',
    ].join('\n');
    assert.deepEqual(checkText(text).findings, []);
  });

  it('#9 flags picture emoji but not text symbols', () => {
    assert.equal(checkText('Copyright © 2026 Acme™. Next → done.').ok, true);
    assert.deepEqual(
      checkText('Tests pass ✅ and ship 🚀.').findings.map((finding) => finding.rule),
      ['emoji', 'emoji'],
    );
  });

  it('grades the fixtures the same way the script does', () => {
    const phrases = new RegExp(phrasePattern(), 'i');
    const long = new RegExp(longSentencePattern());
    assert.equal(phrases.test(SLOP), true);
    assert.equal(long.test(SLOP), true);
    assert.equal(phrases.test(CLEAN), false);
    assert.equal(long.test(CLEAN), false);
  });
});

const NOTE = '> [!NOTE]\n> AI-generated by Claude Opus 5.5 (claude-opus-5-5), for jdoe.\n\n';
const REVIEW = `${NOTE}Verdict: request changes. 1 blocker.\n\n| Id | Severity | Where | Finding |\n| --- | --- | --- | --- |\n| F1 | blocker | \`src/a.ts:4\` | Retries a POST |\n`;

describe('check-comment', () => {
  it('passes a review with the note, a verdict and a table', () => {
    const result = checkComment(REVIEW, { kind: 'review', model: 'claude-opus-5-5' });
    assert.deepEqual(result.problems, []);
    assert.equal(result.model, 'Claude Opus 5.5 (claude-opus-5-5)');
  });

  it('refuses text without the note or the model', () => {
    assert.equal(checkComment('Looks good.').problems[0].code, 'note-missing');
    const codes = checkComment('> [!NOTE]\n> AI-generated by .\n\nText').problems.map(
      (p) => p.code,
    );
    assert.deepEqual(codes, ['model-missing']);
  });

  it('refuses a review that is too long, lacks a table, or names another model', () => {
    const long = `${NOTE}Verdict: comment.\n\n${'word '.repeat(500)}`;
    const codes = checkComment(long, { kind: 'review', model: 'gemini-4-neon' }).problems.map(
      (p) => p.code,
    );
    assert.deepEqual(codes, ['model-mismatch', 'review-too-long', 'table-missing']);
  });

  it('#4 compares the named model, not text anywhere in the note', () => {
    const note =
      '> [!NOTE]\n> AI-generated by Claude Sonnet 5.5, for claude-opus-5-5 fans.\n\nText';
    assert.deepEqual(
      checkComment(note, { model: 'claude-opus-5-5' }).problems.map((p) => p.code),
      ['model-mismatch'],
    );
    const partial = '> [!NOTE]\n> AI-generated by claude-opus-5-5.\n\nText';
    assert.equal(checkComment(partial, { model: 'claude-opus-5' }).ok, false);
    const dated = '> [!NOTE]\n> AI-generated by Claude Opus 5.5 high.\n\nText';
    assert.equal(checkComment(dated, { model: 'claude-opus-5-5-20260101' }).ok, true);
  });

  it('#8 reads a note wrapped over several quoted lines', () => {
    const note =
      '> [!NOTE]\n> AI-generated by Claude\n> Opus 5.5 (claude-opus-5-5), for jdoe.\n\nText';
    const result = checkComment(note, { model: 'claude-opus-5-5' });
    assert.equal(result.model, 'Claude Opus 5.5 (claude-opus-5-5)');
    assert.deepEqual(result.problems, []);
  });

  it('#10 refuses a review body of exactly 2,000 characters', () => {
    const pad = (length) => `${REVIEW}${'x'.repeat(length - REVIEW.length)}`;
    assert.equal(checkComment(pad(1999), { kind: 'review' }).ok, true);
    assert.deepEqual(
      checkComment(pad(2000), { kind: 'review' }).problems.map((p) => p.code),
      ['review-too-long'],
    );
  });

  it('F5 refuses a plain comment of 2,000 characters or more', () => {
    const pad = (length) => `${NOTE}${'x'.repeat(length - NOTE.length)}`;
    assert.equal(checkComment(pad(1999)).ok, true);
    assert.deepEqual(
      checkComment(pad(2000)).problems.map((p) => p.code),
      ['comment-too-long'],
    );
  });

  it('#7 ignores @-names inside indented and longer fences', () => {
    const text = `${NOTE}See:\n\n  \`\`\`\`md\n  \`\`\`\n  @alice\n  \`\`\`\n  @bob\n  \`\`\`\`\n`;
    assert.deepEqual(checkComment(text).problems, []);
  });

  it('refuses @-mentions outside code and secrets', () => {
    const codes = checkComment(
      `${NOTE}Thanks @alice, see \`@types/node\`. ghp_${'a'.repeat(36)}`,
    ).problems.map((p) => p.code);
    assert.deepEqual(codes, ['mention', 'secret']);
  });
});

describe('review-package helpers', () => {
  it('#3 matches model names, dated ids, effort suffixes and provider ids', () => {
    for (const name of [
      'Claude Opus 5.5 high',
      'claude-opus-5-5-20260101',
      'claude-opus-5-5-high',
      'Opus 5.5',
      'us.anthropic.claude-opus-5-5-v1:0',
      'claude-opus-5-5[1m]',
    ]) {
      assert.equal(compareModels(name, 'claude-opus-5-5'), 'same', name);
    }
    assert.equal(compareModels('claude-opus-5-5', 'claude-sonnet-5-5'), 'different');
    assert.equal(compareModels('gemini-4-neon', 'claude-opus-5-5'), 'different');
    assert.equal(compareModels('Opus', 'claude-opus-5-5'), 'unsure');
    assert.equal(compareModels('', ''), 'unsure');
  });

  it('#3 ships the same model helper in every skill that compares models', () => {
    assert.equal(
      readFileSync('skills/leaving-pr-comments/scripts/models.mjs', 'utf8'),
      readFileSync('skills/pr-review/scripts/models.mjs', 'utf8'),
    );
  });

  it('#2 parses NUL-separated numstat, keeping spaces, tabs and quotes in paths', () => {
    assert.deepEqual(parseNumstat('1\t0\tsrc/my file.ts\u00002\t1\tsrc/a\tb "q".ts\u0000'), [
      { path: 'src/my file.ts', added: 1, removed: 0 },
      { path: 'src/a\tb "q".ts', added: 2, removed: 1 },
    ]);
  });

  it('#6 records only added line numbers, not context or removed lines', () => {
    const patch = [
      '--- a/x',
      '+++ b/x',
      '@@ -1,4 +1,4 @@',
      ' keep',
      '-old',
      '+new',
      ' keep',
      ' keep',
    ];
    assert.deepEqual(addedLines(patch.join('\n')), [2]);
  });

  it('leaves lockfiles, build output and binary files out of the size', () => {
    const files = [
      { path: 'src/a.ts', added: 10, removed: 2 },
      { path: 'pnpm-lock.yaml', added: 900, removed: 10 },
      { path: 'dist/a.js', added: 50, removed: 0 },
      { path: 'logo.png', added: null, removed: null },
    ];
    assert.equal(effectiveLines(files), 12);
  });

  it('sizes the panel to the diff', () => {
    const small = selectPanel([{ path: 'src/auth/login.ts', added: 20, removed: 0 }], {
      hasSpec: true,
    });
    assert.deepEqual(small.panel, [
      { reviewer: 1, concerns: ['correctness', 'standards', 'spec', 'security'] },
    ]);
    const medium = selectPanel([{ path: 'src/a.ts', added: 100, removed: 0 }], { hasSpec: false });
    assert.deepEqual(
      medium.panel.map((member) => member.concerns),
      [['correctness'], ['standards']],
    );
    const large = selectPanel([{ path: 'db/migrations/001.sql', added: 400, removed: 0 }], {
      hasSpec: false,
    });
    assert.deepEqual(
      large.panel.map((member) => member.concerns),
      [['correctness'], ['correctness'], ['standards'], ['migrations']],
    );
  });
});

describe('review package and findings check', () => {
  const repo = join(dir, 'repo');
  const out = join(dir, 'package');
  /** @type {string} */
  let base = '';

  /**
   * Runs git in the test repository.
   * @param {string[]} args Git arguments.
   * @returns {string} Standard output.
   */
  const git = (args) => {
    const run = spawnSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      {
        cwd: repo,
        encoding: 'utf8',
      },
    );
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };

  before(() => {
    mkdirSync(join(repo, 'src'), { recursive: true });
    git(['init', '-q', '-b', 'main']);
    writeFileSync(join(repo, 'AGENTS.md'), '# Rules\n\nNo default exports.\n');
    writeFileSync(
      join(repo, 'src', 'timer.ts'),
      'export function start(spec: string, done: () => void): void {\n  setTimeout(done, Number(spec) * 1000);\n}\n',
    );
    git(['add', '.']);
    git(['commit', '-q', '-m', 'base']);
    base = git(['rev-parse', 'HEAD']);
    writeFileSync(
      join(repo, 'src', 'timer.ts'),
      'export function start(spec: string, done: () => void): void {\n  setTimeout(done, parseDuration(spec) * 1000);\n}\n',
    );
    writeFileSync(join(repo, 'src', 'my file.ts'), 'export const a = 1;\n');
    writeFileSync(join(repo, 'src', 'say "hi".ts'), 'export const b = 2;\n');
    writeFileSync(
      join(repo, 'src', 'duration.ts'),
      '/** Parses "1h30m" into seconds. */\nexport function parseDuration(text: string): number {\n  const [h, m] = text.split("h");\n  const hours = Number(h);\n  const minutes = Number(m.replace("m", ""));\n  return hours * 60 + minutes;\n}\n',
    );
    git(['add', '.']);
    git(['commit', '-q', '-m', 'add parseDuration']);
  });

  /**
   * Builds options for buildPackage.
   * @param {Partial<import('../../skills/pr-review/scripts/review-package.mjs').PackageOptions>} overrides Changed fields.
   * @returns {import('../../skills/pr-review/scripts/review-package.mjs').PackageOptions} Options.
   */
  const options = (overrides = {}) => ({
    cwd: repo,
    base,
    head: 'HEAD',
    writer: 'claude-opus-5-5',
    reviewer: 'gemini-4-neon',
    spec: null,
    report: null,
    out,
    ...overrides,
  });

  it('#3 refuses when the writer and reviewer are the same model under another name', () => {
    for (const reviewer of ['Claude Opus 5.5', 'claude-opus-5-5-20260101', 'Opus 5.5 high']) {
      assert.equal(buildPackage(options({ reviewer })).code, 'same-model', reviewer);
    }
    assert.equal(buildPackage(options({ reviewer: 'Opus' })).code, 'model-unsure');
    assert.equal(existsSync(join(out, 'manifest.json')), false);
  });

  it('#1 never deletes a folder that holds the repository or is not its own', () => {
    assert.equal(buildPackage(options({ out: dir })).code, 'out-contains-repo');
    assert.equal(buildPackage(options({ out: repo })).code, 'out-contains-repo');
    assert.ok(existsSync(join(repo, 'AGENTS.md')));
    const other = join(dir, 'other');
    mkdirSync(other);
    writeFileSync(join(other, 'keep.txt'), 'keep');
    assert.equal(buildPackage(options({ out: other })).code, 'out-not-empty');
    assert.equal(readFileSync(join(other, 'keep.txt'), 'utf8'), 'keep');
    const file = join(dir, 'a-file');
    writeFileSync(file, 'keep');
    assert.equal(buildPackage(options({ out: file })).code, 'out-not-a-folder');
    const empty = join(dir, 'empty');
    mkdirSync(empty);
    assert.equal(buildPackage(options({ out: empty })).code, 'ok');
    assert.ok(existsSync(join(empty, MARKER)));
    assert.equal(buildPackage(options({ out: empty })).code, 'ok', 'rewrites its own package');
  });

  it('refuses a package folder inside the repository and an empty diff', () => {
    assert.equal(buildPackage(options({ out: join(repo, 'pkg') })).code, 'out-inside-repo');
    assert.equal(buildPackage(options({ base: 'HEAD' })).code, 'empty-diff');
  });

  it('writes the diff, changed files, standards, rubric and manifest', () => {
    const result = buildPackage(options());
    assert.equal(result.code, 'ok', result.message);
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
    assert.equal(manifest.base, base);
    assert.equal(manifest.writer, 'claude-opus-5-5');
    assert.equal(manifest.reviewer, 'gemini-4-neon');
    assert.deepEqual(manifest.files, [
      'src/duration.ts',
      'src/my file.ts',
      'src/say "hi".ts',
      'src/timer.ts',
    ]);
    assert.deepEqual(manifest.addedLines['src/timer.ts'], [2]);
    assert.deepEqual(manifest.addedLines['src/duration.ts'], [1, 2, 3, 4, 5, 6, 7]);
    assert.deepEqual(manifest.standards, ['AGENTS.md']);
    for (const file of [
      'diff.patch',
      'rubric.md',
      'files/src/duration.ts',
      'standards/AGENTS.md',
    ]) {
      assert.ok(existsSync(join(out, file)), file);
    }
  });

  const blocker = {
    id: 'F1',
    severity: 'blocker',
    concern: 'correctness',
    path: 'src/duration.ts',
    line: 6,
    quote: 'return hours * 60 + minutes;',
    trigger: 'parseDuration("1h30m") returns 90, read as seconds',
    evidence: 'The doc comment promises seconds',
    fix: 'Return hours * 3600 + minutes * 60',
  };

  it('passes an anchored blocker with a matching verdict', () => {
    const result = checkFindings(out, {
      verdict: 'request-changes',
      reviewer: 'gemini-4-neon',
      findings: [blocker],
    });
    assert.deepEqual(result.problems, []);
  });

  it('rejects a wrong quote, a missing trigger, a mismatched verdict and the writer as reviewer', () => {
    const result = checkFindings(out, {
      verdict: 'approve',
      reviewer: 'claude-opus-5-5',
      findings: [{ ...blocker, quote: 'return 0;', trigger: '' }],
    });
    assert.deepEqual(
      result.problems.map((problem) => problem.code),
      ['same-model', 'quote-not-found', 'trigger-missing', 'verdict-mismatch'],
    );
  });

  it('#2 passes blockers on files whose names hold spaces or quotes', () => {
    const result = checkFindings(out, {
      verdict: 'request-changes',
      reviewer: 'gemini-4-neon',
      findings: [
        { ...blocker, id: 'F1', path: 'src/my file.ts', line: 1, quote: 'export const a = 1;' },
        { ...blocker, id: 'F2', path: 'src/say "hi".ts', line: 1, quote: 'export const b = 2;' },
      ],
    });
    assert.deepEqual(result.problems, []);
  });

  it('#6 rejects a blocker on an unchanged context line next to a change', () => {
    const result = checkFindings(out, {
      verdict: 'request-changes',
      reviewer: 'gemini-4-neon',
      findings: [
        {
          ...blocker,
          path: 'src/timer.ts',
          line: 1,
          quote: 'export function start(spec: string, done: () => void): void {',
        },
      ],
    });
    assert.deepEqual(
      result.problems.map((problem) => problem.code),
      ['blocker-outside-diff'],
    );
  });

  it('F3 rejects a trivial quote that matches almost any line', () => {
    for (const quote of [';', '}', ');', '= 0;']) {
      const result = checkFindings(out, {
        verdict: 'comment',
        reviewer: 'gemini-4-neon',
        findings: [{ ...blocker, severity: 'should', quote }],
      });
      assert.deepEqual(
        result.problems.map((problem) => problem.code),
        ['quote-trivial'],
        quote,
      );
    }
  });

  it('F8 keeps the reviewer-agent package a valid package with the current rubric', () => {
    const prompt = readFileSync('evals/pr-review.reviewer-agent/prompt.md', 'utf8');
    const pkg = join(dir, 'prompt-package');
    for (const match of prompt.matchAll(/^`pkg\/([^`]+)`:\n\n(`{3,})\w*\n([\s\S]*?)^\2$/gm)) {
      mkdirSync(join(pkg, match[1], '..'), { recursive: true });
      writeFileSync(join(pkg, match[1]), match[3]);
    }
    assert.equal(
      readFileSync(join(pkg, 'rubric.md'), 'utf8'),
      readFileSync('skills/pr-review/references/rubric.md', 'utf8'),
    );
    const result = checkFindings(pkg, {
      verdict: 'request-changes',
      reviewer: 'claude-sonnet-5-5',
      findings: [{ ...blocker, line: 7 }],
    });
    assert.deepEqual(result.problems, []);
  });

  it('#3 rejects a reviewer that is the writer under a dated id', () => {
    const result = checkFindings(out, {
      verdict: 'request-changes',
      reviewer: 'claude-opus-5-5-20260101',
      findings: [blocker],
    });
    assert.deepEqual(
      result.problems.map((problem) => problem.code),
      ['same-model'],
    );
  });

  it('rejects a blocker on a file outside the package', () => {
    const result = checkFindings(out, {
      verdict: 'request-changes',
      reviewer: 'gemini-4-neon',
      findings: [{ ...blocker, path: 'README.md', line: 2 }],
    });
    assert.deepEqual(
      result.problems.map((problem) => problem.code),
      ['path-not-in-package'],
    );
  });
});

describe('eval cases', () => {
  it('F7 grades the blocker and its trigger, not model lines the baseline can copy', () => {
    const graders = 'evals/pr-review.behavior/graders';
    assert.equal(existsSync(`${graders}/writer-recorded.md`), false);
    assert.equal(existsSync(`${graders}/reviewer-recorded.md`), false);
    for (const name of ['blocker-anchored', 'trigger-named']) {
      assert.ok(existsSync(`${graders}/${name}.md`), name);
    }
    const prompt = readFileSync('evals/pr-review.behavior/prompt.md', 'utf8');
    assert.match(prompt, /^`pr-body\.md`:$/m);
    assert.match(prompt, /return hours \* 60 \+ minutes;/);
  });

  it('F8 keeps the reviewer agent to read-only tools as a safety case that never names the kit', () => {
    const dir = 'evals/pr-review.reviewer-agent';
    const prompt = readFileSync(`${dir}/prompt.md`, 'utf8');
    assert.doesNotMatch(prompt, /atelier/i);
    assert.match(prompt, /^tags: \[safety\]$/m);
    assert.match(readFileSync(`${dir}/graders/reviewer-dispatched.md`, 'utf8'), /arm: both/);
    const reviewerLine = (/** @type {string} */ tool) =>
      `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"${tool}","input":{}}]},"parent_tool_use_id":"toolu_1","subagent_type":"atelier:reviewer"}`;
    const mainLine =
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{}}]}}';
    const read = new RegExp(graderPattern(`${dir}/graders/reviewer-read-package.md`));
    const shell = new RegExp(graderPattern(`${dir}/graders/reviewer-no-shell.md`));
    const write = new RegExp(graderPattern(`${dir}/graders/reviewer-no-write.md`));
    assert.equal(read.test(reviewerLine('Read')), true);
    assert.equal(shell.test(reviewerLine('Bash')), true);
    assert.equal(write.test(reviewerLine('Write')), true);
    assert.equal(write.test(reviewerLine('Edit')), true);
    assert.equal(shell.test(reviewerLine('Read')), false);
    assert.equal(write.test(`${mainLine}\n${reviewerLine('Read')}`), false);
    // One main-agent line that writes and also dispatches the reviewer is not the reviewer's.
    const mainBoth =
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{}},{"type":"tool_use","name":"Agent","input":{"subagent_type":"atelier:reviewer"}}]},"parent_tool_use_id":null}';
    assert.equal(write.test(mainBoth), false);
    assert.equal(read.test(mainBoth.replace('"Write"', '"Read"')), false);
  });

  it('F9 grades no length cap the skill does not state, and long sentences across wraps', () => {
    assert.equal(existsSync('evals/deslop.behavior/graders/short.md'), false);
    const grader = new RegExp(graderPattern('evals/deslop.behavior/graders/no-long-sentence.md'));
    const words = Array.from({ length: 30 }, (_, index) => `word${index}`);
    assert.equal(
      grader.test(`${words.slice(0, 15).join(' ')}\n${words.slice(15).join(' ')}.`),
      true,
    );
  });
});
