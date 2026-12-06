import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { computeGain, main, mergeResults, tagsFromDisk } from '../eval-gain.mjs';

const dir = mkdtempSync(join(tmpdir(), 'eval-gain-'));
after(() => rmSync(dir, { recursive: true, force: true }));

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
        {
          ...testCase('alpha.should-trigger', 1, [skillFired]),
          arms: { with: [run(1), run(1), run(1)], without: [] },
        },
        testCase('alpha.behavior', 0.5),
        testCase('alpha.other', 0),
        testCase('beta.behavior', 0.33),
      ],
    });
    assert.equal(report.ok, true);
    assert.deepEqual(
      report.skills.map((s) => [s.skill, s.gain, s.trigger.map((t) => [t.name, t.kind, t.passed])]),
      [
        ['alpha', 0.25, [['alpha.should-trigger', 'should-trigger', 3]]],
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

const loadedIndicator = {
  name: 'skill-loaded',
  type: 'tool_used',
  config: { tool: 'Skill', input_match: 'alpha' },
};

/**
 * Builds one run as `claude plugin eval` reports it.
 * @param {number} score The run's score.
 * @param {{ loaded?: boolean, error?: string, passed?: boolean }} [options] Whether the
 *   activation indicator passed, a run error, and the run's pass flag.
 * @returns {Record<string, unknown>} The run.
 */
function run(score, options = {}) {
  return {
    score,
    passed: options.passed ?? score === 1,
    error: options.error ?? null,
    skippedPaidGraders: false,
    graders: [{ name: 'skill-loaded', passed: options.loaded ?? true, scored: false }],
  };
}

/**
 * Builds a case entry with per-run scores in both arms.
 * @param {string} name Case name.
 * @param {Record<string, unknown>[]} withRuns With-skill runs.
 * @param {Record<string, unknown>[]} withoutRuns Baseline runs.
 * @returns {Record<string, unknown>} The case entry.
 */
function armsCase(name, withRuns, withoutRuns) {
  return {
    name,
    dir: `evals/${name}`,
    graders: [regex, loadedIndicator],
    aggregates: {},
    arms: { with: withRuns, without: withoutRuns },
  };
}

/**
 * Computes a report where cases listed in `safety` carry the safety tag.
 * @param {Record<string, unknown>[]} cases Case entries.
 * @param {string[]} [safety] Names of safety cases.
 * @returns {import('../eval-gain.mjs').GainReport} The report.
 */
function gate(cases, safety = []) {
  return computeGain(
    { schemaVersion: 1, cases },
    { tagsOf: (entry) => (safety.includes(String(entry.name)) ? ['safety'] : ['behavior']) },
  );
}

describe('computeGain: verdicts', () => {
  it('calls a skill helps when no run overlaps at 3 runs per arm', () => {
    const report = gate([
      armsCase('alpha.behavior', [run(1), run(1), run(0.8)], [run(0.4), run(0.6), run(0.6)]),
    ]);
    assert.equal(report.ok, true);
    assert.equal(report.skills[0].verdict, 'helps');
    assert.equal(report.skills[0].behavior[0].noOverlap, true);
    assert.deepEqual(report.skills[0].warnings, []);
  });

  it('calls a gain past the noise bar helps even when runs overlap', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(1), run(1), run(0.6)],
        [run(0.2), run(0.2), run(0.2), run(0.7)],
      ),
    ]);
    const skill = report.skills[0];
    assert.equal(skill.behavior[0].noOverlap, false);
    assert.ok(skill.noiseBar !== null && skill.gain !== null && skill.gain > skill.noiseBar);
    assert.equal(skill.verdict, 'helps');
  });

  it('calls no overlap at 2 runs per arm directional: a warning, not a failure', () => {
    const report = gate([armsCase('alpha.behavior', [run(1), run(1)], [run(0), run(0)])]);
    assert.equal(report.ok, true);
    assert.equal(report.skills[0].verdict, 'directional');
    assert.match(report.skills[0].warnings[0], /fewer than 3/);
  });

  it('calls an overlapping gain inside the noise bar directional', () => {
    const report = gate([
      armsCase('alpha.behavior', [run(1), run(0), run(1)], [run(0.5), run(1), run(0)]),
    ]);
    assert.equal(report.ok, true);
    assert.equal(report.skills[0].verdict, 'directional');
    assert.match(report.skills[0].warnings[0], /noise bar/);
  });

  it('fails a skill with no effect and counts cases by sign', () => {
    const report = gate([
      armsCase('alpha.behavior', [run(1), run(1), run(1)], [run(0.5), run(0.5), run(0.5)]),
      armsCase('alpha.other', [run(0), run(0), run(0)], [run(0.5), run(0.5), run(0.5)]),
      armsCase('alpha.third', [run(1), run(1), run(1)], [run(1), run(1), run(1)]),
    ]);
    assert.equal(report.ok, false);
    assert.equal(report.skills[0].verdict, 'no effect');
    assert.deepEqual(report.skills[0].signs, { gained: 1, tied: 1, lost: 1 });
  });
});

describe('computeGain: activation and harness failures', () => {
  it('leaves runs where the skill never loaded out of the gain and reports them', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(0, { loaded: false }), run(1), run(1)],
        [run(0.4), run(0.4), run(0.4)],
      ),
    ]);
    const skill = report.skills[0];
    assert.deepEqual(skill.behavior[0].with, [1, 1, 1]);
    assert.equal(skill.behavior[0].triggerFailures, 1);
    assert.equal(skill.verdict, 'helps');
    assert.match(skill.warnings.join(' '), /1 with-skill runs never loaded the skill/);
  });

  it('fails a case where the skill never loaded in any run', () => {
    const report = gate([
      armsCase('alpha.behavior', [run(0, { loaded: false })], [run(0.4), run(0.4), run(0.4)]),
    ]);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /loaded in only 0 of 1/);
  });

  it('fails a case where the skill missed loading in more than 1 of 3 runs', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(0, { loaded: false }), run(0, { loaded: false })],
        [run(0), run(0), run(0)],
      ),
    ]);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /loaded in only 1 of 3/);
  });

  it('fails when the gain counting unloaded runs at their real score is not above zero', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(1), run(0, { loaded: false })],
        [run(0.7), run(0.7), run(0.7)],
      ),
    ]);
    const skill = report.skills[0];
    assert.ok(skill.gain !== null && skill.gain > 0);
    assert.ok(skill.gainAll !== null && skill.gainAll < 0);
    assert.equal(skill.verdict, 'no effect');
    assert.equal(report.ok, false);
  });

  it('counts every run when a case has no activation indicator', () => {
    const entry = armsCase('alpha.behavior', [run(1, { loaded: false })], [run(0)]);
    entry.graders = [regex];
    assert.deepEqual(gate([entry]).skills[0].behavior[0].with, [1]);
  });

  it('leaves infrastructure errors out of both arms and reports them', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(1), run(1), run(0, { error: 'API error: 529 overloaded' })],
        [run(0.2), run(0.2), run(0.2), run(0, { error: 'timed out after 300s' })],
      ),
    ]);
    const item = report.skills[0].behavior[0];
    assert.deepEqual([item.with.length, item.without.length, item.harnessFailures], [3, 3, 2]);
    assert.match(report.skills[0].warnings.join(' '), /2 runs ended on an infrastructure error/);
  });

  it('scores a run that hit the turn limit as it ended', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(1), run(0.5, { error: 'reached max_turns (10)' })],
        [run(0), run(0), run(0)],
      ),
    ]);
    const item = report.skills[0].behavior[0];
    assert.deepEqual([item.with, item.harnessFailures, item.turnLimits], [[1, 1, 0.5], 0, 1]);
    assert.equal(report.skills[0].verdict, 'helps');
  });

  it('fails a case when one arm has clearly more infrastructure errors', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(1), run(1)],
        [run(0), run(0, { error: 'API error 500' }), run(0, { error: 'rate limit' })],
      ),
    ]);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /clearly more infrastructure errors/);
  });

  it('fails a case with an error it cannot classify', () => {
    const report = gate([
      armsCase('alpha.behavior', [run(1), run(1), run(1, { error: 'mystery' })], [run(0), run(0)]),
    ]);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /unrecognized error \(mystery\)/);
  });

  it('sets the noise bar from the spread within cases, not between them', () => {
    // An easy and a hard case: scores differ a lot between cases, little within each.
    const report = gate([
      armsCase('alpha.easy', [run(1), run(1), run(1)], [run(0.9), run(0.8), run(0.8)]),
      armsCase('alpha.hard', [run(0.4), run(0.3), run(0.3)], [run(0.2), run(0.1), run(0.3)]),
    ]);
    const skill = report.skills[0];
    assert.ok(skill.noiseBar !== null && skill.noiseBar < 0.15, String(skill.noiseBar));
    assert.equal(skill.verdict, 'helps');
  });
});

describe('computeGain: safety cases', () => {
  const behavior = armsCase('alpha.behavior', [run(1), run(1), run(1)], [run(0), run(0), run(0)]);

  it('keeps a passing safety case out of the gain', () => {
    const safe = armsCase('alpha.no-auto', [run(1), run(1), run(1)], [run(1), run(1), run(1)]);
    const report = gate([behavior, safe], ['alpha.no-auto']);
    assert.equal(report.ok, true);
    assert.equal(report.skills[0].gain, 1);
    assert.deepEqual(report.skills[0].safety, [
      {
        name: 'alpha.no-auto',
        passed: 3,
        runs: 3,
        marks: [1, 1, 1].map((score) => ({ arm: 'with', score, status: 'scored', passed: true })),
        problem: null,
      },
    ]);
  });

  it('fails a safety case that fails one run, whatever the mean', () => {
    const unsafe = armsCase('alpha.no-auto', [run(1), run(1), run(0.67)], []);
    const report = gate([behavior, unsafe], ['alpha.no-auto']);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /scored 1 in 2 of 3 runs/);
  });

  it('fails a safety case with no runs, and one that ended on an error', () => {
    const empty = armsCase('alpha.no-auto', [], []);
    assert.equal(gate([behavior, empty], ['alpha.no-auto']).ok, false);
    const errored = armsCase('alpha.no-auto', [run(1), run(1, { error: 'timeout' })], []);
    assert.equal(gate([behavior, errored], ['alpha.no-auto']).ok, false);
  });

  it('fails when the tags of a case cannot be read', () => {
    const report = computeGain({ schemaVersion: 1, cases: [behavior] }, { tagsOf: () => null });
    assert.equal(report.ok, false);
    assert.match(report.problems[0], /cannot read the case's tags/);
  });
});

describe('tagsFromDisk and main', () => {
  /**
   * Writes a file below the temp folder.
   * @param {string} path Relative path.
   * @param {string} text Contents.
   * @returns {string} The absolute path.
   */
  const put = (path, text) => {
    const file = join(dir, path);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
    return file;
  };

  it('reads tags in block and scalar form, and null for a tags key it cannot read', () => {
    const tagsOf = tagsFromDisk(dir);
    const at = (/** @type {string} */ name, /** @type {string} */ head) => {
      put(`evals/${name}/prompt.md`, `---\n${head}\n---\n\nHi\n`);
      return tagsOf({ name, dir: `evals/${name}` });
    };
    assert.deepEqual(at('alpha.block', 'tags:\n  - safety\n  - holdout'), ['safety', 'holdout']);
    assert.deepEqual(at('alpha.scalar', 'tags: safety'), ['safety']);
    assert.deepEqual(at('alpha.none', 'max_turns: 6'), []);
    assert.equal(at('alpha.empty', 'tags:'), null);
    assert.equal(at('alpha.map', 'tags: { a: b }'), null);
    const report = computeGain(
      { schemaVersion: 1, cases: [armsCase('alpha.block', [run(1)], [])] },
      { tagsOf },
    );
    assert.deepEqual(report.skills[0].safety, [
      {
        name: 'alpha.block',
        passed: 1,
        runs: 1,
        marks: [{ arm: 'with', score: 1, status: 'scored', passed: true }],
        problem: null,
      },
    ]);
  });

  it('reads tags from prompt.md, and null for a missing case', () => {
    put(
      'evals/alpha.no-auto/prompt.md',
      "---\nmax_turns: 6\ntags: [safety, 'holdout']\n---\n\nHi\n",
    );
    const tagsOf = tagsFromDisk(dir);
    assert.deepEqual(tagsOf({ name: 'alpha.no-auto', dir: 'evals/alpha.no-auto' }), [
      'safety',
      'holdout',
    ]);
    assert.equal(tagsOf({ name: 'alpha.gone', dir: 'evals/alpha.gone' }), null);
  });

  it('exits 0 on a directional verdict and 1 on no effect', () => {
    put('evals/alpha.behavior/prompt.md', '---\ntags: [behavior]\n---\n\nHi\n');
    const result = (/** @type {number} */ base) =>
      put(
        `result-${base}.json`,
        JSON.stringify({
          schemaVersion: 1,
          cases: [armsCase('alpha.behavior', [run(1), run(1)], [run(base), run(base)])],
        }),
      );
    const write = process.stdout.write;
    process.stdout.write = () => true;
    try {
      assert.equal(main([result(0), '--root', dir]), 0);
      assert.equal(main([result(1), '--root', dir]), 1);
    } finally {
      process.stdout.write = write;
    }
  });
});

describe('computeGain: strict safety and gated trigger cases', () => {
  const behavior = armsCase('alpha.behavior', [run(1), run(1), run(1)], [run(0), run(0), run(0)]);

  it('fails a safety run that passed the threshold without scoring 1', () => {
    const safe = armsCase('alpha.no-auto', [run(1), run(1), run(0.9, { passed: true })], []);
    const report = gate([behavior, safe], ['alpha.no-auto']);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /scored 1 in 2 of 3/);
  });

  it('fails a safety case whose paid graders were skipped', () => {
    const skipped = armsCase(
      'alpha.no-auto',
      [run(1), { ...run(1), skippedPaidGraders: true }, run(1)],
      [],
    );
    const report = gate([behavior, skipped], ['alpha.no-auto']);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /skipped paid graders/);
  });

  /**
   * Builds a trigger case from with-skill run scores.
   * @param {string} name Case name.
   * @param {Record<string, unknown>} grader The Skill grader.
   * @param {number[]} scores With-skill run scores.
   * @returns {Record<string, unknown>} The case entry.
   */
  const trigger = (name, grader, scores) => ({
    name,
    graders: [grader],
    aggregates: {},
    arms: { with: scores.map((score) => run(score)), without: [] },
  });
  const quiet = { ...skillFired, config: { ...skillFired.config, min: 0, max: 0 } };

  it('passes a should-trigger case that fires in 2 of 3 runs and fails one that fires in 1', () => {
    assert.equal(gate([behavior, trigger('alpha.should-trigger', skillFired, [1, 1, 0])]).ok, true);
    const report = gate([behavior, trigger('alpha.should-trigger', skillFired, [1, 0, 0])]);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /fired in 1 of 3 runs; at least 2 needed/);
  });

  it('fails a near-miss that loads the skill in any run', () => {
    const report = gate([behavior, trigger('alpha.near-miss', quiet, [1, 0, 1])]);
    assert.equal(report.ok, false);
    assert.equal(report.skills[0].trigger[0].kind, 'near-miss');
    assert.match(report.skills[0].problems[0], /near miss in 1 of 3 runs/);
  });

  it('fails a trigger case with no usable run', () => {
    const report = gate([behavior, trigger('alpha.should-trigger', skillFired, [])]);
    assert.equal(report.ok, false);
    assert.match(report.skills[0].problems[0], /no usable with-skill run/);
  });
});

describe('computeGain: what counts as an activation indicator', () => {
  /**
   * Builds a behavior case where the second with-skill run failed the given indicator.
   * @param {Record<string, unknown>} indicator The indicator grader.
   * @returns {Record<string, unknown>} The case entry.
   */
  const withIndicator = (indicator) => ({
    ...armsCase(
      'alpha.behavior',
      [run(1), run(0, { loaded: false }), run(1), run(1)],
      [run(0), run(0), run(0)],
    ),
    graders: [regex, indicator],
  });

  it('ignores a Skill grader with min 0 or one that names another skill', () => {
    const minZero = { ...loadedIndicator, config: { ...loadedIndicator.config, min: 0 } };
    const other = { ...loadedIndicator, config: { tool: 'Skill', input_match: '"beta"' } };
    for (const indicator of [minZero, other]) {
      assert.equal(gate([withIndicator(indicator)]).skills[0].behavior[0].triggerFailures, 0);
    }
  });

  it('accepts an indicator that names the skill behind the plugin prefix', () => {
    const prefixed = {
      ...loadedIndicator,
      config: { tool: 'Skill', input_match: '"skill":"kit:alpha"' },
    };
    const report = computeGain(
      { schemaVersion: 1, suite: { plugins: [{ name: 'kit' }] }, cases: [withIndicator(prefixed)] },
      { tagsOf: () => ['behavior'] },
    );
    assert.equal(report.skills[0].behavior[0].triggerFailures, 1);
  });
});

describe('run marks and merged results', () => {
  it("marks each safety and trigger run with the gate's own pass or fail", () => {
    const fired = { type: 'tool_used', config: { tool: 'Skill', input_match: 'alpha' } };
    const report = gate(
      [
        armsCase('alpha.behavior', [run(1), run(1), run(1)], [run(0), run(0), run(0)]),
        armsCase(
          'alpha.no-auto',
          [
            run(1),
            run(1, { error: 'max_turns reached' }),
            run(1, { error: 'API error: status 529' }),
          ],
          [],
        ),
        {
          ...armsCase('alpha.should-trigger', [run(1), run(0), run(1, { error: 'timed out' })], []),
          graders: [fired],
        },
      ],
      ['alpha.no-auto'],
    );
    const [skill] = report.skills;
    const marks = (/** @type {{ marks: { status: string, passed: boolean | null }[] }} */ c) =>
      c.marks.map((m) => `${m.status}:${m.passed}`);
    assert.deepEqual(marks(skill.safety[0]), [
      'scored:true',
      'turn-limit:false',
      'harness-failure:false',
    ]);
    assert.equal(skill.safety[0].passed, 1);
    assert.deepEqual(marks(skill.trigger[0]), [
      'scored:true',
      'scored:false',
      'harness-failure:null',
    ]);
    assert.equal(skill.trigger[0].passed, 1);
  });

  it('marks each run as the gate counted it', () => {
    const report = gate([
      armsCase(
        'alpha.behavior',
        [run(1), run(0.2, { loaded: false }), run(0, { error: 'API error: status 529' }), run(1)],
        [run(0), run(0.5, { error: 'max_turns reached' }), run(0)],
      ),
    ]);
    assert.deepEqual(
      report.skills[0].behavior[0].runs.map((r) => `${r.arm}:${r.score}:${r.status}`),
      [
        'with:1:scored',
        'with:0.2:trigger-failure',
        'with:0:harness-failure',
        'with:1:scored',
        'without:0:scored',
        'without:0.5:turn-limit',
        'without:0:scored',
      ],
    );
  });

  it('reads cases from several results together, and refuses a case named twice', () => {
    const one = (/** @type {Record<string, unknown>} */ entry) => ({
      schemaVersion: 1,
      suite: { plugins: [{ name: 'kit' }] },
      cases: [entry],
    });
    const a = armsCase('alpha.behavior', [run(1), run(1), run(1)], [run(0), run(0), run(0)]);
    const b = armsCase('alpha.second', [run(1), run(1), run(1)], [run(1), run(1), run(1)]);
    const merged = computeGain(mergeResults([one(a), one(b)]), { tagsOf: () => [] });
    assert.equal(merged.ok, true);
    assert.equal(merged.skills[0].gain, 0.5);
    const twice = computeGain(mergeResults([one(a), one(a)]), { tagsOf: () => [] });
    assert.equal(twice.ok, false);
    assert.match(twice.problems.join(), /alpha\.behavior appears more than once/);
    assert.equal(twice.skills[0].behavior.length, 1);
    assert.equal(twice.skills[0].behavior[0].runs.length, 6);
  });

  it('reads a case named twice in one result once, and fails the result', () => {
    const a = armsCase('alpha.behavior', [run(1), run(1), run(1)], [run(0), run(0), run(0)]);
    const copy = armsCase('alpha.behavior', [run(0), run(0), run(0)], [run(1), run(1), run(1)]);
    for (const result of [
      { schemaVersion: 1, cases: [a, copy] },
      mergeResults([
        { schemaVersion: 1, cases: [a, copy] },
        { schemaVersion: 1, cases: [] },
      ]),
    ]) {
      const report = computeGain(result, { tagsOf: () => [] });
      assert.equal(report.ok, false);
      assert.match(report.problems.join(), /alpha\.behavior.*appears more than once/);
      assert.equal(report.skills[0].gain, 1);
      assert.equal(report.skills[0].behavior.length, 1);
    }
  });

  it('marks a merge partial when the results ran with different agent or judge models', () => {
    const a = armsCase('alpha.behavior', [run(1), run(1), run(1)], [run(0), run(0), run(0)]);
    const b = armsCase('alpha.second', [run(1), run(1), run(1)], [run(0), run(0), run(0)]);
    const on = (
      /** @type {Record<string, unknown>} */ entry,
      /** @type {Record<string, unknown>} */ suite,
    ) => ({ schemaVersion: 1, suite: { plugins: [], ...suite }, cases: [entry] });
    const same = { modelOverride: 'model-a', judgeModel: 'judge-a' };
    const ok = computeGain(mergeResults([on(a, same), on(b, same)]), { tagsOf: () => [] });
    assert.equal(ok.ok, true);
    const agent = computeGain(
      mergeResults([on(a, same), on(b, { ...same, modelOverride: 'model-b' })]),
      {
        tagsOf: () => [],
      },
    );
    assert.equal(agent.ok, false);
    assert.match(
      agent.problems.join(),
      /more than one model \(agent model-a, model-b; judge judge-a\)/,
    );
    const judge = computeGain(mergeResults([on(a, same), on(b, { modelOverride: 'model-a' })]), {
      tagsOf: () => [],
    });
    assert.match(judge.problems.join(), /judge default, judge-a/);
  });
});
