#!/usr/bin/env node
// Reads a `claude plugin eval` result (aggregate-result.json or --json output) and fails when any
// skill's gain over the no-plugin baseline is not positive. The eval command's own exit code
// ignores that gain, so CI runs this after it.
// Cases are named `<skill>.<case>`; a skill's gain is the mean delta of its cases that ran both arms.
// Usage: node scripts/eval-gain.mjs <result.json> [--json]
// Exit codes: 0 every skill gains, 1 a skill does not gain or the result is unusable, 2 usage error.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {object} SkillGain
 * @property {string} skill Skill name, the case name before the first dot.
 * @property {boolean} ok True when the gain is above zero.
 * @property {number | null} gain Mean delta across compared cases, or null when none compared.
 * @property {number} compared Cases with a delta.
 * @property {string[]} skipped Cases left out, with the reason.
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
  return Array.isArray(runs) && runs.some((run) => isRecord(run) && run.skippedPaidGraders === true);
}

/**
 * Computes each skill's gain from an eval result document.
 * @param {unknown} result Parsed eval result.
 * @returns {GainReport} The report.
 */
export function computeGain(result) {
  /** @type {string[]} */
  const problems = [];
  if (!isRecord(result)) return { ok: false, problems: ['the result is not a JSON object'], skills: [] };
  if (result.schemaVersion !== 1) problems.push(`unsupported schemaVersion ${String(result.schemaVersion)}`);
  if (result.partial === true) {
    problems.push(`the run is partial (${String(result.partialReason ?? 'no reason given')})`);
  }
  const cases = Array.isArray(result.cases) ? result.cases : [];
  if (cases.length === 0) problems.push('the result has no cases');

  /** @type {Map<string, { deltas: number[], skipped: string[] }>} */
  const bySkill = new Map();
  for (const entry of cases) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const name = entry.name;
    const skill = name.includes('.') ? name.slice(0, name.indexOf('.')) : name;
    const bucket = bySkill.get(skill) ?? { deltas: [], skipped: [] };
    bySkill.set(skill, bucket);
    const aggregates = isRecord(entry.aggregates) ? entry.aggregates : {};
    const arms = isRecord(entry.arms) ? entry.arms : {};
    if (skippedPaid(arms.with) || skippedPaid(arms.without)) {
      bucket.skipped.push(`${name}: paid graders skipped`);
    } else if (typeof aggregates.delta !== 'number' || Number.isNaN(aggregates.delta)) {
      bucket.skipped.push(`${name}: no baseline delta`);
    } else {
      bucket.deltas.push(aggregates.delta);
    }
  }

  /** @type {SkillGain[]} */
  const skills = [...bySkill.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([skill, { deltas, skipped }]) => {
      const gain = deltas.length === 0 ? null : deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
      return { skill, ok: gain !== null && gain > 0, gain, compared: deltas.length, skipped };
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
    process.stderr.write(`cannot read ${files[0]}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const report = computeGain(result);
  if (json) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    for (const problem of report.problems) process.stdout.write(`FAIL result: ${problem}\n`);
    for (const skill of report.skills) {
      const note = skill.skipped.length > 0 ? `; skipped ${skill.skipped.join(', ')}` : '';
      process.stdout.write(
        `${skill.ok ? 'PASS' : 'FAIL'} ${skill.skill} gain ${formatGain(skill.gain)} over ${skill.compared} case(s)${note}\n`,
      );
    }
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
