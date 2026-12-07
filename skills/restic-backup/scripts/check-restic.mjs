#!/usr/bin/env node
// Checks restic backup files (job scripts, systemd units, runbooks) as one set: restic from the
// checksummed upstream release; no secret on a command line, in a password file, in
// EnvironmentFile= or printed; scoped and previewed retention, prune and check present; no
// remove-all; no live database folder; and a timer that catches up after downtime. In Markdown
// files only code (fenced blocks and inline code) is read.
// Usage: node check-restic.mjs <file>... [--json]
// Exit codes: 0 pass, 1 a rule fails, 2 usage error or unreadable file.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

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
  // Fences may be indented, as inside a list item.
  const fence = /^[ \t]*(```|~~~)[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm;
  const fenced = [...text.matchAll(fence)].map((m) => m[2]);
  const prose = text.replace(fence, '');
  const inline = [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
  return [...fenced, ...inline].join('\n');
}

/**
 * Finds the subcommand among the words after `restic`, skipping options and their values.
 * @param {string[]} words Words after `restic`.
 * @returns {string | undefined} The subcommand, or undefined when the first plain word is not one.
 */
function subcommand(words) {
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word.startsWith('-')) {
      if (VALUE_OPTIONS.has(word)) i += 1;
      continue;
    }
    return SUBCOMMANDS.includes(word) ? word : undefined;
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
 * @param {string} text The files' text, joined.
 * @returns {Finding[]} Findings; empty when the set passes.
 */
export function checkRestic(text) {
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
  const ansibleChecksum = /\bchecksum:\s*["']?sha256:/.test(text);
  if (/releases\/download\/|\brestic_[\w.${}-]*_linux_[\w${}-]+\.bz2\b/.test(text)) {
    if (!/sha256sum[^\n]*(?:-c|--check)/.test(text) && !ansibleChecksum) {
      add('download-unchecked', 'the restic download is never checked against SHA256SUMS');
    }
    if (!ansibleChecksum && !/\bgpg\b[^\n]*--verify[^\n]*SHA256SUMS\.asc/.test(text)) {
      add('download-unsigned', 'SHA256SUMS is never verified with gpg against SHA256SUMS.asc');
    }
    const errexit = /^\s*set\s+-[A-Za-z]*e|^\s*set\s+-o\s+errexit\b/m.test(text);
    const installs = lines.filter(
      (l) =>
        /\binstall\b[^\n]*\brestic/.test(l) &&
        !/\b(?:dnf|yum|apt(?:-get)?|pip|npm)\s+install\b/.test(l),
    );
    for (const line of installs) {
      const before = line.slice(0, line.search(/\binstall\b/));
      if (!errexit && !/sha256sum[^\n]*&&/.test(before)) {
        add(
          'install-not-chained',
          'install runs even if the checks fail; chain them with && or set -e',
        );
      }
    }
  }
  if (/--password[ =]/.test(text))
    add('password-on-command-line', 'a password is passed with --password');
  if (
    /--password-file\b|\bRESTIC_PASSWORD_FILE=/.test(text) ||
    commands.some((c) => /\s-p\s/.test(c.line))
  ) {
    add('password-file', 'the password sits in a file; inject it with bws run instead');
  }
  if (/^\s*EnvironmentFile\s*=/m.test(text)) {
    add('environment-file', 'EnvironmentFile= keeps secrets on disk; inject them with bws run');
  }
  if (/\bbws\b[^\n]*\s(?:--access-token|-t)[ =]+(?!["']?\$)["']?[^\s"'$]/.test(text)) {
    add('secret-literal', 'a bws access token is passed on the command line');
  }
  if (
    /(?:RESTIC_PASSWORD_COMMAND=|--password-command[ =])["']?[^\n"']*?(?:\b(?:cat|echo|printf|head|tail|less|more)\b|<\s*\S)/.test(
      text,
    )
  ) {
    add('password-command-unsafe', 'the password command reads a file or prints a fixed value');
  }
  const literal =
    /\b(RESTIC_PASSWORD|AWS_SECRET_ACCESS_KEY|B2_ACCOUNT_KEY|BWS_ACCESS_TOKEN)=(?!\$|["']\$)["']?[^\s"'$]/.exec(
      text,
    );
  if (literal !== null)
    add('secret-literal', `${literal[1]} is set to a value in the text; inject it with bws run`);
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
  for (const file of files) {
    try {
      const content = readFileSync(file, 'utf8');
      text += `${/\.(?:md|markdown)$/i.test(file) ? codeOnly(content) : content}\n`;
    } catch (error) {
      process.stderr.write(
        `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 2;
    }
  }
  const findings = checkRestic(text);
  const ok = findings.length === 0;
  if (json) process.stdout.write(`${JSON.stringify({ ok, files, findings })}\n`);
  else if (ok) process.stdout.write(`PASS ${files.length} file(s)\n`);
  else for (const f of findings) process.stdout.write(`FAIL ${f.code}: ${f.message}\n`);
  return ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
