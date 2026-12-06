#!/usr/bin/env node
// Checks that every law in test/formal/LAWS.bend has exactly one passing property test titled
// `law:<name>`, read from the Vitest JSON report of the run that just finished. It reads the report,
// not the source, because a static listing can miss the curried `test.prop(...)('law:<name>')` form,
// and because only the report proves the property ran and passed.
// `@fast-check/vitest` (checked with 0.6.1 on Vitest 5.1.2) reports `test.prop` titles with
// ` (with seed=<n>)` appended; that suffix is removed before matching and kept as the seed.
// Usage: node check-laws.mjs [--laws <LAWS.bend>] --report <vitest-report.json> [--json]
// Exit codes: 0 every law has one passing property, 1 a check fails, 2 usage error or unreadable file.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Default path of the laws file, relative to the package root. */
export const DEFAULT_LAWS = 'test/formal/LAWS.bend';

/** A law starts at column 0: `law <name>:`. */
const LAW_LINE = /^law\s+([A-Za-z_][\w.]*)\s*:/;

/** A law name as the title rule allows it after `law:`. */
const LAW_NAME = /^[A-Za-z_][\w.]*$/;

/** Prefix that marks a test as the property for a law. */
export const TITLE_PREFIX = 'law:';

/** The suffix `@fast-check/vitest` adds to every `test.prop` title. */
const SEED_SUFFIX = / \(with seed=(-?\d+)\)$/;

/**
 * @typedef {object} Failure
 * @property {string} code Stable code: no-laws, duplicate-law, law-without-property,
 *   property-not-passed, duplicate-property, orphan-property, report-invalid.
 * @property {string} law The law name, or the text after `law:` for an orphan; empty when none.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} PropertyTest
 * @property {string} title The test title as reported.
 * @property {string} name The text after `law:`, without a `(with seed=<n>)` suffix.
 * @property {string | null} seed The seed from that suffix, or null when the title has none.
 * @property {string} status The reported status: passed, failed, skipped, pending or todo.
 * @property {string} file The test file the report names, or an empty string.
 */

/**
 * @typedef {object} LawsReport
 * @property {boolean} ok True when no check failed.
 * @property {string[]} laws Law names in file order, duplicates included.
 * @property {PropertyTest[]} properties Every reported test whose title starts with `law:`.
 * @property {Failure[]} failures Failures; empty when the check passes.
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
 * Reads law names from the text of a LAWS.bend file.
 * @param {string} text The file's contents.
 * @returns {string[]} Law names in file order, duplicates included.
 */
export function readLaws(text) {
  /** @type {string[]} */
  const laws = [];
  for (const line of text.split(/\r?\n/)) {
    const match = LAW_LINE.exec(line);
    if (match !== null) laws.push(match[1]);
  }
  return laws;
}

/**
 * Reads every test whose title starts with `law:` from a Vitest JSON report.
 * @param {unknown} report The parsed report.
 * @returns {PropertyTest[] | null} The tests, or null when the report has no `testResults` list.
 */
export function readProperties(report) {
  if (!isRecord(report) || !Array.isArray(report.testResults)) return null;
  /** @type {PropertyTest[]} */
  const properties = [];
  for (const fileResult of report.testResults) {
    if (!isRecord(fileResult) || !Array.isArray(fileResult.assertionResults)) continue;
    const file = typeof fileResult.name === 'string' ? fileResult.name : '';
    for (const test of fileResult.assertionResults) {
      if (!isRecord(test) || typeof test.title !== 'string') continue;
      if (!test.title.startsWith(TITLE_PREFIX)) continue;
      const status = typeof test.status === 'string' ? test.status : 'unknown';
      const rest = test.title.slice(TITLE_PREFIX.length);
      const seed = SEED_SUFFIX.exec(rest);
      const name = seed === null ? rest : rest.slice(0, seed.index);
      properties.push({
        title: test.title,
        name,
        seed: seed === null ? null : seed[1],
        status,
        file,
      });
    }
  }
  return properties;
}

/**
 * Compares the laws with the reported properties.
 * @param {string} lawsText The LAWS.bend contents.
 * @param {unknown} report The parsed Vitest JSON report.
 * @returns {LawsReport} The result.
 */
export function checkLaws(lawsText, report) {
  const laws = readLaws(lawsText);
  /** @type {Failure[]} */
  const failures = [];
  const properties = readProperties(report);
  if (properties === null) {
    failures.push({
      code: 'report-invalid',
      law: '',
      message: 'the report has no "testResults" list; pass the file from --reporter=json',
    });
    return { ok: false, laws, properties: [], failures };
  }
  if (laws.length === 0) {
    failures.push({
      code: 'no-laws',
      law: '',
      message: 'no "law <name>:" line found at the start of a line in the laws file',
    });
  }

  const lawSet = new Set();
  for (const law of laws) {
    if (lawSet.has(law)) {
      failures.push({
        code: 'duplicate-law',
        law,
        message: `law "${law}" appears more than once in the laws file`,
      });
    }
    lawSet.add(law);
  }

  /** @type {Map<string, PropertyTest[]>} */
  const byName = new Map();
  for (const property of properties) {
    const { name } = property;
    if (!LAW_NAME.test(name) || !lawSet.has(name)) {
      failures.push({
        code: 'orphan-property',
        law: name,
        message: `test "${property.title}"${property.file ? ` in ${property.file}` : ''} names no law in the laws file`,
      });
      continue;
    }
    const list = byName.get(name) ?? [];
    list.push(property);
    byName.set(name, list);
  }

  for (const law of lawSet) {
    const matches = byName.get(law) ?? [];
    if (matches.length === 0) {
      failures.push({
        code: 'law-without-property',
        law,
        message: `law "${law}" has no test titled "${TITLE_PREFIX}${law}" in the report`,
      });
      continue;
    }
    if (matches.length > 1) {
      failures.push({
        code: 'duplicate-property',
        law,
        message: `${matches.length} tests are titled "${TITLE_PREFIX}${law}"; keep one`,
      });
    }
    for (const match of matches) {
      if (match.status !== 'passed') {
        failures.push({
          code: 'property-not-passed',
          law,
          message: `test "${match.title}" is ${match.status}, not passed; a skipped property counts as missing`,
        });
      }
    }
  }

  return { ok: failures.length === 0, laws, properties, failures };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  let lawsPath = DEFAULT_LAWS;
  /** @type {string | null} */
  let reportPath = null;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') json = true;
    else if (arg === '--laws' && argv[i + 1] !== undefined) lawsPath = argv[++i];
    else if (arg === '--report' && argv[i + 1] !== undefined) reportPath = argv[++i];
    else {
      reportPath = null;
      break;
    }
  }
  if (reportPath === null) {
    process.stderr.write(
      'usage: check-laws.mjs [--laws <LAWS.bend>] --report <vitest-report.json> [--json]\n',
    );
    return 2;
  }
  /** @type {string} */
  let lawsText;
  /** @type {unknown} */
  let report;
  try {
    lawsText = readFileSync(lawsPath, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`cannot read laws file ${lawsPath}: ${reason}\n`);
    return 2;
  }
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`cannot read report ${reportPath}: ${reason}\n`);
    return 2;
  }
  const result = checkLaws(lawsText, report);
  if (json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    for (const failure of result.failures) {
      process.stdout.write(`FAIL ${failure.code}: ${failure.message}\n`);
    }
    const count = result.failures.length;
    process.stdout.write(
      `${new Set(result.laws).size} laws, ${result.properties.length} law: tests, ${count} failure${count === 1 ? '' : 's'}\n`,
    );
  }
  return result.ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink (Node resolves symlinks in `import.meta.url` but not in `process.argv[1]`).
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
