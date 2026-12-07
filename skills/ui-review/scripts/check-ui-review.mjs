#!/usr/bin/env node
// Checks a printed UI review against the files it cites: a verdict that matches the severities,
// and findings rows that each have an id, a severity, a `path:line` that exists, a quote found on
// that line (one line of slack), a rule and a fix. With --diff, each cited line must be one the
// change added. It checks the evidence, not whether a finding is right.
// Usage: node check-ui-review.mjs <review.md> [--root <folder>] [--diff <change.patch>] [--json]
// Exit codes: 0 the review passes, 1 problems found, 2 usage error or unreadable input.

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Problem codes and the rule each one enforces. */
export const RULES = {
  'verdict-missing': 'The review has a "Verdict:" line naming approve, request-changes or comment',
  'verdict-mismatch':
    'request-changes has a blocker; a blocker means request-changes; approve has no finding above nit',
  'row-incomplete':
    'Each finding row has an id, a severity, a `path:line`, a quote, a rule and a fix',
  'bad-severity': 'Severity is blocker, should or nit',
  'file-missing': 'The cited file exists under the root',
  'line-missing': 'The cited line exists in the file',
  'quote-short': 'The quote has at least 8 characters',
  'quote-not-on-line': 'The quote is on the cited line, or one line either side',
  'line-not-added': 'With --diff, the cited line is one the change added',
  'duplicate-id': 'Finding ids are unique',
};

/** Finding severities. */
export const SEVERITIES = ['blocker', 'should', 'nit'];
/** Shortest quote, in characters after collapsing whitespace. */
const MIN_QUOTE = 8;
/** How many lines either side a quote may sit. */
const SLACK = 1;

/**
 * @typedef {object} Problem
 * @property {string} id Finding id, or "review".
 * @property {string} code Problem code from RULES.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Finding
 * @property {string} id Finding id.
 * @property {string} severity Severity as written.
 * @property {string} path Cited path.
 * @property {number} line Cited line.
 * @property {string} quote Quote, without its backticks.
 * @property {string} rule Rule cell.
 * @property {string} fix Fix cell.
 */

/**
 * Splits a Markdown table row into cells, keeping pipes inside backticks.
 * @param {string} row One table line.
 * @returns {string[]} Trimmed cells.
 */
export function cells(row) {
  const out = [];
  let cell = '';
  let code = false;
  const text = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\' && text[i + 1] === '|') {
      cell += '|';
      i += 1;
    } else if (c === '`') {
      code = !code;
      cell += c;
    } else if (c === '|' && !code) {
      out.push(cell.trim());
      cell = '';
    } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

/**
 * Removes one pair of surrounding backticks.
 * @param {string} cell A table cell.
 * @returns {string} The text inside.
 */
const unquote = (cell) => cell.replace(/^`+|`+$/g, '');

/**
 * Collapses runs of whitespace.
 * @param {string} text Any text.
 * @returns {string} Text with single spaces, trimmed.
 */
const squash = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * Reads the verdict and the finding rows of a review.
 * @param {string} text The review.
 * @returns {{ verdict: string | null, findings: Finding[], problems: Problem[] }} What it found.
 */
export function readReview(text) {
  /** @type {Problem[]} */
  const problems = [];
  const verdict = /^\W*Verdict\W*\s*(approve|request-changes|comment)\b/im.exec(text)?.[1] ?? null;
  /** @type {Finding[]} */
  const findings = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*\|\s*`?F\d+/.test(line)) continue;
    const row = cells(line);
    const id = unquote(row[0] ?? '');
    const where = /^`?([^`\s:]+):(\d+)(?:[-–]\d+)?`?$/.exec(row[2] ?? '');
    const quote = unquote(row[3] ?? '');
    if (row.length < 6 || where === null || quote === '' || !row[4] || !row[5]) {
      problems.push({
        id,
        code: 'row-incomplete',
        message: `${id}: needs | id | severity | \`path:line\` | \`quote\` | rule | fix |`,
      });
      continue;
    }
    findings.push({
      id,
      severity: (row[1] ?? '').toLowerCase(),
      path: where[1] ?? '',
      line: Number(where[2]),
      quote,
      rule: row[4] ?? '',
      fix: row[5] ?? '',
    });
  }
  return { verdict, findings, problems };
}

/**
 * Reads the lines each file's change added, from a unified diff.
 * @param {string} patch Diff text.
 * @returns {Map<string, Set<number>>} Added line numbers per new path.
 */
export function addedLines(patch) {
  /** @type {Map<string, Set<number>>} */
  const out = new Map();
  /** @type {Set<number> | undefined} */
  let current;
  let line = 0;
  for (const text of patch.split(/\r?\n/)) {
    const file = /^\+\+\+ (?:b\/)?(.+)$/.exec(text);
    if (file !== null) {
      current = new Set();
      out.set((file[1] ?? '').trim(), current);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk !== null) {
      line = Number(hunk[1]);
      continue;
    }
    if (current === undefined || text.startsWith('---')) continue;
    if (text.startsWith('+')) {
      current.add(line);
      line += 1;
    } else if (text.startsWith(' ')) line += 1;
  }
  return out;
}

/**
 * Checks a review against the files under a root.
 * @param {string} text The review.
 * @param {string} root Folder the cited paths are relative to.
 * @param {string | null} patch Diff text, or null.
 * @returns {{ verdict: string | null, findings: Finding[], problems: Problem[] }} The result.
 */
export function checkReview(text, root, patch) {
  const { verdict, findings, problems } = readReview(text);
  const added = patch === null ? null : addedLines(patch);
  const counts = { blocker: 0, should: 0, nit: 0 };
  const seen = new Set();
  for (const f of findings) {
    if (seen.has(f.id))
      problems.push({ id: f.id, code: 'duplicate-id', message: `${f.id} is used twice` });
    seen.add(f.id);
    if (f.severity === 'blocker' || f.severity === 'should' || f.severity === 'nit')
      counts[f.severity] += 1;
    else
      problems.push({
        id: f.id,
        code: 'bad-severity',
        message: `${f.id}: "${f.severity}" is not blocker, should or nit`,
      });
    const file = resolve(root, f.path);
    const inside = !isAbsolute(f.path) && !relative(resolve(root), file).startsWith('..');
    if (!inside || !existsSync(file) || !statSync(file).isFile()) {
      problems.push({
        id: f.id,
        code: 'file-missing',
        message: `${f.id}: ${f.path} is not a file under the root`,
      });
      continue;
    }
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    if (f.line < 1 || f.line > lines.length) {
      problems.push({
        id: f.id,
        code: 'line-missing',
        message: `${f.id}: ${f.path} has ${lines.length} lines, not ${f.line}`,
      });
      continue;
    }
    const quote = squash(f.quote);
    if (quote.length < MIN_QUOTE)
      problems.push({
        id: f.id,
        code: 'quote-short',
        message: `${f.id}: the quote "${quote}" is under ${MIN_QUOTE} characters`,
      });
    else {
      const near = lines.slice(Math.max(0, f.line - 1 - SLACK), f.line + SLACK).map(squash);
      if (!near.some((source) => source.includes(quote)))
        problems.push({
          id: f.id,
          code: 'quote-not-on-line',
          message: `${f.id}: "${quote}" is not on ${f.path}:${f.line}`,
        });
    }
    if (added !== null) {
      const set = [...added.entries()].find(
        ([path]) => path === f.path || path.endsWith(`/${f.path}`),
      )?.[1];
      if (set === undefined || !set.has(f.line))
        problems.push({
          id: f.id,
          code: 'line-not-added',
          message: `${f.id}: ${f.path}:${f.line} is not a line the change added`,
        });
    }
  }
  if (verdict === null)
    problems.push({
      id: 'review',
      code: 'verdict-missing',
      message: 'no "Verdict:" line with approve, request-changes or comment',
    });
  else if (
    (verdict === 'request-changes') !== counts.blocker > 0 ||
    (verdict === 'approve' && counts.should > 0)
  )
    problems.push({
      id: 'review',
      code: 'verdict-mismatch',
      message: `verdict ${verdict} with ${counts.blocker} blocker, ${counts.should} should, ${counts.nit} nit`,
    });
  return { verdict, findings, problems };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        root: { type: 'string', default: '.' },
        diff: { type: 'string' },
        json: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const reviewPath = positionals[0];
  const root = String(values.root);
  if (positionals.length !== 1 || reviewPath === undefined) {
    process.stderr.write(
      'usage: check-ui-review.mjs <review.md> [--root <folder>] [--diff <patch>] [--json]\n',
    );
    return 2;
  }
  /** @type {string} */
  let text;
  /** @type {string | null} */
  let patch = null;
  try {
    text = readFileSync(reviewPath, 'utf8');
    if (typeof values.diff === 'string') patch = readFileSync(values.diff, 'utf8');
    if (!statSync(root).isDirectory()) throw new Error(`${root} is not a folder`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const { verdict, findings, problems } = checkReview(text, root, patch);
  const ok = problems.length === 0;
  if (values.json === true) {
    process.stdout.write(
      `${JSON.stringify({ ok, verdict, findings: findings.length, problems }, null, 2)}\n`,
    );
  } else {
    for (const p of problems) process.stdout.write(`${p.code}: ${p.message}\n`);
    process.stdout.write(
      ok
        ? `ok: ${findings.length} findings, verdict ${verdict}\n`
        : `${problems.length} problems\n`,
    );
  }
  return ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also through a symlink.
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
