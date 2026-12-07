#!/usr/bin/env node
// Scans scripts, playbooks, workflows and runbooks for ways a secret gets printed, logged or put on
// a command line: `bws secret get` or `list`, `bws secret create` or `edit` (values as arguments),
// an access token on the command line or assigned a literal, environment dumps, shell tracing,
// echoing a secret-named variable, and secrets passed with `-e`. In Markdown only fenced code is
// read; elsewhere whole-line comments are skipped. A net for habits, not proof that nothing leaks.
// Usage: node check-secret-use.mjs <file>... [--json]
// Exit codes: 0 clean, 1 findings, 2 usage error or unreadable file.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {object} Finding
 * @property {string} file File path.
 * @property {number} line 1-based line number.
 * @property {string} code Stable code.
 * @property {string} message What to do instead.
 */

/** Variable names that hold secrets. */
const SECRET_NAME =
  /^(?:[A-Z0-9_]*(?:TOKEN|PASSWORD|PASSWD|SECRET|API_KEY|PRIVATE_KEY|PASSPHRASE|CREDENTIALS?)[A-Z0-9_]*|TF_ENCRYPTION|DATABASE_URL)$/;

/** Line rules: a pattern, a code and the fix. */
const RULES = [
  {
    code: 'bws-print',
    pattern: /\bbws\s+secret\s+(?:get|list)\b/,
    message: 'bws secret get and list print values; use bws run -- <command>',
  },
  {
    code: 'bws-write',
    pattern: /\bbws\s+secret\s+(?:create|edit)\b/,
    message: 'the value would sit in argv and history; a person sets it in the web app',
  },
  {
    code: 'token-argument',
    pattern: /\bbws\b[^\n|;&]*\s(?:-t|--access-token)(?:\s|=)/,
    message:
      'an access token on the command line lands in history; set BWS_ACCESS_TOKEN from the secret store',
  },
  {
    code: 'token-literal',
    pattern: /\bBWS_ACCESS_TOKEN\s*[:=]\s*['"]?(?![$'"\s])\S/,
    message:
      'an access token written as a literal; fill BWS_ACCESS_TOKEN from the secret store or a CI secret',
  },
  {
    code: 'env-dump',
    pattern: /(?:^|[;&|(]|\s--)\s*(?:sudo\s+)?(?:env|set|export\s+-p)\s*(?:$|[|;&>)])|\bprintenv\b/,
    message: 'env, printenv, set and export -p print every injected value; check with ${NAME:+set}',
  },
  {
    code: 'xtrace',
    pattern: /\bset\s+-[a-wyz]*x|\bset\s+-o\s+xtrace\b|\b(?:ba)?sh\s+-[a-wyz]*x\b/,
    message: 'shell tracing prints expanded secrets; leave tracing off where secrets are set',
  },
  {
    code: 'secret-extra-var',
    pattern:
      /(?:\s-e|--extra-vars)\s+['"]?[^\s'"]*(?:password|passwd|token|secret|api_key|passphrase)[^\s'"]*=/i,
    message:
      'a secret passed with -e sits in argv and logs; read it from the environment with no_log: true',
  },
];

/**
 * Finds an echo or printf that prints a secret-named variable to the output (not into a pipe).
 * @param {string} line One line of code.
 * @returns {string | null} The variable name, or null.
 */
export function echoedSecret(line) {
  for (const segment of line.split(/;|&&|\|\|/)) {
    const command = segment.match(/\b(?:echo|printf)\b([^|]*)(\|)?/);
    if (command === null || command[2] === '|') continue;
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

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
