#!/usr/bin/env node
// Checks a restore drill record: every field present, a known result, PASSED only with a snapshot
// ID and timings, restores only into a scratch folder with --verify, and a scratch database that
// is named, has --network none, publishes nothing, mounts only folders under Target, and is the
// only container the drill execs into or stops. Also: a next drill after the drill date, and
// nothing like a secret.
// Usage: node check-drill.mjs <record.md> [--json]
// Exit codes: 0 pass, 1 the record fails a rule, 2 usage error or unreadable file.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Fields every record has, in the order the template lists them. */
export const FIELDS = ['Date', 'Snapshot', 'Target', 'Duration', 'Compare', 'Result', 'Next drill'];

/** Results a record may state. */
export const RESULTS = ['PASSED', 'FAILED', 'PARTIAL', 'NOT RUN'];

/**
 * Tells whether a path is a folder inside /var/tmp or /tmp. A `.` or `..` part, a relative path,
 * or the scratch root itself fails, so `/tmp/../var/lib/postgresql` cannot pass.
 * @param {string} path The path, with any quotes or backticks.
 * @returns {boolean} True for a scratch folder.
 */
export function isScratch(path) {
  const clean = path.replace(/["'`]/g, '').trim();
  if (!clean.startsWith('/')) return false;
  const parts = clean.split('/').filter((part) => part !== '');
  if (parts.some((part) => part === '.' || part === '..')) return false;
  if (parts[0] === 'tmp') return parts.length >= 2;
  return parts[0] === 'var' && parts[1] === 'tmp' && parts.length >= 3;
}

/** Patterns that look like credentials. */
const SECRET_PATTERNS = [
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bK00[0-9a-zA-Z]{20,}\b/,
  /\b0\.[0-9a-f]{20,}\.[0-9a-zA-Z]{20,}:/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:RESTIC_PASSWORD|AWS_SECRET_ACCESS_KEY|B2_ACCOUNT_KEY|BWS_ACCESS_TOKEN|POSTGRES_PASSWORD)=(?!\$|["']\$)["']?[^\s"'$]{6,}/,
];

/**
 * @typedef {object} Finding
 * @property {string} code Stable code for the rule.
 * @property {string} message One line for people.
 */

/**
 * Reads the `Field: value` lines of a record. List markers, bold and table pipes are ignored.
 * @param {string} text The record's Markdown.
 * @returns {Map<string, string>} The first value of each field, keyed by its name in FIELDS.
 */
export function readFields(text) {
  /** @type {Map<string, string>} */
  const fields = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^[\s>*_|-]*([A-Za-z ]+?)[\s*_|]*:[\s*_|]*(.*?)[\s*_|]*$/.exec(line);
    if (m === null) continue;
    const name = FIELDS.find((f) => f.toLowerCase() === m[1].trim().toLowerCase());
    if (name !== undefined && !fields.has(name)) fields.set(name, m[2].trim());
  }
  return fields;
}

/**
 * Returns each command on a line that starts where a pattern matches, up to the next `&&`, `||`,
 * `;` or `|`.
 * @param {string} line A logical line.
 * @param {RegExp} pattern Where a command starts; must not be global.
 * @returns {string[]} The commands.
 */
function commandsAfter(line, pattern) {
  const global = new RegExp(pattern.source, 'g');
  return [...line.matchAll(global)].map((m) => line.slice(m.index).split(/&&|\|\||;|\|/)[0]);
}

/**
 * Replaces a leading `$VAR` or `${VAR}` with the value assigned earlier in the record.
 * @param {string} path A path as written.
 * @param {Map<string, string>} vars Assignments found in the record.
 * @returns {string} The path with the variable replaced; an unknown variable becomes empty.
 */
function resolve(path, vars) {
  const ref = /^["']?\$\{?(\w+)\}?(.*?)["']?$/.exec(path);
  return ref === null ? path.replace(/["']/g, '') : `${vars.get(ref[1]) ?? ''}${ref[2]}`;
}

/** podman exec, stop, kill, rm and restart options that take a value. */
const VALUE_OPTIONS = new Set([
  '-e',
  '--env',
  '-u',
  '--user',
  '-w',
  '--workdir',
  '--env-file',
  '--detach-keys',
  '-t',
  '--time',
  '--preserve-fds',
]);

/**
 * Finds the container a podman exec, stop, kill, rm or restart command names.
 * @param {string} cmd The command, starting at `podman`.
 * @returns {string | undefined} The first container name, or undefined when none is given.
 */
function containerArgument(cmd) {
  const words = cmd.trim().split(/\s+/).slice(2);
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word.startsWith('-')) {
      if (VALUE_OPTIONS.has(word)) i += 1;
      continue;
    }
    return word.replace(/["']/g, '');
  }
  return undefined;
}

/**
 * Checks a drill record.
 * @param {string} text The record's Markdown.
 * @returns {Finding[]} Findings; empty when the record passes.
 */
export function checkDrill(text) {
  /** @type {Finding[]} */
  const findings = [];
  /**
   * Adds a finding.
   * @param {string} code Stable code.
   * @param {string} message One line for people.
   */
  const add = (code, message) => findings.push({ code, message });
  const fields = readFields(text);
  for (const field of FIELDS) {
    if ((fields.get(field) ?? '') === '') add('field-missing', `no "${field}:" line with a value`);
  }

  const result = (fields.get('Result') ?? '').toUpperCase();
  const stated = RESULTS.find((r) => result.startsWith(r));
  if (fields.has('Result') && stated === undefined) {
    add('result-unknown', `Result must start with one of ${RESULTS.join(', ')}`);
  }
  if (stated === 'PASSED') {
    if (!/\b[0-9a-f]{8,64}\b/.test(fields.get('Snapshot') ?? '')) {
      add('passed-without-snapshot', 'PASSED needs the snapshot ID that was restored');
    }
    if (
      !/\d+\s*(?:h(?:ours?)?|m(?:in(?:utes?)?)?|s(?:ec(?:onds?)?)?)(?![a-z])/i.test(
        fields.get('Duration') ?? '',
      )
    ) {
      add('passed-without-timing', 'PASSED needs measured times in Duration');
    }
    if (/\(filled on the run\)/i.test(text))
      add('passed-with-blanks', 'PASSED, but fields are still blank');
  }

  const target = fields.get('Target') ?? '';
  if (target !== '' && !isScratch(target.split(/\s/)[0])) {
    add('target-unsafe', `Target ${target} is not a folder under /var/tmp or /tmp`);
  }

  const lines = text.replace(/\\\r?\n\s*/g, ' ').split(/\r?\n/);
  const vars = new Map(
    lines.flatMap((l) =>
      [...l.matchAll(/(?:^|[\s;])(\w+)=["']?([^\s"';]+)/g)].map((m) => [m[1], m[2]]),
    ),
  );
  for (const line of lines) {
    if (!/\brestic\b[^\n]*\srestore\s/.test(line)) continue;
    const t = /--target[ =]+(\S+)/.exec(line);
    if (t === null) {
      add('restore-no-target', `restore without --target: ${line.trim()}`);
      continue;
    }
    if (!isScratch(resolve(t[1], vars)))
      add('restore-target-unsafe', `restore target ${t[1]} is not under /var/tmp or /tmp`);
    if (!/--verify\b/.test(line))
      add('restore-not-verified', `restore without --verify: ${line.trim()}`);
  }
  const targetPath = target.split(/\s/)[0].replace(/["'`]/g, '');
  /** @type {Set<string>} */
  const drillContainers = new Set();
  for (const line of lines) {
    for (const run of commandsAfter(line, /\bpodman\s+run\b/)) {
      const name = /\s--name[ =]+["']?([\w.-]+)/.exec(run)?.[1];
      if (name === undefined)
        add('scratch-db-unnamed', 'give the scratch database a --name to clean up by');
      else drillContainers.add(name);
      if (!/\s--(?:network|net)[ =]+["']?none\b/.test(run)) {
        add('scratch-db-networked', 'the scratch database needs --network none');
      }
      if (/\s(?:-[a-zA-Z]*[pP](?=[\s=\d["'$[]|$)|--publish(?:-all)?\b)/.test(run))
        add('scratch-db-published', 'the scratch database publishes a port');
      if (/\s--volumes-from\b/.test(run))
        add('scratch-db-shares-volumes', "--volumes-from reaches another container's data");
      const sources = [
        ...[...run.matchAll(/\s(?:-v|--volume)[ =]+(\S+)/g)].map((m) => m[1].split(':')[0]),
        ...[...run.matchAll(/\s--mount[ =]+(\S+)/g)].map((m) =>
          /\btype=volume\b/.test(m[1])
            ? 'named-volume'
            : (/(?:^|,)["']?(?:src|source)=([^,]+)/.exec(m[1])?.[1] ?? ''),
        ),
      ];
      for (const source of sources) {
        const clean = source.replace(/["']/g, '');
        if (/^[A-Za-z][\w.-]*$/.test(clean)) {
          add(
            'named-volume-mounted',
            'the scratch database mounts a named volume; mount the restored folder read-only',
          );
          continue;
        }
        const resolved = resolve(clean, vars);
        const base = resolved.split('$')[0];
        const underTarget =
          targetPath === '' ||
          resolved === targetPath ||
          resolved.startsWith(`${targetPath}/`) ||
          (resolved.includes('$') && targetPath.startsWith(base));
        if (!isScratch(resolved) || !underTarget) {
          add('mount-outside-target', `the scratch database mounts ${source}, outside Target`);
        }
      }
    }
  }
  for (const line of lines) {
    for (const cmd of commandsAfter(line, /\bpodman\s+(?:exec|stop|kill|rm|restart)\b/)) {
      const name = containerArgument(cmd);
      if (name !== undefined && !drillContainers.has(name)) {
        add(
          'container-outside-drill',
          `${cmd.trim().split(/\s+/).slice(0, 2).join(' ')} targets ${name}, not a container this drill started`,
        );
      }
    }
  }

  const date = /\d{4}-\d{2}-\d{2}/.exec(fields.get('Date') ?? '')?.[0];
  const next = /\d{4}-\d{2}-\d{2}/.exec(fields.get('Next drill') ?? '')?.[0];
  if (fields.has('Next drill') && next === undefined)
    add('next-drill-undated', 'Next drill needs a YYYY-MM-DD date');
  if (date !== undefined && next !== undefined && next <= date) {
    add('next-drill-not-later', 'Next drill must be after Date');
  }
  if (SECRET_PATTERNS.some((p) => p.test(text)))
    add('secret', 'the record holds something that looks like a secret');
  return findings;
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
    process.stderr.write('usage: check-drill.mjs <record.md> [--json]\n');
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
  const findings = checkDrill(text);
  const ok = findings.length === 0;
  if (json) process.stdout.write(`${JSON.stringify({ ok, file, findings })}\n`);
  else if (ok) process.stdout.write(`PASS ${file}\n`);
  else for (const f of findings) process.stdout.write(`FAIL ${f.code}: ${f.message}\n`);
  return ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
