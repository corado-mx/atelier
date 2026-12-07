#!/usr/bin/env node
// Reads the PLAY RECAP of an ansible-playbook run and prints a verdict for every host.
// Usage: ansible-playbook ... | node recap-check.mjs [--changes-allowed] [--json]
//        node recap-check.mjs <output-file> [--changes-allowed] [--json]
// By default the run must be idempotent: every host reports changed=0. With --changes-allowed only
// failed, unreachable and missing recaps fail (use it for the check run and the first real run).
// Exit codes: 0 pass, 1 a host failed the verdict or no recap was found, 2 usage error.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** One recap line: `host : ok=3 changed=1 unreachable=0 failed=0 skipped=0 rescued=0 ignored=0`. */
const RECAP_LINE = /^(\S+)\s+:\s+((?:[a-z]+=\d+\s*)+)$/;

/**
 * @typedef {object} HostRecap
 * @property {string} host Inventory host name.
 * @property {Record<string, number>} counts Counter name to value, as printed.
 */

/**
 * @typedef {object} Failure
 * @property {string} code Stable code: no-recap, changed, failed, unreachable.
 * @property {string} host Host name, or an empty string for no-recap.
 * @property {string} message One line for people.
 */

/**
 * Parses every recap line after the last `PLAY RECAP` header.
 * @param {string} text The playbook's output.
 * @returns {HostRecap[]} One entry per host, in printed order.
 */
export function parseRecap(text) {
  // Colour codes would hide the counters; strip them first.
  const plain = text.replace(/\u001b\[[0-9;]*m/g, '');
  const lines = plain.split(/\r?\n/);
  const start = lines.findLastIndex((line) => /^PLAY RECAP\b/.test(line));
  if (start === -1) return [];
  /** @type {HostRecap[]} */
  const hosts = [];
  for (const line of lines.slice(start + 1)) {
    const match = RECAP_LINE.exec(line.trim());
    if (match === null) continue;
    /** @type {Record<string, number>} */
    const counts = {};
    for (const pair of match[2].trim().split(/\s+/)) {
      const [name, value] = pair.split('=');
      counts[name] = Number(value);
    }
    hosts.push({ host: match[1], counts });
  }
  return hosts;
}

/**
 * Judges a recap. Every host must have no failures and be reachable; unless changes are allowed,
 * every host must also report no changes. One unchanged host never hides a changed one.
 * @param {HostRecap[]} hosts Parsed recap.
 * @param {boolean} changesAllowed Accept changed tasks (check run, first real run).
 * @returns {Failure[]} Failures; empty when the run passes.
 */
export function judge(hosts, changesAllowed) {
  if (hosts.length === 0) {
    return [
      { code: 'no-recap', host: '', message: 'No PLAY RECAP found; the run did not finish.' },
    ];
  }
  /** @type {Failure[]} */
  const failures = [];
  for (const { host, counts } of hosts) {
    for (const code of /** @type {const} */ (['failed', 'unreachable'])) {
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
  }
  return failures;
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
  const hosts = parseRecap(text);
  const failures = judge(hosts, changesAllowed);
  if (json) {
    process.stdout.write(`${JSON.stringify({ pass: failures.length === 0, hosts, failures })}\n`);
  } else if (failures.length === 0) {
    process.stdout.write(`pass: ${hosts.length} host(s) clean\n`);
  } else {
    for (const failure of failures) process.stdout.write(`fail: ${failure.message}\n`);
  }
  return failures.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
