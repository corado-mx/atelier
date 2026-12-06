import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeGain } from '../eval-gain.mjs';

/**
 * Builds one case entry as `claude plugin eval` reports it.
 * @param {string} name Case name.
 * @param {number | undefined} delta With-arm minus without-arm score, or undefined for one arm.
 * @returns {Record<string, unknown>} The case entry.
 */
function testCase(name, delta) {
  return { name, aggregates: { score: 1, ...(delta === undefined ? {} : { delta }) }, arms: { with: [], without: [] } };
}

describe('computeGain', () => {
  it('passes when every skill has a positive mean delta', () => {
    const report = computeGain({
      schemaVersion: 1,
      cases: [testCase('alpha.should-trigger', 1), testCase('alpha.near-miss', 0), testCase('beta.behavior', 0.33)],
    });
    assert.equal(report.ok, true);
    assert.deepEqual(
      report.skills.map((s) => [s.skill, s.gain]),
      [
        ['alpha', 0.5],
        ['beta', 0.33],
      ],
    );
  });

  it('fails a skill whose gain is zero or negative', () => {
    const report = computeGain({
      schemaVersion: 1,
      cases: [testCase('alpha.behavior', 0), testCase('beta.behavior', -0.5), testCase('gamma.behavior', 0.2)],
    });
    assert.equal(report.ok, false);
    assert.deepEqual(
      report.skills.filter((s) => !s.ok).map((s) => s.skill),
      ['alpha', 'beta'],
    );
  });

  it('fails a skill with no baseline delta', () => {
    const report = computeGain({ schemaVersion: 1, cases: [testCase('alpha.behavior', undefined)] });
    assert.equal(report.ok, false);
    assert.equal(report.skills[0].gain, null);
  });

  it('leaves out cases whose paid graders were skipped', () => {
    const skipped = { ...testCase('alpha.behavior', 1), arms: { with: [{ skippedPaidGraders: true }], without: [] } };
    const report = computeGain({ schemaVersion: 1, cases: [skipped, testCase('alpha.near-miss', 0)] });
    assert.equal(report.skills[0].gain, 0);
    assert.equal(report.ok, false);
  });

  it('fails a partial run, an unknown schema and an empty result', () => {
    assert.equal(computeGain({ schemaVersion: 1, partial: true, cases: [testCase('a.b', 1)] }).ok, false);
    assert.equal(computeGain({ schemaVersion: 2, cases: [testCase('a.b', 1)] }).ok, false);
    assert.equal(computeGain({ schemaVersion: 1, cases: [] }).ok, false);
    assert.equal(computeGain(null).ok, false);
  });
});
