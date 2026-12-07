import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';

import {
  RULES,
  addedLines,
  cells,
  checkReview,
  readReview,
} from '../../skills/ui-review/scripts/check-ui-review.mjs';

const script = fileURLToPath(
  new URL('../../skills/ui-review/scripts/check-ui-review.mjs', import.meta.url),
);
const root = mkdtempSync(join(tmpdir(), 'ui-review-scripts-'));
after(() => rmSync(root, { recursive: true, force: true }));

/** A changed component, line by line. */
const NAV = [
  "import { Link } from '@tanstack/react-router';",
  '',
  'export function Nav() {',
  '  return (',
  '    <nav>',
  "      <span onClick={() => go('/inbox')}>Inbox</span>",
  '      <Link to="/done" className="transition-all">Done</Link>',
  '    </nav>',
  '  );',
  '}',
].join('\n');

/** The diff that added NAV. */
const PATCH = `diff --git a/src/nav.tsx b/src/nav.tsx
--- /dev/null
+++ b/src/nav.tsx
@@ -0,0 +1,10 @@
${NAV.split('\n')
  .map((line) => `+${line}`)
  .join('\n')}
`;

/**
 * Builds a review with the given verdict and rows.
 * @param {string} verdict Verdict line text.
 * @param {string[]} rows Table rows.
 * @returns {string} The review.
 */
const review = (verdict, rows) =>
  [
    'UI review of src/nav.tsx at 0123456789ab, base ba9876543210',
    'Writer: model-a · Reviewer: model-b',
    `Verdict: ${verdict}`,
    '',
    '| ID | Severity | Where | Quote | Rule | Fix |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    'Checked: lint',
  ].join('\n');

const BLOCKER =
  '| F1 | blocker | `src/nav.tsx:6` | `<span onClick={() => go(\'/inbox\')}>` | Accessibility: no click on span | `<Link to="/inbox">` |';
const SHOULD =
  '| F2 | should | `src/nav.tsx:7` | `className="transition-all"` | Animation: never transition-all | list the properties |';

/**
 * Lists the problem codes of a review.
 * @param {string} text Review.
 * @param {string | null} [patch] Diff.
 * @returns {string[]} Codes.
 */
const codes = (text, patch = null) => checkReview(text, root, patch).problems.map((p) => p.code);

before(() => {
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/nav.tsx'), NAV);
});

describe('check-ui-review', () => {
  it('passes a review whose rows cite real lines and whose verdict fits', () => {
    assert.deepEqual(
      codes(review('request-changes. 1 blocker, 1 should, 0 nit.', [BLOCKER, SHOULD])),
      [],
    );
    assert.deepEqual(codes(review('request-changes', [BLOCKER]), PATCH), []);
    assert.deepEqual(
      codes(review('approve', []).replace(/\| ID[\s\S]*---\s\|\n/, 'No findings\n')),
      [],
    );
  });

  it('names a rule for every code', () => {
    assert.equal(Object.keys(RULES).length, 10);
  });

  it('fails a missing verdict and a verdict that does not fit the severities', () => {
    assert.deepEqual(codes(review('', [BLOCKER]).replace('Verdict: ', '')), ['verdict-missing']);
    assert.deepEqual(codes(review('comment', [BLOCKER])), ['verdict-mismatch']);
    assert.deepEqual(codes(review('request-changes', [SHOULD])), ['verdict-mismatch']);
    assert.deepEqual(codes(review('approve', [SHOULD])), ['verdict-mismatch']);
    assert.deepEqual(codes(review('comment', [SHOULD])), []);
  });

  it('reads a bold verdict', () => {
    assert.equal(readReview('**Verdict:** request-changes').verdict, 'request-changes');
  });

  it('fails a row with a missing cell, a bad severity or a reused id', () => {
    assert.deepEqual(
      codes(review('comment', ['| F1 | should | `src/nav.tsx:7` | | rule | fix |'])),
      ['row-incomplete'],
    );
    assert.deepEqual(
      codes(review('comment', ['| F1 | should | src/nav.tsx | `x` | rule | fix |'])),
      ['row-incomplete'],
    );
    assert.deepEqual(codes(review('comment', [SHOULD.replace('should', 'major')])), [
      'bad-severity',
    ]);
    assert.deepEqual(codes(review('comment', [SHOULD, SHOULD])), ['duplicate-id']);
  });

  it('fails a file or line that does not exist, and a path outside the root', () => {
    assert.deepEqual(codes(review('comment', [SHOULD.replace('src/nav.tsx', 'src/gone.tsx')])), [
      'file-missing',
    ]);
    assert.deepEqual(codes(review('comment', [SHOULD.replace(':7', ':70')])), ['line-missing']);
    assert.deepEqual(codes(review('comment', [SHOULD.replace('src/nav.tsx', '../nav.tsx')])), [
      'file-missing',
    ]);
  });

  it('fails a short quote and a quote that is not on its line, with one line of slack', () => {
    assert.deepEqual(
      codes(review('comment', [SHOULD.replace('`className="transition-all"`', '`Done`')])),
      ['quote-short'],
    );
    assert.deepEqual(codes(review('comment', [SHOULD.replace(':7', ':3')])), ['quote-not-on-line']);
    assert.deepEqual(codes(review('comment', [SHOULD.replace(':7', ':8')])), []);
    assert.deepEqual(codes(review('comment', [SHOULD.replace(':7', ':9')])), ['quote-not-on-line']);
  });

  it('with a diff, fails a line the change did not add', () => {
    const onlyLine6 = PATCH.replace('@@ -0,0 +1,10 @@', '@@ -1,10 +1,10 @@')
      .split('\n')
      .map((line, index) =>
        line.startsWith('+') && !line.startsWith('+++') && index !== 9 ? ` ${line.slice(1)}` : line,
      )
      .join('\n');
    assert.deepEqual([...(addedLines(onlyLine6).get('src/nav.tsx') ?? [])], [6]);
    assert.deepEqual(codes(review('request-changes', [BLOCKER]), onlyLine6), []);
    assert.deepEqual(codes(review('request-changes', [BLOCKER, SHOULD]), onlyLine6), [
      'line-not-added',
    ]);
  });

  it('keeps a pipe inside backticks in one cell', () => {
    assert.deepEqual(cells('| a | `x | y` | b |'), ['a', '`x | y`', 'b']);
  });
});

describe('check-ui-review command', () => {
  /**
   * Writes a review file and runs the script on it.
   * @param {string} text Review.
   * @param {string[]} args Extra arguments.
   * @returns {{ status: number | null, stdout: string }} Result.
   */
  const run = (text, args = []) => {
    const file = join(root, 'review.md');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    const result = spawnSync(process.execPath, [script, file, '--root', root, ...args], {
      encoding: 'utf8',
    });
    return { status: result.status, stdout: result.stdout };
  };

  it('exits 0 on a good review, 1 with the problem, 2 on bad usage', () => {
    assert.equal(run(review('request-changes', [BLOCKER])).status, 0);
    const bad = run(review('approve', [BLOCKER]), ['--json']);
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stdout).problems[0].code, 'verdict-mismatch');
    const noArgs = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    assert.equal(noArgs.status, 2);
    const missing = spawnSync(process.execPath, [script, join(root, 'nope.md')], {
      encoding: 'utf8',
    });
    assert.equal(missing.status, 2);
  });
});
