#!/usr/bin/env node
// Verifies a reviewer's findings against the review package: every finding quotes a line that is
// in the packaged file at its `path:line`, every blocker sits on an added line and names a
// reachable trigger, the verdict matches the severities, and the reviewer is not the writer.
// Usage: node check-findings.mjs <package-dir> <findings.json> [--json]
// Exit codes: 0 every finding passes, 1 problems found, 2 usage error or unreadable input.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { compareModels } from './models.mjs';

/** Finding severities, most severe first. */
export const SEVERITIES = ['blocker', 'should', 'nit'];

/** Review verdicts. */
export const VERDICTS = ['approve', 'request-changes', 'comment'];

/** Shortest quote that can anchor a finding, in characters after collapsing whitespace. */
export const MIN_QUOTE_CHARS = 8;

/** How many lines around `line` a quote may sit. */
const QUOTE_SLACK = 3;

/**
 * @typedef {object} Problem
 * @property {string} id Finding id, or "review" for the review as a whole.
 * @property {string} code Stable problem code.
 * @property {string} message One line for people.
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
 * Reads a string field, or an empty string when it is missing or not a string.
 * @param {Record<string, unknown>} record Object to read.
 * @param {string} key Field name.
 * @returns {string} The trimmed value.
 */
function text(record, key) {
  const value = record[key];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Collapses whitespace so a quote matches across indentation and line breaks.
 * @param {string} value Text.
 * @returns {string} Text with single spaces.
 */
function squash(value) {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Reads the added line numbers per file that the package manifest records.
 * @param {Record<string, unknown>} manifest The parsed manifest.
 * @returns {Map<string, Set<number>>} Added line numbers per file.
 */
export function manifestAddedLines(manifest) {
  /** @type {Map<string, Set<number>>} */
  const added = new Map();
  const record = manifest.addedLines;
  if (!isRecord(record)) return added;
  for (const [path, lines] of Object.entries(record)) {
    if (!Array.isArray(lines)) continue;
    added.set(path, new Set(lines.filter((line) => Number.isInteger(line))));
  }
  return added;
}

/**
 * Checks a findings document against a review package.
 * @param {string} packageDir The package folder.
 * @param {unknown} findings The parsed findings document.
 * @returns {{ ok: boolean, problems: Problem[] }} The result.
 */
export function checkFindings(packageDir, findings) {
  /** @type {Problem[]} */
  const problems = [];
  /**
   * Records one problem.
   * @param {string} id Finding id or "review".
   * @param {string} code Stable code.
   * @param {string} message One line for people.
   * @returns {void}
   */
  const add = (id, code, message) => {
    problems.push({ id, code, message });
  };
  /** @type {unknown} */
  const manifest = JSON.parse(readFileSync(join(packageDir, 'manifest.json'), 'utf8'));
  if (!isRecord(manifest) || !isRecord(findings)) {
    add('review', 'bad-input', 'the manifest and the findings must both be JSON objects');
    return { ok: false, problems };
  }
  const writer = text(manifest, 'writer');
  const reviewer = text(findings, 'reviewer');
  if (reviewer === '') add('review', 'reviewer-missing', 'the review must name the reviewer model');
  else if (compareModels(reviewer, writer) === 'same') {
    add('review', 'same-model', `the reviewer ${reviewer} is the model that wrote the change`);
  } else if (compareModels(reviewer, writer) === 'unsure') {
    add(
      'review',
      'model-unsure',
      `cannot tell ${reviewer} from the writer ${writer}; use full ids`,
    );
  } else if (compareModels(reviewer, text(manifest, 'reviewer')) !== 'same') {
    add(
      'review',
      'reviewer-mismatch',
      `the package was prepared for ${text(manifest, 'reviewer')}, not ${reviewer}`,
    );
  }
  const files = Array.isArray(manifest.files)
    ? manifest.files.filter((file) => typeof file === 'string')
    : [];
  const added = manifestAddedLines(manifest);
  const list = Array.isArray(findings.findings) ? findings.findings : null;
  if (list === null)
    add('review', 'findings-missing', 'the review needs a "findings" array, empty when none');
  const seen = new Set();
  let blockers = 0;
  for (const [index, item] of (list ?? []).entries()) {
    if (!isRecord(item)) {
      add(`#${index + 1}`, 'bad-finding', 'each finding must be an object');
      continue;
    }
    const id = text(item, 'id') || `#${index + 1}`;
    if (seen.has(id)) add(id, 'duplicate-id', 'finding ids must be unique');
    seen.add(id);
    const severity = text(item, 'severity');
    if (!SEVERITIES.includes(severity)) {
      add(id, 'bad-severity', `severity must be one of ${SEVERITIES.join(', ')}`);
    }
    if (severity === 'blocker') blockers += 1;
    for (const key of ['evidence', 'fix']) {
      if (text(item, key) === '') add(id, `${key}-missing`, `the finding needs "${key}"`);
    }
    const path = text(item, 'path');
    const line = item.line;
    if (!files.includes(path)) {
      add(id, 'path-not-in-package', `"${path}" is not a changed file in the package`);
      continue;
    }
    const target = resolve(packageDir, 'files', path);
    if (!target.startsWith(`${resolve(packageDir, 'files')}${sep}`) || !existsSync(target)) {
      add(id, 'path-not-in-package', `"${path}" is not in the package`);
      continue;
    }
    const lines = readFileSync(target, 'utf8').split('\n');
    if (typeof line !== 'number' || !Number.isInteger(line) || line < 1 || line > lines.length) {
      add(id, 'bad-line', `line must be a whole number from 1 to ${lines.length}`);
      continue;
    }
    const quote = squash(text(item, 'quote'));
    const window = squash(
      lines.slice(Math.max(0, line - 1 - QUOTE_SLACK), line + QUOTE_SLACK).join('\n'),
    );
    if (quote === '') add(id, 'quote-missing', 'the finding needs a verbatim quote of the line');
    else if (quote.length < MIN_QUOTE_CHARS || (quote.match(/\w/g) ?? []).length < 2) {
      add(
        id,
        'quote-trivial',
        `quote at least ${MIN_QUOTE_CHARS} characters of the line, with its words, not just punctuation`,
      );
    } else if (!window.includes(quote)) {
      add(
        id,
        'quote-not-found',
        `the quote is not at ${path}:${line} (within ${QUOTE_SLACK} lines)`,
      );
    }
    if (severity === 'blocker') {
      if (text(item, 'trigger') === '') {
        add(
          id,
          'trigger-missing',
          'a blocker names the reachable input or call sequence that triggers it',
        );
      }
      if (!(added.get(path) ?? new Set()).has(line)) {
        add(
          id,
          'blocker-outside-diff',
          `${path}:${line} is not an added or changed line; a pre-existing issue is not a blocker`,
        );
      }
    }
  }
  const verdict = text(findings, 'verdict');
  if (!VERDICTS.includes(verdict))
    add('review', 'bad-verdict', `verdict must be one of ${VERDICTS.join(', ')}`);
  else if ((verdict === 'request-changes') !== blockers > 0) {
    add(
      'review',
      'verdict-mismatch',
      blockers > 0
        ? `${blockers} blocker(s) found, so the verdict is request-changes`
        : 'request-changes needs at least one blocker',
    );
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const args = argv.filter((arg) => arg !== '--json');
  if (args.length !== 2) {
    process.stderr.write('usage: check-findings.mjs <package-dir> <findings.json> [--json]\n');
    return 2;
  }
  let result;
  try {
    result = checkFindings(args[0], JSON.parse(readFileSync(args[1], 'utf8')));
  } catch (error) {
    process.stderr.write(
      `cannot check: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    for (const problem of result.problems) {
      process.stdout.write(`${problem.id}: ${problem.code}: ${problem.message}\n`);
    }
    process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'} ${result.problems.length} problems\n`);
  }
  return result.ok ? 0 : 1;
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
