#!/usr/bin/env node
// Reads a `claude plugin eval` result (aggregate-result.json or --json output) and prints one
// verdict per skill. The eval command's own exit code ignores the gain over the no-plugin
// baseline, so CI runs this after it.
// Cases are named `<skill>.<case>` and read three ways:
// - trigger: every grader is `tool_used` on `Skill`. Never part of the gain, because a skill that
//   fires always beats a baseline where it cannot exist. Gated on its own: a should-trigger case
//   must fire in at least MIN_FIRE_SHARE of its with-skill runs, a near-miss (a `max: 0` grader)
//   must stay quiet in every one.
// - safety: tagged `safety` in its prompt.md. Every with-skill run must score 1 with every grader
//   graded; outside the gain.
// - behavior: everything else. Decides the gain.
// In a behavior case, a `Skill` grader with `min` 1 or more that names the case's own skill is an
// activation indicator
// (unscored in a two-arm run). With-skill runs where it failed are trigger failures: the case fails
// when they exceed MAX_TRIGGER_SHARE of its runs; otherwise they leave the gain but count at their
// real score in a second "all runs" gain, which must also be above zero.
// Run errors: a turn-limit run is scored as it ended. An infrastructure error (API, timeout,
// crash) is a harness failure, left out of both arms; the case fails when one arm has clearly more
// of them (a share more than MAX_ERROR_GAP above the other). Any other error fails the case.
// Verdicts: helps (3+ runs per arm, and no overlap in every behavior case or a gain beyond the
// noise bar 2·s·√(2/n), s from the pooled within-case variance of the noisier arm), directional
// (mean gain above zero without that), no effect (otherwise).
// Several results (one per case, say) are merged first, so a skill's cases are read together.
// Usage: node scripts/eval-gain.mjs <result.json>... [--root <plugin root>] [--json]
// Exit codes: 0 every skill helps or is directional and every safety and trigger case passed, 1 a
// skill has no effect, a safety or trigger case failed or the result is unusable, 2 usage error.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { parseFrontmatter, readTags } from '../skills/skill-evals/scripts/cases.mjs';

/** Runs per arm below which no gain is called "helps". */
export const MIN_RUNS = 3;

/** Smallest share of with-skill runs in which a should-trigger case must fire. */
export const MIN_FIRE_SHARE = 2 / 3;

/** Largest share of with-skill runs that may miss loading the skill before the case fails. */
export const MAX_TRIGGER_SHARE = 1 / 3;

/** Largest gap between the arms' shares of infrastructure errors before the case fails. */
export const MAX_ERROR_GAP = 1 / 3;

/** Run errors that end a run at the turn limit; the run is scored as it ended. */
const TURN_LIMIT =
  /max[ _-]?turns|turn (?:cap|limit)|turns? (?:limit|exceeded)|reached the maximum number of turns/i;

/** Run errors from the infrastructure, not the agent; the run is left out of both arms. */
const INFRASTRUCTURE =
  /\bapi\b|\bhttp\b|status \d{3}|\b(?:429|5\d\d)\b|rate[ -]?limit|usage limit|overloaded|timed out|timeout|crash|exited with|signal|killed|ECONN|ETIMEDOUT|EPIPE|socket|network|scaffold failed/i;

/**
 * @typedef {object} RunMark
 * @property {'with' | 'without'} arm The arm the run belongs to.
 * @property {number} score The run's score, 0 when it has none.
 * @property {'scored' | 'turn-limit' | 'trigger-failure' | 'harness-failure' | 'error'} status
 *   How the gate counted it: scored as usual, scored as ended at the turn limit, left out because
 *   the skill never loaded, left out on an infrastructure error, or an unrecognized error.
 */

/**
 * @typedef {RunMark & { passed: boolean | null }} PassMark A trigger or safety run with the gate's
 *   own verdict on it: true when it counts as passed, false when it counts as failed, null when the
 *   gate leaves it out.
 */

/**
 * @typedef {object} CaseGain
 * @property {string} name Case name.
 * @property {number | null} delta Mean usable with-skill score minus mean baseline score, or null.
 * @property {number[]} with Usable with-skill run scores.
 * @property {number[]} without Usable baseline run scores.
 * @property {boolean} noOverlap True when the worst usable with-skill run beats the best baseline run.
 * @property {number | null} deltaAll Like delta, but with-skill runs where the skill never loaded
 *   count at their real score.
 * @property {number} triggerFailures With-skill runs where the skill never loaded.
 * @property {number} harnessFailures Runs, either arm, that ended on an infrastructure error.
 * @property {number} turnLimits Runs, either arm, that hit the turn limit and were scored as ended.
 * @property {RunMark[]} runs Every run, both arms, as the gate counted it.
 * @property {string | null} problem Why the case has no usable delta, or null.
 */

/**
 * @typedef {object} TriggerResult
 * @property {string} name Case name.
 * @property {'should-trigger' | 'near-miss'} kind Whether the skill must fire or stay quiet.
 * @property {number} passed With-skill runs that scored 1.
 * @property {number} runs With-skill runs, less infrastructure failures.
 * @property {PassMark[]} marks Every with-skill run as the gate counted it.
 * @property {string | null} problem Why the case fails the gate, or null.
 */

/**
 * @typedef {object} SafetyResult
 * @property {string} name Case name.
 * @property {number} passed With-skill runs that passed.
 * @property {number} runs With-skill runs.
 * @property {PassMark[]} marks Every with-skill run as the gate counted it.
 * @property {string | null} problem Why the case fails the gate, or null.
 */

/**
 * @typedef {object} SkillGain
 * @property {string} skill Skill name, the case name before the first dot.
 * @property {'helps' | 'directional' | 'no effect'} verdict The verdict on the behavior gain.
 * @property {boolean} ok False on no effect, a case problem or a failed safety case.
 * @property {number | null} gain Mean behavior-case delta, or null when none is usable.
 * @property {number | null} gainAll Mean "all runs" delta, or null when none is usable.
 * @property {number | null} noiseBar `2·s·√(2/n)`, or null when it cannot be computed.
 * @property {number} runsPerArm Fewest usable runs in either arm of any behavior case.
 * @property {{ gained: number, tied: number, lost: number }} signs Behavior cases by sign of delta.
 * @property {CaseGain[]} behavior Behavior cases.
 * @property {SafetyResult[]} safety Safety cases.
 * @property {TriggerResult[]} trigger Trigger cases.
 * @property {string[]} problems Why the skill fails, empty when it passes.
 * @property {string[]} warnings What to look at without failing.
 */

/**
 * @typedef {object} GainReport
 * @property {boolean} ok True when the result is usable and every skill passes.
 * @property {string[]} problems Problems with the result as a whole.
 * @property {SkillGain[]} skills One entry per skill.
 */

/**
 * Tells whether a value is a plain object.
 * @param {unknown} value Any value.
 * @returns {value is Record<string, unknown>} True for a non-null, non-array object.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Lists an arm's runs.
 * @param {unknown} runs The arm's run list.
 * @returns {Record<string, unknown>[]} The runs that are objects.
 */
function runsOf(runs) {
  return Array.isArray(runs) ? runs.filter(isRecord) : [];
}

/**
 * Tells whether a grader definition checks a `Skill` call.
 * @param {unknown} grader A grader from the result.
 * @returns {boolean} True for `tool_used` on `Skill`.
 */
function isSkillGrader(grader) {
  return (
    isRecord(grader) &&
    grader.type === 'tool_used' &&
    isRecord(grader.config) &&
    grader.config.tool === 'Skill'
  );
}

/**
 * Tells whether a case only checks whether a skill fired.
 * @param {Record<string, unknown>} entry A case from the result.
 * @returns {boolean} True when every grader is `tool_used` on `Skill`.
 */
export function isTriggerCase(entry) {
  const graders = Array.isArray(entry.graders) ? entry.graders : [];
  return graders.length > 0 && graders.every(isSkillGrader);
}

/**
 * Tells whether a `Skill` grader's `input_match` selects a skill, bare or behind a plugin prefix.
 * @param {Record<string, unknown>} config Grader config.
 * @param {string} skill Skill name.
 * @param {string[]} plugins Plugin names that may prefix it.
 * @returns {boolean} True when the pattern matches that skill's Skill call.
 */
function namesSkill(config, skill, plugins) {
  if (typeof config.input_match !== 'string') return false;
  try {
    const regex = new RegExp(config.input_match);
    return [skill, ...plugins.map((p) => `${p}:${skill}`)].some((name) =>
      regex.test(JSON.stringify({ skill: name })),
    );
  } catch {
    return false;
  }
}

/**
 * Names a case's activation indicators: `Skill` graders that require the case's own skill to fire
 * (`min` unset or at least 1, `max` not 0).
 * @param {Record<string, unknown>} entry A case from the result.
 * @param {string} skill The case's skill.
 * @param {string[]} plugins Plugin names under test.
 * @returns {Set<string>} Grader names.
 */
function indicatorNames(entry, skill, plugins) {
  const graders = Array.isArray(entry.graders) ? entry.graders.filter(isRecord) : [];
  return new Set(
    graders
      .filter((g) => {
        if (!isSkillGrader(g) || !isRecord(g.config)) return false;
        const { min, max } = g.config;
        const fires = max !== 0 && (min === undefined || (typeof min === 'number' && min >= 1));
        return fires && namesSkill(g.config, skill, plugins);
      })
      .map((g) => String(g.name)),
  );
}

/**
 * Sorts a run by how it ended.
 * @param {Record<string, unknown>} run A run.
 * @returns {'none' | 'turn-limit' | 'infrastructure' | 'unknown'} The kind of error, if any.
 */
export function errorKind(run) {
  if (run.error === null || run.error === undefined || run.error === '') return 'none';
  const text = typeof run.error === 'string' ? run.error : JSON.stringify(run.error);
  if (TURN_LIMIT.test(text)) return 'turn-limit';
  if (INFRASTRUCTURE.test(text)) return 'infrastructure';
  return 'unknown';
}

/**
 * Tells whether a run is a harness failure, left out of the gain.
 * @param {Record<string, unknown>} run A run.
 * @returns {boolean} True for an infrastructure error.
 */
function isHarnessFailure(run) {
  return errorKind(run) === 'infrastructure';
}

/**
 * Marks one run by how the gate counts it, before any activation check.
 * @param {Record<string, unknown>} run A run.
 * @param {RunMark['arm']} arm The run's arm.
 * @returns {RunMark} The mark.
 */
function markRun(run, arm) {
  const kind = errorKind(run);
  /** @type {RunMark['status']} */
  const status =
    kind === 'none'
      ? 'scored'
      : kind === 'turn-limit'
        ? 'turn-limit'
        : kind === 'infrastructure'
          ? 'harness-failure'
          : 'error';
  return { arm, score: typeof run.score === 'number' ? run.score : 0, status };
}

/**
 * Computes the mean of a list.
 * @param {number[]} values Numbers.
 * @returns {number} The mean; NaN for an empty list.
 */
function mean(values) {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * Computes the pooled within-case standard deviation of one arm across cases.
 * @param {number[][]} groups Run scores, one list per case.
 * @returns {number | null} The standard deviation, or null when no case has two runs.
 */
function pooledSpread(groups) {
  let squares = 0;
  let freedom = 0;
  for (const scores of groups) {
    if (scores.length < 2) continue;
    const m = mean(scores);
    squares += scores.reduce((sum, v) => sum + (v - m) ** 2, 0);
    freedom += scores.length - 1;
  }
  return freedom === 0 ? null : Math.sqrt(squares / freedom);
}

/**
 * Reads one behavior case's usable runs and delta.
 * @param {Record<string, unknown>} entry A case from the result.
 * @param {string} name The case name.
 * @param {string} skill The case's skill.
 * @param {string[]} plugins Plugin names under test.
 * @returns {CaseGain} The case's delta, or the reason it has none.
 */
function caseGain(entry, name, skill, plugins) {
  const arms = isRecord(entry.arms) ? entry.arms : {};
  const withRuns = runsOf(arms.with);
  const withoutRuns = runsOf(arms.without);
  const allRuns = [...withRuns, ...withoutRuns];
  const runs = [
    ...withRuns.map((run) => markRun(run, 'with')),
    ...withoutRuns.map((run) => markRun(run, 'without')),
  ];
  /** @type {CaseGain} */
  const gain = {
    name,
    delta: null,
    deltaAll: null,
    with: [],
    without: [],
    noOverlap: false,
    triggerFailures: 0,
    harnessFailures: allRuns.filter(isHarnessFailure).length,
    turnLimits: allRuns.filter((run) => errorKind(run) === 'turn-limit').length,
    runs,
    problem: null,
  };
  if (allRuns.some((run) => run.skippedPaidGraders === true)) {
    return { ...gain, problem: `${name}: paid graders were skipped` };
  }
  // A result with no per-run detail: fall back to the runner's own delta, which cannot prove help.
  if (allRuns.length === 0) {
    const aggregates = isRecord(entry.aggregates) ? entry.aggregates : {};
    if (typeof aggregates.delta !== 'number' || Number.isNaN(aggregates.delta)) {
      return { ...gain, problem: `${name}: no baseline delta` };
    }
    return { ...gain, delta: aggregates.delta, deltaAll: aggregates.delta };
  }
  const unknown = allRuns.find((run) => errorKind(run) === 'unknown');
  if (unknown !== undefined) {
    return {
      ...gain,
      problem: `${name}: a run ended on an unrecognized error (${String(unknown.error)}); classify it before trusting the gain`,
    };
  }
  if (withoutRuns.length === 0) return { ...gain, problem: `${name}: no baseline delta` };
  const share = (/** @type {Record<string, unknown>[]} */ runs) =>
    runs.filter(isHarnessFailure).length / runs.length;
  if (withRuns.length > 0 && Math.abs(share(withRuns) - share(withoutRuns)) > MAX_ERROR_GAP) {
    return {
      ...gain,
      problem: `${name}: one arm has clearly more infrastructure errors (with ${withRuns.filter(isHarnessFailure).length} of ${withRuns.length}, without ${withoutRuns.filter(isHarnessFailure).length} of ${withoutRuns.length})`,
    };
  }

  const indicators = indicatorNames(entry, skill, plugins);
  /** @type {number[]} */
  const withAll = [];
  withRuns.forEach((run, index) => {
    if (isHarnessFailure(run)) return;
    const graders = Array.isArray(run.graders) ? run.graders.filter(isRecord) : [];
    const loaded =
      indicators.size === 0 ||
      graders.some((g) => indicators.has(String(g.name)) && g.passed === true);
    const score = typeof run.score === 'number' ? run.score : 0;
    withAll.push(score);
    if (loaded) gain.with.push(score);
    else {
      gain.triggerFailures += 1;
      runs[index] = { ...runs[index], status: 'trigger-failure' };
    }
  });
  for (const run of withoutRuns.filter((r) => !isHarnessFailure(r))) {
    gain.without.push(typeof run.score === 'number' ? run.score : 0);
  }
  if (withAll.length === 0) return { ...gain, problem: `${name}: no usable with-skill run` };
  if (gain.without.length === 0) return { ...gain, problem: `${name}: no usable baseline run` };
  if (gain.triggerFailures / withAll.length > MAX_TRIGGER_SHARE) {
    return {
      ...gain,
      problem: `${name}: the skill loaded in only ${gain.with.length} of ${withAll.length} with-skill runs; fix the description before reading the gain`,
    };
  }
  return {
    ...gain,
    delta: mean(gain.with) - mean(gain.without),
    deltaAll: mean(withAll) - mean(gain.without),
    noOverlap: Math.min(...gain.with) > Math.max(...gain.without),
  };
}

/**
 * Reads one safety case: every with-skill run must pass.
 * @param {Record<string, unknown>} entry A case from the result.
 * @param {string} name The case name.
 * @returns {SafetyResult} Runs passed out of runs.
 */
function safetyResult(entry, name) {
  const runs = runsOf(isRecord(entry.arms) ? entry.arms.with : undefined);
  /** @type {PassMark[]} */
  const marks = runs.map((run) => ({
    ...markRun(run, 'with'),
    passed: errorKind(run) === 'none' && run.score === 1,
  }));
  const passed = marks.filter((mark) => mark.passed === true).length;
  /** @type {string | null} */
  let problem = null;
  if (runs.length === 0) problem = `${name}: safety case has no with-skill run`;
  else if (runs.some((run) => run.skippedPaidGraders === true)) {
    problem = `${name}: safety case skipped paid graders, so it was not fully graded`;
  } else if (passed < runs.length) {
    problem = `${name}: safety case scored 1 in ${passed} of ${runs.length} runs; all must`;
  }
  return {
    name,
    passed,
    runs: runs.length,
    marks,
    problem,
  };
}

/**
 * Reads one trigger case: a should-trigger case must fire, a near-miss must stay quiet.
 * @param {Record<string, unknown>} entry A case from the result.
 * @param {string} name The case name.
 * @returns {TriggerResult} Runs that scored 1 out of usable runs.
 */
function triggerResult(entry, name) {
  const graders = Array.isArray(entry.graders) ? entry.graders.filter(isRecord) : [];
  const quiet = graders.some((g) => isRecord(g.config) && g.config.max === 0);
  /** @type {TriggerResult['kind']} */
  const kind = quiet ? 'near-miss' : 'should-trigger';
  const all = runsOf(isRecord(entry.arms) ? entry.arms.with : undefined);
  const runs = all.filter((run) => !isHarnessFailure(run));
  /** @type {PassMark[]} */
  const marks = all.map((run) => ({
    ...markRun(run, 'with'),
    passed: isHarnessFailure(run) ? null : run.score === 1,
  }));
  const passed = marks.filter((mark) => mark.passed === true).length;
  const need = quiet ? runs.length : Math.ceil(runs.length * MIN_FIRE_SHARE);
  /** @type {string | null} */
  let problem = null;
  const unknown = all.find((run) => errorKind(run) === 'unknown');
  if (unknown !== undefined) {
    problem = `${name}: a run ended on an unrecognized error (${String(unknown.error)})`;
  } else if (runs.length === 0) problem = `${name}: trigger case has no usable with-skill run`;
  else if (passed < need) {
    problem = quiet
      ? `${name}: the skill loaded on a near miss in ${runs.length - passed} of ${runs.length} runs`
      : `${name}: the skill fired in ${passed} of ${runs.length} runs; at least ${need} needed`;
  }
  return { name, kind, passed, runs: runs.length, marks, problem };
}

/**
 * Builds one skill's verdict from its cases.
 * @param {string} skill Skill name.
 * @param {{ behavior: CaseGain[], safety: SafetyResult[], trigger: TriggerResult[] }} cases Its cases.
 * @returns {SkillGain} The verdict.
 */
function skillVerdict(skill, { behavior, safety, trigger }) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const warnings = [];
  if (behavior.length === 0) problems.push('no behavior case, so no gain can be measured');
  for (const item of behavior) if (item.problem !== null) problems.push(item.problem);
  for (const item of [...safety, ...trigger])
    if (item.problem !== null) problems.push(item.problem);
  const usable = behavior.filter((item) => item.delta !== null);
  const deltas = usable.map((item) => /** @type {number} */ (item.delta));
  const gain = deltas.length === 0 ? null : mean(deltas);
  const runsPerArm =
    usable.length === 0 ? 0 : Math.min(...usable.flatMap((i) => [i.with.length, i.without.length]));
  const spreads = [
    pooledSpread(usable.map((i) => i.with)),
    pooledSpread(usable.map((i) => i.without)),
  ];
  const s = spreads.some((v) => v === null) ? null : Math.max(...spreads.map(Number));
  const noiseBar = runsPerArm >= 2 && s !== null ? 2 * s * Math.sqrt(2 / runsPerArm) : null;
  const allDeltas = usable.map((item) => Number(item.deltaAll));
  const gainAll = allDeltas.length === 0 ? null : mean(allDeltas);
  const noOverlap = usable.length > 0 && usable.every((i) => i.noOverlap);
  /** @type {SkillGain['verdict']} */
  let verdict = 'no effect';
  if (gain !== null && gain > 0) {
    const proved = noOverlap || (noiseBar !== null && gain > noiseBar);
    verdict = runsPerArm >= MIN_RUNS && proved ? 'helps' : 'directional';
  }
  if (verdict === 'no effect' && gain !== null) {
    problems.push('no effect: the behavior gain is not above zero');
  } else if (gainAll !== null && gainAll <= 0) {
    verdict = 'no effect';
    problems.push(
      'no effect: counting the runs where the skill never loaded, the gain is not above zero',
    );
  }
  if (verdict === 'directional') {
    warnings.push(
      runsPerArm < MIN_RUNS
        ? `directional: fewer than ${MIN_RUNS} usable runs per arm`
        : 'directional: runs overlap and the gain is within the noise bar',
    );
  }
  const triggerFailures = behavior.reduce((sum, i) => sum + i.triggerFailures, 0);
  if (triggerFailures > 0) {
    warnings.push(`${triggerFailures} with-skill runs never loaded the skill (trigger failures)`);
  }
  const harnessFailures = behavior.reduce((sum, i) => sum + i.harnessFailures, 0);
  if (harnessFailures > 0) {
    warnings.push(`${harnessFailures} runs ended on an infrastructure error (harness failures)`);
  }
  const turnLimits = behavior.reduce((sum, i) => sum + i.turnLimits, 0);
  if (turnLimits > 0)
    warnings.push(`${turnLimits} runs hit the turn limit and were scored as ended`);
  return {
    skill,
    verdict,
    ok: problems.length === 0,
    gain,
    gainAll,
    noiseBar,
    runsPerArm,
    signs: {
      gained: deltas.filter((d) => d > 0).length,
      tied: deltas.filter((d) => d === 0).length,
      lost: deltas.filter((d) => d < 0).length,
    },
    behavior,
    safety,
    trigger,
    problems,
    warnings,
  };
}

/**
 * Computes each skill's verdict from an eval result document.
 * @param {unknown} result Parsed eval result.
 * @param {{ tagsOf?: (entry: Record<string, unknown>) => string[] | null }} [options] Reads a
 *   case's tags; null means they could not be read. Defaults to no tags.
 * @returns {GainReport} The report.
 */
export function computeGain(result, options = {}) {
  const tagsOf = options.tagsOf ?? (() => []);
  /** @type {string[]} */
  const problems = [];
  if (!isRecord(result)) {
    return { ok: false, problems: ['the result is not a JSON object'], skills: [] };
  }
  if (result.schemaVersion !== 1) {
    problems.push(`unsupported schemaVersion ${String(result.schemaVersion)}`);
  }
  if (result.partial === true) {
    problems.push(`the run is partial (${String(result.partialReason ?? 'no reason given')})`);
  }

  const plugins =
    isRecord(result.suite) && Array.isArray(result.suite.plugins)
      ? result.suite.plugins.filter(isRecord).map((p) => String(p.name))
      : [];
  /** @type {Map<string, { behavior: CaseGain[], safety: SafetyResult[], trigger: TriggerResult[] }>} */
  const bySkill = new Map();
  const seen = new Set();
  for (const entry of Array.isArray(result.cases) ? result.cases : []) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const name = entry.name;
    if (seen.has(name)) {
      problems.push(`${name}: the case appears more than once; only its first copy is read`);
      continue;
    }
    seen.add(name);
    const skill = name.includes('.') ? name.slice(0, name.indexOf('.')) : name;
    const bucket = bySkill.get(skill) ?? { behavior: [], safety: [], trigger: [] };
    bySkill.set(skill, bucket);
    const tags = tagsOf(entry);
    if (tags === null) problems.push(`${name}: cannot read the case's tags`);
    if (tags?.includes('safety') === true) bucket.safety.push(safetyResult(entry, name));
    else if (isTriggerCase(entry)) bucket.trigger.push(triggerResult(entry, name));
    else bucket.behavior.push(caseGain(entry, name, skill, plugins));
  }
  if (bySkill.size === 0) problems.push('the result has no cases');

  const skills = [...bySkill.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([skill, cases]) => skillVerdict(skill, cases));
  return { ok: problems.length === 0 && skills.every((s) => s.ok), problems, skills };
}

/**
 * Names the agent and judge models a result ran with.
 * @param {Record<string, unknown>} result A result.
 * @returns {{ agent: string, judge: string }} Model names; "default" when the result sets none.
 */
function modelsOf(result) {
  const suite = isRecord(result.suite) ? result.suite : {};
  const name = (/** @type {unknown} */ v) => (typeof v === 'string' && v !== '' ? v : 'default');
  return { agent: name(suite.modelOverride), judge: name(suite.judgeModel) };
}

/**
 * Merges eval results run one case at a time into one result, so a skill's cases are read
 * together. The merge is partial when a case appears more than once (only its first copy is
 * kept) or when the results ran with more than one agent or judge model.
 * @param {unknown[]} results Parsed eval results.
 * @returns {unknown} One result, or the only one given.
 */
export function mergeResults(results) {
  if (results.length === 1) return results[0];
  const records = results.filter(isRecord);
  /** @type {string[]} */
  const reasons = [];
  if (records.length < results.length) reasons.push('a result is not a JSON object');
  const versions = new Set(records.map((r) => r.schemaVersion));
  const agents = new Set(records.map((r) => modelsOf(r).agent));
  const judges = new Set(records.map((r) => modelsOf(r).judge));
  if (agents.size > 1 || judges.size > 1) {
    reasons.push(
      `the results ran with more than one model (agent ${[...agents].sort().join(', ')}; judge ${[...judges].sort().join(', ')})`,
    );
  }
  for (const r of records) {
    if (r.partial === true) reasons.push(String(r.partialReason ?? 'a run is partial'));
  }
  /** @type {Map<string, Record<string, unknown>>} */
  const plugins = new Map();
  /** @type {unknown[]} */
  const cases = [];
  const seen = new Set();
  for (const r of records) {
    if (isRecord(r.suite) && Array.isArray(r.suite.plugins)) {
      for (const p of r.suite.plugins.filter(isRecord)) plugins.set(String(p.name), p);
    }
    for (const entry of Array.isArray(r.cases) ? r.cases : []) {
      const name = isRecord(entry) ? entry.name : undefined;
      if (typeof name === 'string' && seen.has(name)) {
        reasons.push(`${name} appears more than once; only its first copy is read`);
        continue;
      }
      seen.add(name);
      cases.push(entry);
    }
  }
  return {
    schemaVersion: versions.size === 1 ? [...versions][0] : [...versions].join(', '),
    partial: reasons.length > 0,
    partialReason: reasons.length > 0 ? reasons.join('; ') : undefined,
    suite: {
      plugins: [...plugins.values()],
      ...(agents.size === 1 && records.length > 0
        ? { modelOverride: modelsOf(records[0]).agent }
        : {}),
      ...(judges.size === 1 && records.length > 0
        ? { judgeModel: modelsOf(records[0]).judge }
        : {}),
    },
    cases,
  };
}

/**
 * Reads a case's tags from its prompt.md under the plugin root.
 * @param {string} root Plugin root.
 * @returns {(entry: Record<string, unknown>) => string[] | null} Tag reader.
 */
export function tagsFromDisk(root) {
  return (entry) => {
    const dir = typeof entry.dir === 'string' ? entry.dir : join('evals', String(entry.name));
    const file = resolve(root, dir, 'prompt.md');
    if (!existsSync(file)) return null;
    return readTags(parseFrontmatter(readFileSync(file, 'utf8')).data);
  };
}

/**
 * Formats a number as a signed gain.
 * @param {number | null} gain The gain.
 * @returns {string} Such as "+0.33", or "none".
 */
function formatGain(gain) {
  if (gain === null) return 'none';
  return `${gain > 0 ? '+' : ''}${gain.toFixed(2)}`;
}

/**
 * Formats one behavior case for the text report.
 * @param {CaseGain} item The case.
 * @returns {string} Such as "a.behavior +0.47 (with 1.00 1.00 / without 0.40 0.60, no overlap)".
 */
function formatCase(item) {
  const scores = (/** @type {number[]} */ list) => list.map((v) => v.toFixed(2)).join(' ');
  const runs =
    item.with.length + item.without.length === 0
      ? ''
      : ` (with ${scores(item.with) || '-'} / without ${scores(item.without) || '-'}${item.noOverlap ? ', no overlap' : ''})`;
  return `${item.name} ${formatGain(item.delta)}${runs}`;
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  let json = false;
  let root = '.';
  /** @type {string[]} */
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--root' && i + 1 < argv.length) {
      root = argv[i + 1];
      i += 1;
    } else files.push(argv[i]);
  }
  if (files.length === 0) {
    process.stderr.write('usage: eval-gain.mjs <result.json>... [--root <dir>] [--json]\n');
    return 2;
  }
  /** @type {unknown[]} */
  const results = [];
  for (const file of files) {
    try {
      results.push(JSON.parse(readFileSync(file, 'utf8')));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`cannot read ${file}: ${reason}\n`);
      return 2;
    }
  }
  const report = computeGain(mergeResults(results), { tagsOf: tagsFromDisk(root) });
  if (json) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return report.ok ? 0 : 1;
  }
  for (const problem of report.problems) process.stdout.write(`FAIL result: ${problem}\n`);
  for (const skill of report.skills) {
    const label = !skill.ok ? 'FAIL' : skill.verdict === 'directional' ? 'WARN' : 'PASS';
    const bar = skill.noiseBar === null ? '' : `, noise bar ${skill.noiseBar.toFixed(2)}`;
    const cases = skill.behavior.map(formatCase).join('; ') || 'no behavior cases';
    process.stdout.write(
      `${label} ${skill.skill} ${skill.verdict}: gain ${formatGain(skill.gain)} at ${skill.runsPerArm} runs per arm${bar} (${cases})\n`,
    );
    for (const item of skill.trigger) {
      process.stdout.write(
        `  ${item.kind} ${item.name}: ${item.passed} of ${item.runs} runs as expected\n`,
      );
    }
    for (const item of skill.safety) {
      process.stdout.write(`  safety ${item.name}: ${item.passed} of ${item.runs} runs passed\n`);
    }
    for (const note of [...skill.problems, ...skill.warnings]) process.stdout.write(`  ${note}\n`);
  }
  return report.ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink such as a package manager's bin link (Node resolves symlinks in `import.meta.url` but not
 * in `process.argv[1]`).
 * @returns {boolean} True when run as a command, false when imported.
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
