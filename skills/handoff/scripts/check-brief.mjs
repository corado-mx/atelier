#!/usr/bin/env node
// Checks a handoff brief: required sections present and filled, a dated Written line, no secrets.
// Usage: node check-brief.mjs <brief.md> [--json]
// Exit codes: 0 pass, 1 the brief fails a check, 2 usage error or unreadable file.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Sections every brief must have, in order. */
export const REQUIRED_SECTIONS = [
  'Goal',
  'State',
  'Read first',
  'Ruled out',
  'Limits',
  'Done when',
  'Next step',
  'Suggested skills',
];

/** Patterns that look like credentials. Each has a stable name for the report. */
export const SECRET_PATTERNS = [
  { name: 'anthropic-or-openai-key', pattern: /\bsk-(?:ant-|live-|proj-)?[A-Za-z0-9_-]{16,}/ },
  { name: 'github-token', pattern: /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/ },
  { name: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'slack-token', pattern: /\bxox[abpors]-[A-Za-z0-9-]{10,}/ },
  { name: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: 'assigned-secret',
    pattern: /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[^\s'"]{8,}/i,
  },
];

/**
 * @typedef {object} Failure
 * @property {string} code Stable code: section-missing, section-empty, written-missing, secret.
 * @property {string} message One line for people.
 */

/**
 * Checks the text of a brief.
 * @param {string} text The brief's Markdown.
 * @returns {Failure[]} Failures; empty when the brief passes.
 */
export function checkBrief(text) {
  /** @type {Failure[]} */
  const failures = [];
  const visible = text.replace(/<!--[\s\S]*?-->/g, '');
  const lines = visible.split(/\r?\n/);

  const written = lines.find((line) => /^\s*Written:/i.test(line));
  if (written === undefined || !/\d{4}-\d{2}-\d{2}/.test(written)) {
    failures.push({
      code: 'written-missing',
      message: 'Add a "Written:" line with the date (YYYY-MM-DD) and time.',
    });
  }

  for (const section of REQUIRED_SECTIONS) {
    const start = lines.findIndex(
      (line) => line.trim().toLowerCase() === `## ${section.toLowerCase()}`,
    );
    if (start === -1) {
      failures.push({ code: 'section-missing', message: `Missing section "## ${section}".` });
      continue;
    }
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => /^#{1,2}\s/.test(line));
    const body = (end === -1 ? rest : rest.slice(0, end)).filter((line) => line.trim() !== '');
    if (body.length === 0) {
      failures.push({
        code: 'section-empty',
        message: `Section "## ${section}" is empty; write "none" if nothing applies.`,
      });
    }
  }

  for (const { name, pattern } of SECRET_PATTERNS) {
    if (pattern.test(text)) {
      failures.push({ code: 'secret', message: `Looks like a credential (${name}); remove it.` });
    }
  }
  return failures;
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
    process.stderr.write('usage: check-brief.mjs <brief.md> [--json]\n');
    return 2;
  }
  const [file] = files;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    process.stderr.write(
      `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  const failures = checkBrief(text);
  const ok = failures.length === 0;
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok, file, failures })}\n`);
  } else if (ok) {
    process.stdout.write(`PASS ${file}\n`);
  } else {
    for (const failure of failures)
      process.stdout.write(`FAIL ${failure.code}: ${failure.message}\n`);
  }
  return ok ? 0 : 1;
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
