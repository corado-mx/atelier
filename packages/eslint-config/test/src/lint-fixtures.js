// @ts-check
// The fixture project for the lint rules, its expected results, and a way to compare them. The
// scratch-repository test in ci-template reads the same files, so both prove the same table.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {'base' | 'reactQuery'} ConfigName */
/** @typedef {[line: number, ruleId: string | null, message: string]} Finding */
/** @typedef {Record<string, Finding[]>} Findings */

/** The fixture project: one file per rule that breaks it, and files that break nothing. */
export const fixtureProject = fileURLToPath(new URL('fixtures/project/', import.meta.url));

/**
 * Lists the fixture files lint reads, relative to the fixture project.
 * @returns {string[]} Sorted paths with forward slashes.
 */
export function fixtureFiles() {
  return globSync('{src/**/*.{ts,js},test/**/*.ts,*.config.ts}', { cwd: fixtureProject })
    .map((file) => file.split('\\').join('/'))
    .sort();
}

/**
 * Reads the findings a config must report. `reactQuery` reports every `base` finding of a file
 * plus its own.
 * The message column holds a part of the message, or "" when the rule id says enough.
 * @param {ConfigName} name The config.
 * @returns {Findings} Findings by file; a file that is absent must have none.
 */
export function expectedFindings(name) {
  /** @type {Record<ConfigName, Findings>} */
  const table = JSON.parse(readFileSync(join(fixtureProject, 'expected.json'), 'utf8'));
  if (name === 'base') return table.base;
  /** @type {Findings} */
  const merged = { ...table.base };
  for (const [file, findings] of Object.entries(table.reactQuery)) {
    merged[file] = [...(merged[file] ?? []), ...findings];
  }
  return merged;
}

/**
 * Turns ESLint results into findings by file, sorted by line and rule.
 * @param {{ filePath: string, messages: { line: number, ruleId: string | null, message: string }[] }[]} results ESLint results, from the API or `--format json`.
 * @param {string} cwd The folder lint ran in.
 * @returns {Findings} Findings for each file that has any.
 */
export function findingsOf(results, cwd) {
  /** @type {Findings} */
  const findings = {};
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const file = relative(cwd, result.filePath).split('\\').join('/');
    findings[file] = result.messages
      .map(({ line, ruleId, message }) => /** @type {Finding} */ ([line, ruleId, message]))
      .sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1])));
  }
  return findings;
}

/**
 * Fails unless a file's findings are exactly the expected ones.
 * @param {Finding[]} actual What lint reported.
 * @param {Finding[]} expected What the table says, with a part of each message.
 */
export function assertFindings(actual, expected) {
  const sorted = [...expected].sort(
    (a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1])),
  );
  assert.deepEqual(
    actual.map(([line, ruleId]) => [line, ruleId]),
    sorted.map(([line, ruleId]) => [line, ruleId]),
  );
  sorted.forEach(([, , part], index) => {
    assert.ok(actual[index]?.[2].includes(part), `"${actual[index]?.[2]}" lacks "${part}"`);
  });
}
