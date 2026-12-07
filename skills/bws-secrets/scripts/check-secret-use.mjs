#!/usr/bin/env node
// Scans scripts, playbooks, workflows and runbooks for ways a secret gets printed, logged or put on
// a command line: `bws secret get` or `list`, `bws secret create` or `edit` (values as arguments),
// an access token on the command line, in a file or assigned a literal, any secret-named variable
// or TF_VAR_* assigned a literal, environment dumps, shell tracing, echoing a secret-named
// variable (also into tee or cat), secrets passed with `-e` or a `--password`-style flag. In Markdown only fenced code is
// read; elsewhere whole-line comments are skipped. A net for habits, not proof that nothing leaks.
// Usage: node check-secret-use.mjs <file>... [--json]
// Exit codes: 0 clean, 1 findings, 2 usage error or unreadable file.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {object} Finding
 * @property {string} file File path.
 * @property {number} line 1-based line number.
 * @property {string} code Stable code.
 * @property {string} message What to do instead.
 */

/**
 * Variable names that hold secrets, in any case. Names ending in _FILE, _PATH, _DIR, _ID or _NAME
 * point at a secret and are not one. A name ending in _KEY counts only after a word that makes it
 * a credential (B2_APPLICATION_KEY, AWS_SECRET_ACCESS_KEY); `cache_key` or `sort_key` do not.
 */
export const SECRET_NAME =
  /^(?!\w*_(?:FILE|PATH|DIR|ID|NAME)$)(?:\w*(?:TOKEN|PASSWORD|PASSWD|SECRET|PASSPHRASE|CREDENTIALS?)\w*|\w*(?:API|ACCESS|PRIVATE|APPLICATION|APP|ENCRYPTION|MASTER|SIGNING|AUTH|CLIENT|DEPLOY|SERVICE_ACCOUNT|LICENSE)_?KEY|TF_ENCRYPTION|DATABASE_URL)$/i;

/** Commands that print what is piped into them. */
const PRINTING_SINKS = /^(?:tee|cat|less|more|logger|wall|xargs\s+echo)\b/;

/** Commands that turn their input into output; at the end of a pipe they print the secret encoded. */
const ENCODERS =
  /^(?:base64|base32|basenc|xxd|od|hexdump|rev|tr|sed|awk|cut|head|tail|jq|gzip|openssl|sha\d*sum|md5sum)\b/;

/** SSH public key values: public by design, never a secret. */
const PUBLIC_KEY =
  /^(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-\S+|sk-(?:ssh-ed25519|ecdsa-sha2-\S+)@openssh\.com)\s/;

/** Line rules: a pattern, a code and the fix. */
const RULES = [
  {
    code: 'bws-print',
    pattern: /\bbws\b[^\n|;&]*?\bsecret\s+(?:get|list)\b/,
    message: 'bws secret get and list print values; use bws run -- <command>',
  },
  {
    code: 'bws-write',
    pattern: /\bbws\b[^\n|;&]*?\bsecret\s+(?:create|edit)\b/,
    message: 'the value would sit in argv and history; a person sets it in the web app',
  },
  {
    code: 'token-argument',
    pattern: /\bbws\b[^\n|;&]*\s(?:-t|--access-token)(?:\s|=)/,
    message:
      'an access token on the command line lands in history; set BWS_ACCESS_TOKEN from the secret store',
  },
  {
    code: 'token-from-file',
    pattern: /\bBWS_ACCESS_TOKEN\s*=\s*["']?\$\(\s*(?:<|(?:cat|head|tail|sed|awk)\s)/,
    message:
      'an access token kept in a file; read it from the OS secret store or a CI secret instead',
  },
  {
    code: 'env-dump',
    pattern:
      /(?:(?:^|[;&|(]|\s--)\s*|(?:\brun:|\s-c)\s*["']?\s*)(?:sudo\s+)?(?:(?:\/usr)?\/bin\/)?(?:env|set|export(?:\s+-p)?)\s*(?:$|[|;&>)"'])|\bprintenv\b/,
    message:
      'env, printenv, set and a bare export print every injected value; check with ${NAME:+set}',
  },
  {
    code: 'xtrace',
    pattern:
      /\bset\b[^\n;&|]*\s-[A-Za-z]*x[A-Za-z]*\b|\bset\b[^\n;&|]*-o\s+xtrace\b|\b(?:ba|z|k)?sh\s+-[A-Za-z]*x[A-Za-z]*\b/,
    message: 'shell tracing prints expanded secrets; leave tracing off where secrets are set',
  },
  {
    code: 'secret-extra-var',
    pattern:
      /(?:\s-e|--extra-vars)(?:=|\s+)(?:"[^"]*|'[^']*|[^\s"']*)\b\w*(?:password|passwd|token|secret|api_key|passphrase|_key)\w*=(?!\s*\{\{)/i,
    message:
      'a secret passed with -e sits in argv and logs; read it from the environment with no_log: true',
  },
  {
    code: 'secret-argument',
    pattern: /--(?:password|passwd|token|api-key|secret)(?:=|\s+)(?!-)\S/i,
    message:
      'a secret flag value sits in argv and history; let the tool read it from the environment',
  },
];

/**
 * Finds a secret-named variable assigned a literal value (`NAME=value`, `export NAME="value"`,
 * `TF_VAR_name=value`, or a YAML key `NAME: value` at the start of a line). For `TF_VAR_*` the
 * part after the prefix is the name tested. References (`$…`, `{{ … }}`), placeholders (`<…>`),
 * empty values, SSH public keys and forms inside `${…}` are not literals.
 * @param {string} line One line of code.
 * @returns {string | null} The variable name, or null.
 */
export function literalSecret(line) {
  for (const match of line.matchAll(
    /(?<!\$|\$\{|\$\{!)\b([A-Za-z_]\w*)\s*=\s*(["']?)([^"'\n]*)|^\s*(?:-\s+)?([A-Za-z_]\w*):\s+(["']?)([^"'\n]*)/g,
  )) {
    const name = match[1] ?? match[4] ?? '';
    const value = match[3] ?? match[6] ?? '';
    const tested = name.replace(/^TF_VAR_/i, '');
    if (!SECRET_NAME.test(tested)) continue;
    const first = value.charAt(0);
    if (first === '' || /\s/.test(first) || first === '$' || first === '{' || first === '<')
      continue;
    if (PUBLIC_KEY.test(value)) continue;
    return name;
  }
  return null;
}

/**
 * Finds an echo or printf that prints a secret-named variable: to the output, into a command that
 * prints it (`tee`, `cat`, `logger`), or into a pipe that ends in an encoder (`base64`, `xxd`),
 * which prints it encoded. A pipe that ends in any other command hands the value over.
 * @param {string} line One line of code.
 * @returns {string | null} The variable name, or null.
 */
export function echoedSecret(line) {
  for (const segment of line.split(/;|&&|\|\|/)) {
    const command = segment.match(/\b(?:echo|printf)\b([^|]*)(?:\|\s*(.*))?/);
    if (command === null) continue;
    const sink = command[2];
    if (sink !== undefined) {
      const stages = sink.split('|').map((stage) => stage.trim());
      const prints =
        stages.some((stage) => PRINTING_SINKS.test(stage)) ||
        ENCODERS.test(stages[stages.length - 1] ?? '');
      if (!prints) continue;
    }
    const args = command[1] ?? '';
    for (const ref of args.matchAll(
      /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)(:?[+-]?)|([A-Za-z_][A-Za-z0-9_]*))/g,
    )) {
      const name = ref[1] ?? ref[3] ?? '';
      const operator = ref[2] ?? '';
      if (operator === ':+' || operator === '+') continue;
      if (SECRET_NAME.test(name)) return name;
    }
  }
  return null;
}

/**
 * Returns the lines to scan with their numbers: fenced code in Markdown, non-comment lines elsewhere.
 * @param {string} path File path.
 * @param {string} text File text.
 * @returns {{ line: number, text: string }[]} Lines to scan.
 */
export function codeLines(path, text) {
  const lines = text.split(/\r?\n/);
  const markdown = /\.(?:md|markdown)$/i.test(path);
  /** @type {{ line: number, text: string }[]} */
  const out = [];
  let fenced = false;
  lines.forEach((raw, index) => {
    if (markdown) {
      if (/^\s*(?:`{3,}|~{3,})/.test(raw)) {
        fenced = !fenced;
        return;
      }
      if (!fenced) return;
    }
    if (/^\s*(?:#|\/\/)/.test(raw) && !/^\s*#!/.test(raw)) return;
    out.push({ line: index + 1, text: raw });
  });
  return out;
}

/**
 * Scans one file's text.
 * @param {string} path File path, used for the report and the Markdown rule.
 * @param {string} text File text.
 * @returns {Finding[]} Findings.
 */
export function scanText(path, text) {
  /** @type {Finding[]} */
  const findings = [];
  for (const { line, text: code } of codeLines(path, text)) {
    for (const rule of RULES) {
      if (rule.pattern.test(code))
        findings.push({ file: path, line, code: rule.code, message: rule.message });
    }
    const assigned = literalSecret(code);
    if (assigned !== null) {
      const upper = assigned.toUpperCase();
      findings.push({
        file: path,
        line,
        code:
          upper === 'BWS_ACCESS_TOKEN'
            ? 'token-literal'
            : upper.startsWith('TF_VAR_')
              ? 'tf-var-literal'
              : 'secret-literal',
        message: `${assigned} is written as a literal; inject it with bws run instead`,
      });
    }
    const name = echoedSecret(code);
    if (name !== null) {
      findings.push({
        file: path,
        line,
        code: 'echo-secret',
        message: `${name} is printed; print \${${name}:+set} instead, or pipe it to the command that needs it`,
      });
    }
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
  const files = argv.filter((a) => a !== '--json');
  if (files.length === 0 || files.some((f) => f.startsWith('--'))) {
    process.stderr.write('usage: check-secret-use.mjs <file>... [--json]\n');
    return 2;
  }
  /** @type {Finding[]} */
  const findings = [];
  for (const file of files) {
    try {
      findings.push(...scanText(file, readFileSync(file, 'utf8')));
    } catch (error) {
      process.stderr.write(
        `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 2;
    }
  }
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: findings.length === 0, findings }, null, 2)}\n`);
  } else {
    for (const f of findings) process.stdout.write(`${f.file}:${f.line} ${f.code}: ${f.message}\n`);
    process.stdout.write(
      findings.length === 0 ? 'no secret leaks found\n' : `${findings.length} finding(s)\n`,
    );
  }
  return findings.length === 0 ? 0 : 1;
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
