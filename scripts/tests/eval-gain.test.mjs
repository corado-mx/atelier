import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeGain } from '../eval-gain.mjs';

const skillFired = { type: 'tool_used', config: { tool: 'Skill', input_match: 'x' } };
const regex = { type: 'regex', config: { pattern: 'x' } };

/**
 * Builds one case entry as `claude plugin eval` reports it.
 * @param {string} name Case name.
 * @param {number | undefined} delta With-arm minus without-arm score, or undefined for one arm.
 * @param {Record<string, unknown>[]} [graders] The case's grader definitions.
 * @returns {Record<string, unknown>} The case entry.
 */
function testCase(name, delta, graders = [regex]) {
  return {
    name,
    graders,
    aggregates: { score: 1, ...(delta === undefined ? {} : { delta }) },
    arms: { with: [], without: [] },
  };
}

describe('computeGain', () => {
  it('passes when every skill has a positive behavior gain', () => {
    const report = computeGain({
      schemaVersion: 1,
      cases: [
        testCase('alpha.should-trigger', 1, [skillFired]),
        testCase('alpha.behavior', 0.5),
        testCase('alpha.other', 0),
        testCase('beta.behavior', 0.33),
      ],
    });
    assert.equal(report.ok, true);
    assert.deepEqual(
      report.skills.map((s) => [s.skill, s.gain, s.trigger]),
      [
        ['alpha', 0.25, ['alpha.should-trigger']],
        ['beta', 0.33, []],
      ],
    );
  });

  it('does not let a trigger gain hide a behavior gain of zero', () => {
    const report = computeGain({
      schemaVersion: 1,
      cases: [testCase('alpha.should-trigger', 1, [skillFired]), testCase('alpha.behavior', 0)],
    });
    assert.equal(report.ok, false);
    assert.equal(report.skills[0].gain, 0);
  });

  it('fails a negative gain', () => {
    const report = computeGain({ schemaVersion: 1, cases: [testCase('alpha.behavior', -0.5)] });
    assert.equal(report.ok, false);
  });

  it('fails a skill with only trigger cases', () => {
    const report = computeGain({
      schemaVersion: 1,
      cases: [testCase('alpha.should-trigger', 1, [skillFired])],
    });
    assert.equal(report.ok, false);
    assert.equal(report.skills[0].gain, null);
  });

  it('fails a behavior case with no baseline, even when another case gains', () => {
    const report = computeGain({
      schemaVersion: 1,
      cases: [testCase('alpha.behavior', 1), testCase('alpha.single-arm', undefined)],
    });
    assert.equal(report.ok, false);
    assert.deepEqual(report.skills[0].problems, ['alpha.single-arm: no baseline delta']);
  });

  it('fails a behavior case whose paid graders were skipped', () => {
    const skipped = {
      ...testCase('alpha.behavior', 1),
      arms: { with: [{ skippedPaidGraders: true }], without: [] },
    };
    assert.equal(computeGain({ schemaVersion: 1, cases: [skipped] }).ok, false);
  });

  it('fails a partial run, an unknown schema, an empty result and a non-object', () => {
    assert.equal(
      computeGain({ schemaVersion: 1, partial: true, cases: [testCase('a.b', 1)] }).ok,
      false,
    );
    assert.equal(computeGain({ schemaVersion: 2, cases: [testCase('a.b', 1)] }).ok, false);
    const empty = computeGain({ schemaVersion: 1, cases: [] });
    assert.equal(empty.ok, false);
    assert.deepEqual(empty.skills, []);
    assert.equal(computeGain({ schemaVersion: 1 }).ok, false);
    assert.equal(computeGain(null).ok, false);
  });
});
