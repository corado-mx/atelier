import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkLaws, readLaws } from '../../skills/property-testing/scripts/check-laws.mjs';

const script = fileURLToPath(
  new URL('../../skills/property-testing/scripts/check-laws.mjs', import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), 'check-laws-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const lawsText = `import Lifecycle

# Laws people own. One per rule.
law stop_leaves_nothing_running:
  for moves: List(Move)
  ...

law rollback_keeps_data:
  for moves: List(Move)
  ...
`;

/**
 * Builds a Vitest JSON report with one file holding the given tests.
 * @param {Array<[string, string]>} tests Pairs of title and status.
 * @returns {Record<string, unknown>} The report.
 */
function report(tests) {
  return {
    numTotalTests: tests.length,
    success: tests.every(([, status]) => status === 'passed'),
    testResults: [
      {
        name: '/repo/test/unit/lifecycle.test.ts',
        status: 'passed',
        assertionResults: tests.map(([title, status]) => ({
          ancestorTitles: ['lifecycle'],
          fullName: `lifecycle ${title}`,
          status,
          title,
          failureMessages: [],
        })),
      },
    ],
  };
}

const passing = report([
  ['law:stop_leaves_nothing_running', 'passed'],
  ['law:rollback_keeps_data', 'passed'],
  ['an ordinary test', 'passed'],
]);

/**
 * Returns the sorted failure codes for a check.
 * @param {string} laws LAWS.bend text.
 * @param {unknown} data Parsed report.
 * @returns {string[]} Failure codes.
 */
function codes(laws, data) {
  return checkLaws(laws, data)
    .failures.map((failure) => failure.code)
    .sort();
}

describe('readLaws', () => {
  it('reads laws that start at column 0 and ignores indented or commented ones', () => {
    const text = `${lawsText}  law indented_is_not_a_law:\n# law commented_out:\n`;
    assert.deepEqual(readLaws(text), ['stop_leaves_nothing_running', 'rollback_keeps_data']);
  });
});

describe('checkLaws', () => {
  it('passes when every law has one passing property', () => {
    const result = checkLaws(lawsText, passing);
    assert.equal(result.ok, true);
    assert.deepEqual(result.failures, []);
    assert.equal(result.properties.length, 2);
  });

  it('matches a test.prop title that carries the seed suffix fast-check adds', () => {
    const data = report([
      ['law:stop_leaves_nothing_running (with seed=42)', 'passed'],
      ['law:rollback_keeps_data (with seed=-1838290531)', 'passed'],
    ]);
    const result = checkLaws(lawsText, data);
    assert.deepEqual(result.failures, []);
    assert.deepEqual(
      result.properties.map((property) => property.seed),
      ['42', '-1838290531'],
    );
  });

  it('fails a seed suffix on a name that is not a law', () => {
    const data = report([
      ['law:stop_leaves_nothing_running', 'passed'],
      ['law:rollback_keeps_data', 'passed'],
      ['law:rollback_keeps (with seed=7)', 'passed'],
    ]);
    assert.deepEqual(codes(lawsText, data), ['orphan-property']);
  });

  it('fails a law with no property', () => {
    const data = report([['law:stop_leaves_nothing_running', 'passed']]);
    const result = checkLaws(lawsText, data);
    assert.deepEqual(
      result.failures.map((failure) => [failure.code, failure.law]),
      [['law-without-property', 'rollback_keeps_data']],
    );
  });

  it('fails a law whose only property did not pass', () => {
    const data = report([
      ['law:stop_leaves_nothing_running', 'failed'],
      ['law:rollback_keeps_data', 'passed'],
    ]);
    assert.deepEqual(codes(lawsText, data), ['property-not-passed']);
  });

  it('counts a skipped, todo or pending match as missing', () => {
    for (const status of ['skipped', 'todo', 'pending']) {
      const data = report([
        ['law:stop_leaves_nothing_running', status],
        ['law:rollback_keeps_data', 'passed'],
      ]);
      assert.deepEqual(codes(lawsText, data), ['property-not-passed'], status);
    }
  });

  it('fails an orphan law: test, including a near-miss title', () => {
    for (const title of [
      'law:no_such_law',
      'law: rollback_keeps_data',
      'law:rollback_keeps_data ',
    ]) {
      const data = report([
        ['law:stop_leaves_nothing_running', 'passed'],
        ['law:rollback_keeps_data', 'passed'],
        [title, 'passed'],
      ]);
      assert.deepEqual(codes(lawsText, data), ['orphan-property'], title);
    }
  });

  it('fails a law that appears twice in the laws file', () => {
    const text = `${lawsText}\nlaw rollback_keeps_data:\n  ...\n`;
    assert.deepEqual(codes(text, passing), ['duplicate-law']);
  });

  it('fails two properties with the same law title', () => {
    const data = report([
      ['law:stop_leaves_nothing_running', 'passed'],
      ['law:rollback_keeps_data', 'passed'],
      ['law:rollback_keeps_data', 'passed'],
    ]);
    assert.deepEqual(codes(lawsText, data), ['duplicate-property']);
  });

  it('fails when the laws file holds no laws', () => {
    assert.deepEqual(codes('import Lifecycle\n', report([])), ['no-laws']);
  });

  it('fails a report that is not a Vitest JSON report', () => {
    assert.deepEqual(codes(lawsText, { cases: [] }), ['report-invalid']);
  });
});

describe('check-laws command line', () => {
  /**
   * Runs the script with arguments and returns its exit code and output.
   * @param {string[]} args Command-line arguments.
   * @returns {{ status: number | null, stdout: string }} The result.
   */
  function run(args) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout };
  }

  const lawsFile = join(dir, 'LAWS.bend');
  writeFileSync(lawsFile, lawsText);

  it('exits 0 on a passing report and prints JSON with --json', () => {
    const reportFile = join(dir, 'pass.json');
    writeFileSync(reportFile, JSON.stringify(passing));
    const result = run(['--laws', lawsFile, '--report', reportFile, '--json']);
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).ok, true);
  });

  it('exits 1 on a failing report and names the failure', () => {
    const reportFile = join(dir, 'fail.json');
    writeFileSync(reportFile, JSON.stringify(report([])));
    const result = run(['--laws', lawsFile, '--report', reportFile]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL law-without-property/);
  });

  it('runs when started through a symlink to the script', () => {
    const link = join(dir, 'check-laws-link.mjs');
    symlinkSync(script, link);
    const reportFile = join(dir, 'link-fail.json');
    writeFileSync(reportFile, JSON.stringify(report([])));
    const result = spawnSync(process.execPath, [link, '--laws', lawsFile, '--report', reportFile], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL law-without-property/);
  });

  it('exits 2 without a report, or with an unreadable file', () => {
    assert.equal(run(['--laws', lawsFile]).status, 2);
    assert.equal(run(['--laws', lawsFile, '--report', join(dir, 'missing.json')]).status, 2);
    assert.equal(run(['--laws', join(dir, 'missing.bend'), '--report', lawsFile]).status, 2);
  });
});
