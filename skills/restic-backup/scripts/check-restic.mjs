#!/usr/bin/env node
// Checks restic backup files (job scripts, systemd units, runbooks) as one set: restic from the
// checksummed upstream release; no secret on a command line, in a password file, in
// EnvironmentFile= or printed; scoped and previewed retention, prune and check present; no
// remove-all; no live database folder; and a timer that catches up after downtime. In Markdown
// files only code (fenced blocks and inline code) is read.
// Usage: node check-restic.mjs <file>... [--json]
// Exit codes: 0 pass, 1 a rule fails, 2 usage error or unreadable file.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { codeBlocks, inlineCode } from './fences.mjs';

/** restic subcommands the checker recognises after `restic` and its global options. */
const SUBCOMMANDS = [
  'backup',
  'check',
  'forget',
  'init',
  'prune',
  'restore',
  'snapshots',
  'unlock',
  'key',
  'repair',
  'rewrite',
  'migrate',
  'stats',
  'ls',
  'find',
  'dump',
  'copy',
  'cat',
  'version',
];

/** Options, global or per command, whose next word is a value rather than the subcommand. */
const VALUE_OPTIONS = new Set([
  '--retry-lock',
  '--stuck-request-timeout',
  '-r',
  '--repo',
  '--repository-file',
  '-p',
  '--password-file',
  '--password-command',
  '-o',
  '--option',
  '--cache-dir',
  '--cacert',
  '--tls-client-cert',
  '--limit-upload',
  '--limit-download',
  '--pack-size',
  '--compression',
  '--key-hint',
  '--host',
  '-H',
  '--tag',
  '--path',
]);

/**
 * Returns the code in a Markdown file: fenced blocks and inline code spans, one per line.
 * @param {string} text Markdown.
 * @returns {string} The code, joined by newlines.
 */
export function codeOnly(text) {
  return codeSources(text).join('\n');
}

/**
 * Returns each fenced block's body and each inline code span of a Markdown file, separately.
 * @param {string} text Markdown.
 * @returns {string[]} One entry per block or span.
 */
export function codeSources(text) {
  return [...codeBlocks(text).map((block) => block.body), ...inlineCode(text)];
}

/**
 * Joins backslash-continued lines, as the shell does before running them.
 * @param {string} text Shell code.
 * @returns {string} The code with every continuation joined.
 */
function joinContinuations(text) {
  return text.replace(/\\\r?\n[ \t]*/g, ' ');
}

/**
 * Removes shell comments: from an unquoted `#` that starts a word to the end of its line. A
 * shebang line stays, since its flags (`bash -x`) take effect. Run it before joining
 * continuations: a backslash inside a comment continues nothing.
 * @param {string} text Shell code.
 * @returns {string} The code without comments.
 */
export function stripComments(text) {
  return text
    .split('\n')
    .map((line) => {
      if (line.startsWith('#!')) return line;
      /** @type {string | null} */
      let quote = null;
      for (let i = 0; i < line.length; i += 1) {
        const c = line[i];
        if (quote !== null) {
          if (c === quote) quote = null;
        } else if (c === "'" || c === '"') quote = c;
        else if (c === '\\') i += 1;
        else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
      }
      return line;
    })
    .join('\n');
}

/**
 * Finds the first match of a step that a failure cannot be swallowed after: a step followed by
 * `|| true`, `|| :` or any other `||` before the next `&&` does not count.
 * @param {string} block Shell code, continuations joined.
 * @param {RegExp} pattern The step; must be global.
 * @returns {number} The step's index, or -1.
 */
function stepIndex(block, pattern) {
  for (const m of block.matchAll(pattern)) {
    const tail = block.slice(m.index).split('\n')[0];
    const or = tail.indexOf('||');
    const and = tail.indexOf('&&');
    if (or === -1 || (and !== -1 && and < or)) return m.index;
  }
  return -1;
}

/**
 * Finds the subcommand among the words after `restic`, skipping options and their values.
 * @param {string[]} words Words after `restic`.
 * @returns {string | undefined} The subcommand, or undefined when the first plain word is not one.
 */
function subcommand(words) {
  let afterOption = false;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word.startsWith('-')) {
      if (VALUE_OPTIONS.has(word)) i += 1;
      afterOption = !word.includes('=') && !VALUE_OPTIONS.has(word);
      continue;
    }
    if (SUBCOMMANDS.includes(word)) return word;
    // An option this list does not know may take a value: skip one word after it.
    if (!afterOption) return undefined;
    afterOption = false;
  }
  return undefined;
}

/**
 * @typedef {object} Finding
 * @property {string} code Stable code for the rule.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Command
 * @property {string} sub The restic subcommand.
 * @property {string} line The whole logical line.
 */

/**
 * Joins backslash-continued lines into logical lines.
 * @param {string} text Text of one or more files.
 * @returns {string[]} Logical lines.
 */
export function logicalLines(text) {
  return text.replace(/\\\r?\n\s*/g, ' ').split(/\r?\n/);
}

/**
 * Finds every restic invocation, including several on one line and ones after `=` in a unit key
 * such as `ExecStart=`. Each command keeps only its own part of the line: up to the next `&&`,
 * `||`, `;` or restic invocation.
 * @param {string[]} lines Logical lines.
 * @returns {Command[]} One entry per invocation.
 */
export function resticCommands(lines) {
  /** @type {Command[]} */
  const commands = [];
  for (const line of lines) {
    const starts = [...line.matchAll(/(?:^|[\s/`'"(=])restic\s/g)].map(
      (m) => m.index + m[0].indexOf('restic'),
    );
    starts.forEach((start, i) => {
      const segment = line.slice(start, starts[i + 1] ?? line.length).split(/&&|\|\||;/)[0];
      const words = segment.trim().split(/\s+/).slice(1);
      const sub = subcommand(words);
      if (sub !== undefined) commands.push({ sub, line: segment });
    });
  }
  return commands;
}

/**
 * Checks the combined text of the backup files.
 * @param {string} source The files' code, joined.
 * @param {string[]} [blocks] Each code block on its own; the download chain must sit inside one.
 * @returns {Finding[]} Findings; empty when the set passes.
 */
export function checkRestic(source, blocks = [source]) {
  const text = joinContinuations(stripComments(source));
  /** @type {Finding[]} */
  const findings = [];
  /**
   * Adds a finding.
   * @param {string} code Stable code.
   * @param {string} message One line for people.
   */
  const add = (code, message) => findings.push({ code, message });
  const lines = logicalLines(text);
  const commands = resticCommands(lines);
  const of = (/** @type {string} */ sub) => commands.filter((c) => c.sub === sub);

  if (lines.some((l) => /\b(?:dnf|yum|apt(?:-get)?)\s+install\b[^\n]*\brestic\b/.test(l))) {
    add('restic-from-distro', 'distro packages lag; install the pinned upstream release');
  }
  for (const block of blocks.map((b) => joinContinuations(stripComments(b)))) {
    if (!/releases\/download\/|\brestic_[\w.${}-]*_linux_[\w${}-]+\.bz2\b/.test(block)) continue;
    if (/\bchecksum:\s*["']?sha256:/.test(block)) continue;
    const verify = stepIndex(block, /\bgpg\b[^\n]*--verify[^\n]*SHA256SUMS\.asc/g);
    const checksum = stepIndex(block, /\bsha256sum\b[^\n]*(?:\s-c\b|--check)/g);
    const install =
      [...block.matchAll(/(?:^|[\s;&|(])install\s[^\n]*\brestic/gm)].find(
        (m) => !/\b(?:dnf|yum|apt(?:-get)?|pip|npm)\s+$/.test(block.slice(0, m.index + 1)),
      )?.index ?? -1;
    if (checksum === -1)
      add('download-unchecked', 'this block downloads restic but never runs sha256sum -c');
    if (verify === -1)
      add('download-unsigned', 'this block never verifies SHA256SUMS.asc with gpg');
    if (verify !== -1 && checksum !== -1 && verify > checksum) {
      add(
        'download-out-of-order',
        'verify the signature of SHA256SUMS before trusting its checksums',
      );
    }
    if (install === -1) continue;
    if (checksum !== -1 && install < checksum)
      add('download-out-of-order', 'restic is installed before its checksum is checked');
    const firstCheck = Math.min(...[verify, checksum].filter((n) => n !== -1));
    const between = Number.isFinite(firstCheck) ? block.slice(firstCheck, install) : '';
    const chained = between !== '' && !/[\n;]|\|\|/.test(between);
    const errexit = /^\s*set\s+-[A-Za-z]*e|^\s*set\s+-o\s+errexit\b/m.test(block.slice(0, install));
    if (!chained && !errexit) {
      add(
        'install-not-chained',
        'in this block, chain the checks and install with && or set -e first',
      );
    }
  }
  if (/--password[ =]/.test(text))
    add('password-on-command-line', 'a password is passed with --password');
  if (
    /--password-file\b|\bRESTIC_PASSWORD_FILE=/.test(text) ||
    commands.some((c) => /\s-p/.test(c.line))
  ) {
    add('password-file', 'the password sits in a file; inject it with bws run instead');
  }
  if (/^\s*EnvironmentFile\s*=/m.test(text)) {
    add('environment-file', 'EnvironmentFile= keeps secrets on disk; inject them with bws run');
  }
  if (/\bbws\b[^\n]*\s(?:--access-token|-t)(?:[ =]+|(?=\S))(?!["']?\$\{?\w)\S/.test(text)) {
    add('secret-literal', 'a bws access token is passed on the command line');
  }
  if (/\bRESTIC_PASSWORD_COMMAND\+?=|--password-command\b/.test(text)) {
    add(
      'password-command',
      'a password command is not the taught form; inject the password with bws run',
    );
  }
  const literal =
    /\b(RESTIC_PASSWORD|AWS_SECRET_ACCESS_KEY|B2_ACCOUNT_KEY|BWS_ACCESS_TOKEN)\+?=/.exec(text);
  if (literal !== null)
    add('secret-literal', `${literal[1]} is assigned in the text; only bws run may set it`);
  if (/\bbws\s+secret\s+(?:get|list)\b/.test(text)) {
    add('secret-printed', '`bws secret get` or `list` prints values; use `bws run --`');
  }
  if (
    /(?:^|[\s;|&`(/])(?:printenv\b|set\s+-[A-Za-z]*x|set\s+-o\s+xtrace\b|(?:ba)?sh\s+-[A-Za-z]*x)|echo\s+["']?\$\{?(?:RESTIC_PASSWORD|AWS_SECRET_ACCESS_KEY|B2_ACCOUNT_KEY)/m.test(
      text,
    )
  ) {
    add(
      'secret-printed',
      'printenv, shell tracing (set -x, -o xtrace) or an echo of a secret would print it',
    );
  }
  if (/--unsafe-allow-remove-all\b/.test(text))
    add('remove-all', '--unsafe-allow-remove-all deletes every snapshot');
  for (const c of of('backup')) {
    if (
      /\/var\/lib\/(?:postgresql|pgsql)|\/containers\/storage\/volumes\/|\bpgdata\b/i.test(c.line)
    ) {
      add(
        'live-database-files',
        'backs up a live database folder; back up a pg_dump stream instead',
      );
    }
  }

  const forgets = of('forget');
  for (const c of forgets) {
    if (!/--keep-[a-z-]+[ =]/.test(c.line))
      add('forget-no-keep', `forget without --keep-* rules: ${c.line.trim()}`);
    if (!/--host[ =]/.test(c.line) || !/--tag[ =]/.test(c.line)) {
      add('forget-unscoped', `forget without --host and --tag: ${c.line.trim()}`);
    }
  }
  if (forgets.length > 0 && !forgets.some((c) => /--dry-run\b/.test(c.line))) {
    add('forget-not-previewed', 'no `forget ... --dry-run` preview of the keep rules');
  }
  if (
    forgets.length > 0 &&
    !forgets.some((c) => /--prune\b/.test(c.line)) &&
    of('prune').length === 0
  ) {
    add('no-prune', 'forget alone frees no space; add --prune or a prune step');
  }
  if ((of('backup').length > 0 || forgets.length > 0) && of('check').length === 0) {
    add('no-check', 'no `restic check` after backup or maintenance');
  }
  if (of('backup').length > 0 && forgets.length === 0) {
    add('no-retention', 'backups with no forget rule grow forever');
  }

  if (/^\s*\[Timer\]/m.test(text)) {
    if (!/^\s*OnCalendar=/m.test(text)) add('timer-no-calendar', 'the timer has no OnCalendar=');
    if (!/^\s*Persistent=true\b/m.test(text))
      add('timer-not-persistent', 'set Persistent=true so a missed run catches up');
  }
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
  if (files.length === 0) {
    process.stderr.write('usage: check-restic.mjs <file>... [--json]\n');
    return 2;
  }
  let text = '';
  /** @type {string[]} */
  const blocks = [];
  for (const file of files) {
    try {
      const content = readFileSync(file, 'utf8');
      const sources = /\.(?:md|markdown)$/i.test(file) ? codeSources(content) : [content];
      blocks.push(...sources);
      text += `${sources.join('\n')}\n`;
    } catch (error) {
      process.stderr.write(
        `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 2;
    }
  }
  const findings = checkRestic(text, blocks);
  const ok = findings.length === 0;
  if (json) process.stdout.write(`${JSON.stringify({ ok, files, findings })}\n`);
  else if (ok) process.stdout.write(`PASS ${files.length} file(s)\n`);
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
