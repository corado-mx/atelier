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
 * Splits a command into words as a shell does for plain quoting: quotes group and are removed.
 * @param {string} command The command text.
 * @returns {string[]} The words.
 */
export function shellWords(command) {
  /** @type {string[]} */
  const words = [];
  let word = '';
  /** @type {string | null} */
  let quote = null;
  let started = false;
  for (const ch of command) {
    if (quote !== null) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) words.push(word);
      word = '';
      started = false;
    } else {
      word += ch;
      started = true;
    }
  }
  if (started) words.push(word);
  return words;
}

/**
 * @typedef {object} FlagSpec
 * @property {Set<string>} shortValue Short flags that take a value.
 * @property {Set<string>} longBool Long flags that take no value; every other long flag takes one.
 * @property {Record<string, string>} shortName Long name for each short flag.
 * @property {boolean} firstOnly True when parsing stops at the first plain word (run, exec).
 */

/**
 * Parses options the way podman's flag library does: bundled short flags (`-dv x`), a value glued
 * to a short flag (`-p5432:5432`), `--name=value` and `--name value`, and `--` to end options.
 * @param {string[]} words Words after the podman subcommand.
 * @param {FlagSpec} spec What the subcommand's flags look like.
 * @returns {{ options: Array<[string, string]>, args: string[] }} Options in order, and plain words.
 */
export function parseFlags(words, spec) {
  /** @type {Array<[string, string]>} */
  const options = [];
  /** @type {string[]} */
  const args = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === '--') {
      args.push(...words.slice(i + 1));
      break;
    }
    if (word.startsWith('--')) {
      const eq = word.indexOf('=');
      const name = word.slice(2, eq === -1 ? undefined : eq);
      if (eq !== -1) options.push([name, word.slice(eq + 1)]);
      else if (spec.longBool.has(name)) options.push([name, 'true']);
      else {
        options.push([name, words[i + 1] ?? '']);
        i += 1;
      }
      continue;
    }
    if (word.startsWith('-') && word.length > 1) {
      for (let j = 1; j < word.length; j += 1) {
        const ch = word[j];
        const name = spec.shortName[ch] ?? ch;
        if (spec.shortValue.has(ch)) {
          const glued = word.slice(j + 1).replace(/^=/, '');
          if (glued !== '') options.push([name, glued]);
          else {
            options.push([name, words[i + 1] ?? '']);
            i += 1;
          }
          break;
        }
        options.push([name, 'true']);
      }
      continue;
    }
    args.push(word);
    if (spec.firstOnly) {
      args.push(...words.slice(i + 1));
      break;
    }
  }
  return { options, args };
}

/** Flags of `podman run`. */
const RUN_FLAGS = {
  shortValue: new Set(['a', 'c', 'e', 'h', 'l', 'm', 'p', 'u', 'v', 'w']),
  longBool: new Set([
    'rm',
    'detach',
    'interactive',
    'tty',
    'privileged',
    'read-only',
    'read-only-tmpfs',
    'init',
    'replace',
    'publish-all',
    'quiet',
    'no-healthcheck',
    'no-hosts',
    'rmi',
    'sig-proxy',
    'env-host',
    'http-proxy',
    'oom-kill-disable',
    'tls-verify',
    'help',
  ]),
  shortName: {
    d: 'detach',
    i: 'interactive',
    t: 'tty',
    P: 'publish-all',
    p: 'publish',
    v: 'volume',
    e: 'env',
    q: 'quiet',
  },
  firstOnly: true,
};

/** Flags of `podman exec`. */
const EXEC_FLAGS = {
  shortValue: new Set(['e', 'u', 'w']),
  longBool: new Set(['detach', 'interactive', 'tty', 'privileged', 'latest', 'help']),
  shortName: {
    d: 'detach',
    i: 'interactive',
    t: 'tty',
    l: 'latest',
    e: 'env',
    u: 'user',
    w: 'workdir',
  },
  firstOnly: true,
};

/** Flags of `podman stop`, `kill`, `rm` and `restart`. */
const STOP_FLAGS = {
  shortValue: new Set(['t', 's']),
  longBool: new Set(['all', 'force', 'ignore', 'latest', 'volumes', 'depend', 'running', 'help']),
  shortName: {
    a: 'all',
    f: 'force',
    i: 'ignore',
    l: 'latest',
    v: 'volumes',
    t: 'time',
    s: 'signal',
  },
  firstOnly: false,
};

/** Options that pick containers without naming them, so the drill cannot prove they are its own. */
const PICK_BY_RULE = new Set(['all', 'latest', 'filter', 'cidfile']);

/**
 * Returns the last value given for any of the names, as podman keeps the last repeated flag.
 * @param {Array<[string, string]>} options Parsed options.
 * @param {string[]} names Option names.
 * @returns {string | undefined} The last value, or undefined.
 */
function last(options, names) {
  return options.filter(([n]) => names.includes(n)).at(-1)?.[1];
}

/**
 * Replaces a leading `$VAR` or `${VAR}` with each value assigned to it in the record.
 * @param {string} path A path as written, quotes removed or not.
 * @param {Map<string, string[]>} vars Every value assigned to each name.
 * @returns {string[]} One path per value; an unknown variable gives one empty-prefixed path.
 */
function resolveAll(path, vars) {
  const ref = /^["']?\$\{?(\w+)\}?(.*?)["']?$/.exec(path);
  if (ref === null) return [path.replace(/["']/g, '')];
  return (vars.get(ref[1]) ?? ['']).map((value) => `${value}${ref[2]}`);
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
  /** @type {Map<string, string[]>} */
  const vars = new Map();
  for (const line of lines) {
    for (const m of line.matchAll(/(?:^|[\s;])(\w+)=["']?([^\s"';]+)/g)) {
      vars.set(m[1], [...(vars.get(m[1]) ?? []), m[2]]);
    }
  }
  for (const line of lines) {
    if (!/\brestic\b[^\n]*\srestore\s/.test(line)) continue;
    const t = /--target[ =]+(\S+)/.exec(line);
    if (t === null) {
      add('restore-no-target', `restore without --target: ${line.trim()}`);
      continue;
    }
    if (!resolveAll(t[1], vars).every(isScratch))
      add('restore-target-unsafe', `restore target ${t[1]} is not under /var/tmp or /tmp`);
    if (!/--verify\b/.test(line))
      add('restore-not-verified', `restore without --verify: ${line.trim()}`);
  }
  const targetPath = target.split(/\s/)[0].replace(/["'`]/g, '');
  /**
   * Tells whether a mount source is a folder inside Target.
   * @param {string} resolved The source with its variable replaced.
   * @returns {boolean} True when inside Target, or Target is not stated.
   */
  const underTarget = (resolved) => {
    const base = resolved.split('$')[0];
    return (
      isScratch(resolved) &&
      (targetPath === '' ||
        resolved === targetPath ||
        resolved.startsWith(`${targetPath}/`) ||
        (resolved.includes('$') && targetPath.startsWith(base)))
    );
  };
  /** @type {Set<string>} */
  const drillContainers = new Set();
  for (const line of lines) {
    for (const run of commandsAfter(line, /\bpodman\s+run\b/)) {
      const { options } = parseFlags(shellWords(run).slice(2), RUN_FLAGS);
      const name = last(options, ['name']);
      if (name === undefined || name === '')
        add('scratch-db-unnamed', 'give the scratch database a --name to clean up by');
      else drillContainers.add(name);
      if (last(options, ['network', 'net']) !== 'none') {
        add(
          'scratch-db-networked',
          'the scratch database needs --network none, and nothing after it',
        );
      }
      const publishAll = last(options, ['publish-all']);
      if (
        options.some(([n]) => n === 'publish') ||
        (publishAll !== undefined && publishAll !== 'false')
      )
        add('scratch-db-published', 'the scratch database publishes a port');
      if (options.some(([n]) => n === 'volumes-from'))
        add('scratch-db-shares-volumes', "--volumes-from reaches another container's data");
      const sources = options.flatMap(([n, value]) => {
        if (n === 'volume') return [value.split(':')[0]];
        if (n !== 'mount') return [];
        if (/\btype=volume\b/.test(value)) return ['named-volume'];
        return [/(?:^|,)(?:src|source)=([^,]+)/.exec(value)?.[1] ?? ''];
      });
      for (const source of sources) {
        if (/^[A-Za-z][\w.-]*$/.test(source)) {
          add(
            'named-volume-mounted',
            'the scratch database mounts a named volume; mount the restored folder read-only',
          );
          continue;
        }
        if (!resolveAll(source, vars).every(underTarget)) {
          add('mount-outside-target', `the scratch database mounts ${source}, outside Target`);
        }
      }
    }
  }
  for (const line of lines) {
    for (const cmd of commandsAfter(line, /\bpodman\s+(?:exec|stop|kill|rm|restart)\b/)) {
      const words = shellWords(cmd);
      const exec = words[1] === 'exec';
      const { options, args } = parseFlags(words.slice(2), exec ? EXEC_FLAGS : STOP_FLAGS);
      const byRule = options.find(([n, v]) => PICK_BY_RULE.has(n) && v !== 'false');
      if (byRule !== undefined) {
        add(
          'container-outside-drill',
          `podman ${words[1]} --${byRule[0]} can reach containers this drill did not start`,
        );
        continue;
      }
      const targets = exec ? args.slice(0, 1) : args;
      for (const target of targets.filter((t) => !drillContainers.has(t))) {
        add(
          'container-outside-drill',
          `podman ${words[1]} targets ${target}, not a container this drill started`,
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
