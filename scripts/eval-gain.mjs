#!/usr/bin/env node
// Reads a `claude plugin eval` result (aggregate-result.json or --json output) and fails when any
// skill's behavior gain over the no-plugin baseline is not positive. The eval command's own exit
// code ignores that gain, so CI runs this after it.
// Cases are named `<skill>.<case>`. A trigger case is one whose graders are all `tool_used` on
// `Skill`; every other case is a behavior case. Only behavior cases count toward the gain, because
// a skill that fires always beats a baseline where it cannot exist.
// Usage: node scripts/eval-gain.mjs <result.json> [--json]
// Exit codes: 0 every skill gains, 1 a skill does not gain or the result is unusable, 2 usage error.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {object} CaseGain
 * @property {string} name Case name.
 * @property {number | null} delta With-arm minus without-arm score, or null when not comparable.
 * @property {string | null} problem Why the case has no usable delta, or null.
 */

/**
 * @typedef {object} SkillGain
 * @property {string} skill Skill name, the case name before the first dot.
 * @property {boolean} ok True when every behavior case has a baseline and the mean gain is above zero.
 * @property {number | null} gain Mean behavior-case delta, or null when none is usable.
 * @property {CaseGain[]} behavior Behavior cases, which decide the gain.
 * @property {string[]} trigger Trigger case names, reported but not gated here.
 * @property {string[]} problems Why the skill fails, empty when it passes.
 */

/**
 * @typedef {object} GainReport
 * @property {boolean} ok True when the result is usable and every skill gains.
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
 * Tells whether any run in an arm skipped its paid graders, which makes its score not comparable.
 * @param {unknown} runs The arm's run list.
 * @returns {boolean} True when a run skipped paid graders.
 */
function skippedPaid(runs) {
  return (
    Array.isArray(runs) && runs.some((run) => isRecord(run) && run.skippedPaidGraders === true)
  );
}

/**
 * Tells whether a case only checks whether a skill fired.
 * @param {Record<string, unknown>} entry A case from the result.
 * @returns {boolean} True when every grader is `tool_used` on `Skill`.
 */
export function isTriggerCase(entry) {
  const graders = Array.isArray(entry.graders) ? entry.graders : [];
  return (
    graders.length > 0 &&
    graders.every(
      (grader) =>
        isRecord(grader) &&
        grader.type === 'tool_used' &&
        isRecord(grader.config) &&
        grader.config.tool === 'Skill',
    )
  );
}

/**
 * Reads one behavior case's delta.
 * @param {Record<string, unknown>} entry A case from the result.
 * @param {string} name The case name.
 * @returns {CaseGain} The case's delta, or the reason it has none.
 */
function caseGain(entry, name) {
  const aggregates = isRecord(entry.aggregates) ? entry.aggregates : {};
  const arms = isRecord(entry.arms) ? entry.arms : {};
  if (skippedPaid(arms.with) || skippedPaid(arms.without)) {
    return { name, delta: null, problem: `${name}: paid graders were skipped` };
  }
  if (typeof aggregates.delta !== 'number' || Number.isNaN(aggregates.delta)) {
    return { name, delta: null, problem: `${name}: no baseline delta` };
  }
  return { name, delta: aggregates.delta, problem: null };
}

/**
 * Computes each skill's behavior gain from an eval result document.
 * @param {unknown} result Parsed eval result.
 * @returns {GainReport} The report.
 */
export function computeGain(result) {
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

  /** @type {Map<string, { behavior: CaseGain[], trigger: string[] }>} */
  const bySkill = new Map();
  for (const entry of Array.isArray(result.cases) ? result.cases : []) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const name = entry.name;
    const skill = name.includes('.') ? name.slice(0, name.indexOf('.')) : name;
    const bucket = bySkill.get(skill) ?? { behavior: [], trigger: [] };
    bySkill.set(skill, bucket);
    if (isTriggerCase(entry)) bucket.trigger.push(name);
    else bucket.behavior.push(caseGain(entry, name));
  }
  if (bySkill.size === 0) problems.push('the result has no cases');

  /** @type {SkillGain[]} */
  const skills = [...bySkill.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([skill, { behavior, trigger }]) => {
      /** @type {string[]} */
      const own = [];
      if (behavior.length === 0) own.push('no behavior case, so no gain can be measured');
      for (const item of behavior) if (item.problem !== null) own.push(item.problem);
      const deltas = behavior.flatMap((item) => (item.delta === null ? [] : [item.delta]));
      const gain =
        deltas.length === 0 ? null : deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
      if (gain !== null && gain <= 0) own.push('the behavior gain is not above zero');
      return { skill, ok: own.length === 0, gain, behavior, trigger, problems: own };
    });
  return { ok: problems.length === 0 && skills.every((s) => s.ok), problems, skills };
}

/**
 * Formats a gain as a signed number.
 * @param {number | null} gain The gain.
 * @returns {string} Such as "+0.33", or "none".
 */
function formatGain(gain) {
  if (gain === null) return 'none';
  return `${gain > 0 ? '+' : ''}${gain.toFixed(2)}`;
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const files = argv.filter((arg) => arg !== '--json');
  if (files.length !== 1) {
    process.stderr.write('usage: eval-gain.mjs <result.json> [--json]\n');
    return 2;
  }
  /** @type {unknown} */
  let result;
  try {
    result = JSON.parse(readFileSync(files[0], 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`cannot read ${files[0]}: ${reason}\n`);
    return 2;
  }
  const report = computeGain(result);
  if (json) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    for (const problem of report.problems) process.stdout.write(`FAIL result: ${problem}\n`);
    for (const skill of report.skills) {
      const cases = skill.behavior.map((item) => `${item.name} ${formatGain(item.delta)}`);
      const detail = skill.problems.length > 0 ? `; ${skill.problems.join('; ')}` : '';
      process.stdout.write(
        `${skill.ok ? 'PASS' : 'FAIL'} ${skill.skill} behavior gain ${formatGain(skill.gain)} (${cases.join(', ') || 'no behavior cases'})${detail}\n`,
      );
    }
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
