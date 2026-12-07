#!/usr/bin/env node
// Reads the PLAY RECAP of an ansible-playbook run and prints a verdict for every host.
// Usage: ansible-playbook ... | node recap-check.mjs [--changes-allowed] [--json]
//        node recap-check.mjs <output-file> [--changes-allowed] [--json]
// By default the run must be idempotent: every host reports changed=0. With --changes-allowed only
// failed, unreachable, ignored, missing or unreadable recaps fail (use it for the check run and the
// first real run). A host that only gathered facts gets a warning: its tasks probably never ran.
// Exit codes: 0 pass (warnings allowed), 1 a host failed the verdict or the recap could not be
// read, 2 usage error.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** One recap line: `host : ok=3 changed=1 unreachable=0 failed=0 skipped=0 rescued=0 ignored=0`. */
const RECAP_LINE = /^(\S+)\s+:\s+((?:[a-z]+=\d+\s*)+)$/;

/** Counters every real recap line prints; a line without all of them is not a recap line. */
export const REQUIRED_COUNTS = ['ok', 'changed', 'unreachable', 'failed'];

/**
 * @typedef {object} HostRecap
 * @property {string} host Inventory host name.
 * @property {Record<string, number>} counts Counter name to value, as printed.
 */

/**
 * @typedef {object} Recap
 * @property {boolean} found True when the output has a `PLAY RECAP` header.
 * @property {HostRecap[]} hosts One entry per host, in printed order.
 * @property {string[]} unparsed Lines in the block that are not complete recap lines.
 */

/**
 * @typedef {object} Failure
 * @property {string} code Stable code: no-recap, unparsed, changed, failed, unreachable, ignored.
 * @property {string} host Host name, or an empty string when no host applies.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Verdict
 * @property {Failure[]} failures Problems that fail the run.
 * @property {Failure[]} warnings Problems worth a look that do not fail it (code: facts-only).
 */

/**
 * Parses the recap block: the lines after the last `PLAY RECAP` header, up to the first blank line.
 * A line counts only when it prints `ok`, `changed`, `unreachable` and `failed`.
 * @param {string} text The playbook's output.
 * @returns {Recap} The hosts and any line that did not parse.
 */
export function parseRecap(text) {
  // Colour codes would hide the counters; strip them first.
  // eslint-disable-next-line no-control-regex -- ANSI colour codes start with the escape character
  const plain = text.replace(/\u001b\[[0-9;]*m/g, '');
  const lines = plain.split(/\r?\n/);
  const start = lines.findLastIndex((line) => /^PLAY RECAP\b/.test(line));
  if (start === -1) return { found: false, hosts: [], unparsed: [] };
  /** @type {HostRecap[]} */
  const hosts = [];
  /** @type {string[]} */
  const unparsed = [];
  // The recap block ends at the first blank line; anything after it is other output.
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') break;
    const match = RECAP_LINE.exec(line.trim());
    /** @type {Record<string, number>} */
    const counts = {};
    for (const pair of match === null ? [] : match[2].trim().split(/\s+/)) {
      const [name, value] = pair.split('=');
      counts[name] = Number(value);
    }
    if (match === null || !REQUIRED_COUNTS.every((name) => name in counts)) {
      unparsed.push(line.trim());
      continue;
    }
    hosts.push({ host: match[1], counts });
  }
  return { found: true, hosts, unparsed };
}

/**
 * Judges a recap. Every host must be reachable with no failed or ignored task, and every line after
 * the header must parse; unless changes are allowed, every host must also report no changes. One
 * unchanged host never hides a changed one.
 * @param {Recap} recap Parsed recap.
 * @param {boolean} changesAllowed Accept changed tasks (check run, first real run).
 * @returns {Verdict} Failures (empty when the run passes) and warnings.
 */
export function judge(recap, changesAllowed) {
  /** @type {Failure[]} */
  const failures = [];
  /** @type {Failure[]} */
  const warnings = [];
  if (!recap.found || recap.hosts.length === 0) {
    failures.push({
      code: 'no-recap',
      host: '',
      message: 'No PLAY RECAP with a host line found; the run did not finish.',
    });
  }
  for (const line of recap.unparsed) {
    failures.push({
      code: 'unparsed',
      host: '',
      message: `unreadable line in the PLAY RECAP block: ${line}`,
    });
  }
  for (const { host, counts } of recap.hosts) {
    for (const code of /** @type {const} */ (['failed', 'unreachable', 'ignored'])) {
      if ((counts[code] ?? 0) > 0) {
        failures.push({ code, host, message: `${host}: ${code}=${counts[code]}` });
      }
    }
    if (!changesAllowed && (counts.changed ?? 0) > 0) {
      failures.push({
        code: 'changed',
        host,
        message: `${host}: changed=${counts.changed}; a second run must change nothing`,
      });
    }
    // ok<=1 and nothing changed: at most fact gathering ran, whatever was skipped. A `--tags`
    // typo matches no task and skips none, so the skipped count cannot be required.
    if ((counts.ok ?? 0) <= 1 && (counts.changed ?? 0) === 0) {
      warnings.push({
        code: 'facts-only',
        host,
        message: `${host}: only fact gathering ran (ok=${counts.ok ?? 0}, skipped=${counts.skipped ?? 0}); check tags and conditions`,
      });
    }
  }
  return { failures, warnings };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @param {() => string} readStdin Reads all of standard input.
 * @returns {number} Exit code.
 */
export function main(argv, readStdin = () => readFileSync(0, 'utf8')) {
  const json = argv.includes('--json');
  const changesAllowed = argv.includes('--changes-allowed');
  const files = argv.filter((arg) => !arg.startsWith('--'));
  const unknown = argv.filter(
    (arg) => arg.startsWith('--') && arg !== '--json' && arg !== '--changes-allowed',
  );
  if (files.length > 1 || unknown.length > 0) {
    process.stderr.write('usage: recap-check.mjs [output-file] [--changes-allowed] [--json]\n');
    return 2;
  }
  /** @type {string} */
  let text;
  try {
    text = files.length === 1 ? readFileSync(files[0], 'utf8') : readStdin();
  } catch (error) {
    process.stderr.write(`cannot read input: ${String(error)}\n`);
    return 2;
  }
  const recap = parseRecap(text);
  const { failures, warnings } = judge(recap, changesAllowed);
  if (json) {
    const pass = failures.length === 0;
    process.stdout.write(`${JSON.stringify({ pass, hosts: recap.hosts, failures, warnings })}\n`);
  } else {
    for (const warning of warnings) process.stdout.write(`warn: ${warning.message}\n`);
    if (failures.length === 0) process.stdout.write(`pass: ${recap.hosts.length} host(s) clean\n`);
    for (const failure of failures) process.stdout.write(`fail: ${failure.message}\n`);
  }
  return failures.length === 0 ? 0 : 1;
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
