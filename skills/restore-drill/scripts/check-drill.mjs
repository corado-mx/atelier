#!/usr/bin/env node
// Checks a restore drill record: every field present, a known result, PASSED only with a snapshot
// ID and timings, a next drill after the drill date, and nothing like a secret. Every command in
// the record's shell code must match one of a few known-safe shapes (an allowlist); anything else
// fails as unknown-command. A pass means the commands look like the skill's; it is not a security
// proof.
// Usage: node check-drill.mjs <record.md> [--json]
// Exit codes: 0 pass, 1 the record fails a rule, 2 usage error or unreadable file.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { codeBlocks } from './fences.mjs';

/** Fields every record has, in the order the template lists them. */
export const FIELDS = ['Date', 'Snapshot', 'Target', 'Duration', 'Compare', 'Result', 'Next drill'];

/** Results a record may state. */
export const RESULTS = ['PASSED', 'FAILED', 'PARTIAL', 'NOT RUN'];

/**
 * Tells whether a path is a folder inside /var/tmp. A `.` or `..` part, a relative path, or
 * /var/tmp itself fails, so `/var/tmp/../lib/postgresql` cannot pass.
 * @param {string} path The path, with any quotes or backticks.
 * @returns {boolean} True for a scratch folder.
 */
export function isScratch(path) {
  const clean = path.replace(/["'`]/g, '').trim();
  if (!clean.startsWith('/')) return false;
  const parts = clean.split('/').filter((part) => part !== '');
  if (parts.some((part) => part === '.' || part === '..')) return false;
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

/** The only container names a drill may start, exec into, stop or remove. */
const DRILL_NAME = /^restore-drill-[A-Za-z0-9._-]+$/;

/** Fence info strings that hold data, not commands. */
const DATA_LANGUAGES = new Set([
  'text',
  'txt',
  'ini',
  'json',
  'yaml',
  'yml',
  'markdown',
  'md',
  'sql',
  'csv',
]);

/**
 * @typedef {object} Word
 * @property {string} text The word with quotes removed.
 * @property {boolean} expands True when a `$` appears outside single quotes.
 * @property {string} raw The word as written, quotes included.
 */

/**
 * @typedef {object} ParsedShell
 * @property {Word[][][]} pipelines Each pipeline is a list of simple commands, each a list of words.
 * @property {string[]} problems Syntax the checker refuses: substitutions, redirections, subshells.
 */

/**
 * Parses shell code into pipelines of words, as bash would split them: quotes group words, `;`,
 * `&&`, `||` and new lines end a pipeline, `|` joins commands, and backslash-newline joins lines.
 * Separators inside quotes stay in the word.
 * @param {string} source Shell code.
 * @returns {ParsedShell} The pipelines and any refused syntax.
 */
export function parseShell(source) {
  const text = source;
  /** @type {Word[][][]} */
  const pipelines = [];
  /** @type {string[]} */
  const problems = [];
  /** @type {Word[][]} */
  let pipeline = [];
  /** @type {Word[]} */
  let command = [];
  /** @type {Word | null} */
  let word = null;
  /** @type {string | null} */
  let quote = null;
  let i = 0;
  let start = 0;
  const ensure = () => {
    if (word === null) {
      word = { text: '', expands: false, raw: '' };
      start = i;
    }
    return word;
  };
  const endWord = () => {
    if (word !== null) {
      word.raw = text.slice(start, i).replace(/\\\r?\n/g, '');
      command.push(word);
    }
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (command.length > 0) pipeline.push(command);
    command = [];
  };
  const endPipeline = () => {
    endCommand();
    if (pipeline.length > 0) pipelines.push(pipeline);
    pipeline = [];
  };
  for (; i < text.length; i += 1) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (quote === "'") {
      if (c === "'") quote = null;
      else ensure().text += c;
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && next === '\n') i += 1;
      else if (c === '\\' && '$`"\\'.includes(next)) {
        ensure().text += next;
        i += 1;
      } else if (c === '`' || (c === '$' && next === '(')) {
        problems.push('command substitution');
        ensure().text += c;
      } else {
        if (c === '$') ensure().expands = true;
        ensure().text += c;
      }
      continue;
    }
    if (c === '\\' && (next === '\n' || (next === '\r' && text[i + 2] === '\n'))) {
      // A continuation outside a comment joins the next line, as bash does.
      i += next === '\r' ? 2 : 1;
    } else if (c === '\\') {
      ensure().text += next;
      i += 1;
    } else if (c === "'" || c === '"') {
      ensure();
      quote = c;
    } else if (c === '#' && word === null) {
      // A comment runs to the end of the line; a backslash inside it continues nothing.
      while (i + 1 < text.length && text[i + 1] !== '\n') i += 1;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
    } else if (c === '\n' || c === ';') {
      endPipeline();
    } else if (c === '&') {
      if (next === '&') i += 1;
      else problems.push('background job (&)');
      endPipeline();
    } else if (c === '|') {
      if (next === '|') {
        i += 1;
        endPipeline();
      } else endCommand();
    } else if (c === '`' || (c === '$' && next === '(')) {
      problems.push('command substitution');
      ensure().text += c;
    } else if ('<>(){}'.includes(c)) {
      problems.push(`unquoted ${c}`);
      endWord();
    } else if (c === '$' && next === '{') {
      const close = text.indexOf('}', i);
      const w = ensure();
      w.expands = true;
      w.text += close === -1 ? text.slice(i) : text.slice(i, close + 1);
      i = close === -1 ? text.length - 1 : close;
    } else {
      if (c === '$') ensure().expands = true;
      ensure().text += c;
    }
  }
  if (quote !== null) problems.push('unclosed quote');
  endPipeline();
  return { pipelines, problems: [...new Set(problems)] };
}

/**
 * Tells whether a word is `$T`, `${T}` or one of them followed by `/<path>`, and nothing else
 * expands in it.
 * @param {Word} word A word.
 * @param {boolean} [subpath] True to allow `/<path>` after the variable.
 * @returns {boolean} True for the scratch folder or a path inside it.
 */
function isT(word, subpath = true) {
  const m = /^\$(?:T|\{T\})(\/[^$]*)?$/.exec(word.text);
  if (m === null || !word.expands) return false;
  if (m[1] === undefined) return true;
  return subpath && !m[1].split('/').some((part) => part === '..' || part === '.');
}

/**
 * @typedef {object} DrillState
 * @property {string[]} assignments Values given to `T`.
 * @property {Set<string>} containers Names of the scratch containers started so far.
 */

/** restic subcommands a drill may run, all read-only apart from restore into `$T`. */
const RESTIC_SUBCOMMANDS = new Set(['snapshots', 'stats', 'ls', 'dump', 'find', 'restore']);

/** restic options a drill may use that take a value. */
const RESTIC_VALUE = new Set([
  '--host',
  '-H',
  '--tag',
  '--path',
  '--latest',
  '--mode',
  '--target',
  '--include',
  '--exclude',
]);

/** restic options a drill may use that take no value. */
const RESTIC_FLAGS = new Set(['--json', '--verify', '--long', '-q', '--quiet', '--no-lock']);

/**
 * Tells whether a literal path is the scratch folder T was set to, or a folder inside it.
 * @param {string} path A literal path.
 * @param {DrillState} state What the record has set up so far.
 * @returns {boolean} True when inside T's folder.
 */
function underT(path, state) {
  const [t] = state.assignments;
  if (t === undefined) return false;
  if (path.split('/').some((part) => part === '..' || part === '.')) return false;
  return path === t || path.startsWith(`${t}/`);
}

/**
 * Checks a restic command.
 * @param {Word[]} words Words after `restic`.
 * @param {DrillState} state What the record has set up so far.
 * @returns {{ code: string, reason: string } | null} Why it fails, or null.
 */
function checkRestic(words, state) {
  let sub = '';
  let targets = 0;
  let verify = false;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const [flag, glued] =
      w.text.startsWith('--') && w.text.includes('=')
        ? [w.text.slice(0, w.text.indexOf('=')), w.text.slice(w.text.indexOf('=') + 1)]
        : [w.text, null];
    if (RESTIC_VALUE.has(flag)) {
      const value = glued === null ? words[i + 1] : { text: glued, expands: w.expands, raw: glued };
      if (glued === null) i += 1;
      if (value === undefined) return { code: 'unknown-command', reason: `${flag} needs a value` };
      if (flag === '--target') {
        targets += 1;
        if (!isT(value) && !(!value.expands && underT(value.text, state)))
          return {
            code: 'restore-target-unsafe',
            reason: `--target must be T's folder or a folder inside it, not ${value.text}`,
          };
      } else if (value.expands)
        return { code: 'unknown-command', reason: `${flag} takes a literal value` };
      continue;
    }
    if (RESTIC_FLAGS.has(w.text)) {
      if (w.text === '--verify') verify = true;
      continue;
    }
    if (w.text.startsWith('-'))
      return {
        code: 'unknown-command',
        reason: `restic option ${w.text} is not in the drill's list`,
      };
    if (w.expands)
      return { code: 'unknown-command', reason: `only $T may be expanded, not ${w.text}` };
    if (sub === '') {
      if (!RESTIC_SUBCOMMANDS.has(w.text))
        return { code: 'unknown-command', reason: `restic ${w.text} is not a drill command` };
      sub = w.text;
    }
  }
  if (sub === '') return { code: 'unknown-command', reason: 'restic without a subcommand' };
  if (sub !== 'restore' && targets > 0)
    return { code: 'unknown-command', reason: `--target is only for restore` };
  if (sub === 'restore' && targets !== 1)
    return { code: 'restore-no-target', reason: 'restore needs exactly one --target "$T"' };
  if (sub === 'restore' && !verify)
    return { code: 'restore-not-verified', reason: 'restore needs --verify' };
  return null;
}

/** Environment names a scratch database may not be given in `-e`. */
const SECRET_NAME = /PASSW(?:OR)?D|SECRET|TOKEN|KEY/i;

/**
 * Checks `podman run`: only --rm, -d, one --name, --network none, -e without secrets, -v of
 * `$T` with `:Z`, and an image pinned by digest, with nothing after it.
 * @param {Word[]} words Words after `podman run`.
 * @param {DrillState} state What the record has set up so far.
 * @returns {string | null} Why it fails, or null.
 */
function checkRun(words, state) {
  /** @type {string[]} */
  const names = [];
  let network = 0;
  let image = null;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (image !== null) return `nothing may follow the image (${w.text})`;
    const eq = w.text.startsWith('--') ? w.text.indexOf('=') : -1;
    const flag = eq === -1 ? w.text : w.text.slice(0, eq);
    /** @returns {Word | undefined} The option's value. */
    const value = () => {
      if (eq !== -1) return { text: w.text.slice(eq + 1), expands: w.expands, raw: '' };
      i += 1;
      return words[i];
    };
    if (w.expands && !(flag === '-v' || flag === '--volume'))
      return `only $T may be expanded, not ${w.text}`;
    if (flag === '--rm' || flag === '-d' || flag === '--detach') continue;
    if (flag === '--name') {
      const v = value();
      if (v === undefined || v.expands || !DRILL_NAME.test(v.text))
        return `--name must be restore-drill-<x>`;
      names.push(v.text);
    } else if (flag === '--network') {
      const v = value();
      if (v === undefined || v.text !== 'none' || v.expands) return '--network must be none';
      network += 1;
    } else if (flag === '-e' || flag === '--env') {
      const v = value();
      if (v === undefined || v.expands || !/^[A-Za-z_]\w*=/.test(v.text))
        return '-e takes a literal NAME=value';
      if (SECRET_NAME.test(v.text.split('=')[0]))
        return `-e ${v.text.split('=')[0]} looks like a secret`;
    } else if (flag === '-v' || flag === '--volume') {
      const v = eq !== -1 || flag === '-v' ? value() : value();
      if (v === undefined) return '-v needs a value';
      const colon = v.text.indexOf(':');
      const source = {
        text: colon === -1 ? v.text : v.text.slice(0, colon),
        expands: v.expands,
        raw: '',
      };
      const rest = colon === -1 ? '' : v.text.slice(colon + 1);
      if (!isT(source)) return `-v must mount "$T" or a folder inside it, not ${source.text}`;
      if (!/^\/[\w./-]*:(?:ro,Z|Z,ro|Z)$/.test(rest) || rest.includes('$'))
        return `-v must end in :<path>:Z or :<path>:ro,Z`;
    } else if (flag.startsWith('-')) {
      return `option ${flag} is not in the drill's list`;
    } else {
      if (!/^[\w./:-]+@sha256:[0-9a-f]{64}$/.test(w.text))
        return `image ${w.text} must be pinned by digest`;
      image = w.text;
    }
  }
  if (names.length !== 1) return 'needs exactly one --name restore-drill-<x>';
  if (network !== 1) return 'needs exactly one --network none';
  if (image === null) return 'no image';
  state.containers.add(names[0]);
  return null;
}

/** Database tools that may run, only inside the scratch container. */
const DB_TOOLS = new Set(['pg_restore', 'psql', 'pg_isready', 'pg_dump']);

/**
 * Checks one simple command against the allowlist.
 * @param {Word[]} input The command's words.
 * @param {DrillState} state What the record has set up so far.
 * @param {boolean} filter True when the command reads from a pipe.
 * @returns {{ code: string, reason: string } | null} Why it fails, or null.
 */
function checkCommand(input, state, filter) {
  /** @param {string} reason Why. @returns {{ code: string, reason: string }} The failure. */
  const fail = (reason) => ({ code: 'unknown-command', reason });
  let words = input;
  if (words[0]?.text === 'time' && !words[0].expands)
    words = words.slice(words[1]?.text === '-p' ? 2 : 1);
  const [first, ...rest] = words;
  if (first === undefined) return fail('empty command');
  const plain = (/** @type {Word[]} */ ws) => ws.every((w) => !w.expands);
  if (filter) {
    if (first.text === 'sha256sum' && rest.every((w) => w.text === '-')) return null;
    if (first.text === 'wc' && rest.length === 1 && rest[0].text === '-l') return null;
    if (first.text === 'sort' && rest.every((w) => w.text === '-z')) return null;
    return fail(`${first.text} may not read from a pipe here`);
  }
  if (/^\W*T\W*\+?=/.test(first.raw) || /^T\+?=/.test(first.text)) {
    if (words.length !== 1 || !/^T=\/var\/tmp\/restore-drill-[A-Za-z0-9._-]+$/.test(first.raw)) {
      return {
        code: 'target-unsafe',
        reason: 'T must be set as T=/var/tmp/restore-drill-<x>, unquoted, with nothing else',
      };
    }
    state.assignments.push(first.text.slice(2));
    return state.assignments.length > 1
      ? { code: 'target-unsafe', reason: 'T is set more than once' }
      : null;
  }
  if (words.some((w) => w.expands) && state.assignments.length === 0) {
    return { code: 'target-unsafe', reason: '$T is used before T is set' };
  }
  if (/^\w+=/.test(first.text)) return fail(`only T may be assigned (${first.text})`);
  switch (first.text) {
    case 'mkdir':
      return rest.length === 3 &&
        rest[0].text === '-m' &&
        rest[1].text === '0700' &&
        isT(rest[2], false)
        ? null
        : fail('mkdir must be exactly: mkdir -m 0700 "$T"');
    case 'rm':
      return rest.length === 3 &&
        rest[0].text === '-rf' &&
        rest[1].text === '--' &&
        isT(rest[2], false)
        ? null
        : fail('rm must be exactly: rm -rf -- "$T"');
    case 'bws': {
      // bws run joins the words after -- and runs them with sh -c, so they are parsed again.
      // Only one single-quoted command with no shell metacharacters is safe to hand over.
      let i = 0;
      if (rest[i]?.text !== 'run') return fail('only bws run may wrap a drill command');
      i += 1;
      if (rest[i]?.text === '--project-id' && rest[i + 1] !== undefined && !rest[i + 1].expands)
        i += 2;
      if (rest[i]?.text !== '--') return fail("bws run [--project-id <id>] -- 'restic ...' only");
      const handed = rest.slice(i + 1);
      const [only] = handed;
      if (handed.length !== 1 || !/^'[^']*'$/.test(only.raw)) {
        return fail("after bws run --, pass one single-quoted command: 'restic ...'");
      }
      if (/[;&|<>$`\\(){}*?[\]!~#'"\n]/.test(only.text)) {
        return fail('the command bws run hands to sh -c may hold no shell metacharacters');
      }
      const inner = only.text
        .split(/\s+/)
        .filter((t) => t !== '')
        .map((t) => ({ text: t, expands: false, raw: t }));
      if (inner[0]?.text !== 'restic') return fail('bws run may only run restic here');
      return checkRestic(inner.slice(1), state);
    }
    case 'restic':
      return checkRestic(rest, state);
    case 'podman': {
      const sub = rest[0]?.text;
      const args = rest.slice(1);
      if (sub === 'run') {
        const why = checkRun(args, state);
        return why === null ? null : fail(`podman run: ${why}`);
      }
      if (sub === 'stop' || sub === 'logs' || sub === 'rm') {
        const names = sub === 'rm' && args[0]?.text === '-f' ? args.slice(1) : args;
        return names.length === 1 && !names[0].expands && state.containers.has(names[0].text)
          ? null
          : fail(`podman ${sub} takes exactly one container this drill started`);
      }
      if (sub === 'exec') {
        let i = 0;
        if (
          (args[0]?.text === '-u' || args[0]?.text === '--user') &&
          args[1] !== undefined &&
          !args[1].expands
        )
          i = 2;
        const name = args[i];
        if (name === undefined || name.expands || !state.containers.has(name.text))
          return fail('podman exec takes one container this drill started');
        const tool = args[i + 1]?.text ?? '';
        if (!DB_TOOLS.has(tool))
          return fail(`podman exec may run only ${[...DB_TOOLS].join(', ')}`);
        return plain(args.slice(i + 1)) ? null : fail('database commands take literal arguments');
      }
      return fail(`podman ${sub ?? ''} is not a drill command`);
    }
    case 'df':
      return rest.every(
        (w) =>
          w.text === '-h' || (!w.expands && isScratch(w.text)) || w.text === '/var/tmp' || isT(w),
      )
        ? null
        : fail('df -h on the scratch folder only');
    case 'du':
      return rest.length >= 1 && rest.every((w) => /^-[sbh]+$/.test(w.text) || isT(w))
        ? null
        : fail('du -sb "$T" only');
    case 'find': {
      if (rest[0] === undefined || !isT(rest[0])) return fail('find starts at "$T"');
      for (let i = 1; i < rest.length; i += 1) {
        const t = rest[i].text;
        if (t === '-print' || t === '-print0') continue;
        if (
          (t === '-type' && /^[fd]$/.test(rest[i + 1]?.text ?? '')) ||
          (t === '-name' && rest[i + 1] !== undefined && !rest[i + 1].expands)
        ) {
          i += 1;
          continue;
        }
        return fail(`find option ${t} is not in the drill's list`);
      }
      return null;
    }
    case 'sha256sum':
      return rest.length >= 1 && rest.every((w) => isT(w))
        ? null
        : fail('sha256sum reads files inside "$T" only');
    default:
      return fail(`${first.text} is not a drill command`);
  }
}

/**
 * Checks every shell command in a record against the allowlist.
 * @param {string} text The record's Markdown.
 * @returns {{ findings: Array<{ code: string, message: string }>, assignments: string[] }} Findings, and the values given to T.
 */
export function checkCommands(text) {
  /** @type {Array<{ code: string, message: string }>} */
  const findings = [];
  /** @type {DrillState} */
  const state = { assignments: [], containers: new Set() };
  const sources = [
    ...codeBlocks(text)
      .filter((b) => !DATA_LANGUAGES.has(b.info.split(/\s/)[0].toLowerCase()))
      .map((b) => b.body),
  ];
  for (const source of sources) {
    const { pipelines, problems } = parseShell(source);
    for (const problem of problems)
      findings.push({ code: 'unknown-command', message: `refused shell syntax: ${problem}` });
    for (const pipeline of pipelines) {
      pipeline.forEach((command, index) => {
        const why = checkCommand(command, state, index > 0);
        if (why !== null) {
          findings.push({
            code: why.code,
            message: `${command.map((w) => w.text).join(' ')}: ${why.reason}`,
          });
        }
      });
    }
  }
  return { findings, assignments: state.assignments };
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

  const target = (fields.get('Target') ?? '').split(/\s/)[0].replace(/["'`]/g, '');
  if (target !== '' && !isScratch(target)) {
    add('target-unsafe', `Target ${target} is not a folder under /var/tmp`);
  }
  const commands = checkCommands(text);
  findings.push(...commands.findings);
  const [assigned] = commands.assignments;
  if (assigned !== undefined && target !== '' && assigned !== target) {
    add('target-mismatch', `T is ${assigned} but Target says ${target}`);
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
