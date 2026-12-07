#!/usr/bin/env node
// Checks a tailnet policy file offline: tags owned, every grant and SSH rule tested, tagged
// sources tested for what they must not reach, CI lanes kept narrow, no allow-all rule. It does not
// replace Tailscale's own validation, which runs the tests against the real tailnet.
// Usage: node check-policy.mjs <policy.hujson> [--json]
// Exit codes: 0 pass (warnings allowed), 1 a check failed, 2 usage error, unreadable or unparsable file.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @typedef {object} Finding
 * @property {string} code Stable code.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Result
 * @property {boolean} ok True when there are no failures.
 * @property {Finding[]} failures Checks that failed.
 * @property {Finding[]} warnings Things to fix when the rule is touched.
 */

/** Tags whose name starts with this are CI lanes and must stay narrow. */
const CI_TAG = /^tag:ci-/;

/**
 * Turns HuJSON (JSON with comments and trailing commas) into JSON text.
 * @param {string} text HuJSON text.
 * @returns {string} JSON text.
 */
export function stripHujson(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * Returns a value as a list of strings.
 * @param {unknown} value Any value.
 * @returns {string[]} Strings; empty when the value is not a list.
 */
function strings(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
}

/**
 * Returns a value as a list of objects.
 * @param {unknown} value Any value.
 * @returns {Record<string, unknown>[]} Objects; empty when the value is not a list.
 */
function objects(value) {
  return Array.isArray(value)
    ? value.filter((v) => typeof v === 'object' && v !== null && !Array.isArray(v))
    : [];
}

/**
 * Splits a test target such as `tag:vps:22` into its host part.
 * @param {string} target Test target.
 * @returns {string} The part before the last colon.
 */
function hostOf(target) {
  const at = target.lastIndexOf(':');
  return at === -1 ? target : target.slice(0, at);
}

/**
 * Returns the port of a test target (`tag:vps:22`) or a grant `ip` entry (`tcp:22`, `22`, `*`).
 * @param {string} value Target or ip entry.
 * @returns {string} The port, a range, or `*`.
 */
function portOf(value) {
  const at = value.lastIndexOf(':');
  return at === -1 ? value : value.slice(at + 1);
}

/**
 * Checks a parsed policy.
 * @param {Record<string, unknown>} policy The policy.
 * @returns {Result} The result.
 */
export function checkPolicy(policy) {
  /** @type {Finding[]} */
  const failures = [];
  /** @type {Finding[]} */
  const warnings = [];
  const grants = objects(policy.grants);
  const acls = objects(policy.acls);
  const ssh = objects(policy.ssh);
  const tests = objects(policy.tests);
  const sshTests = objects(policy.sshTests);
  const owners = new Set(
    typeof policy.tagOwners === 'object' && policy.tagOwners !== null
      ? Object.keys(policy.tagOwners)
      : [],
  );

  const used = new Set();
  const rest = { ...policy };
  delete rest.tagOwners;
  for (const match of JSON.stringify(rest).matchAll(/tag:[A-Za-z0-9-]+/g)) used.add(match[0]);
  for (const tag of [...used].sort()) {
    if (!owners.has(tag)) {
      failures.push({ code: 'unowned-tag', message: `${tag} is used but not in tagOwners` });
    }
  }

  const accepted = tests.flatMap((t) => strings(t.accept));
  grants.forEach((grant, index) => {
    const src = strings(grant.src);
    const dst = strings(grant.dst);
    const ip = strings(grant.ip);
    const ports = ip.map(portOf);
    for (const d of dst) {
      const covered = accepted.some(
        (target) =>
          (d === '*' || hostOf(target) === d) &&
          (ports.includes('*') || ports.includes(portOf(target)) || portOf(target) === '*'),
      );
      if (!covered) {
        failures.push({
          code: 'untested-grant',
          message: `grant ${index} reaches ${d} on ${ip.join(', ') || 'no ports'}, but no tests entry accepts one of those ports`,
        });
      }
    }
    if (src.includes('*') && dst.includes('*')) {
      failures.push({ code: 'allow-all', message: `grant ${index} lets * reach *` });
    }
    for (const s of src.filter((x) => x.startsWith('tag:'))) {
      const denied = tests.some((t) => t.src === s && strings(t.deny).length > 0);
      if (!denied) {
        failures.push({
          code: 'no-deny-test',
          message: `${s} has no tests entry with a deny list for what it must not reach`,
        });
      }
      const wide =
        dst.some((d) => d === '*' || d.startsWith('autogroup:')) ||
        ip.some((p) => p === '*' || p === '*:*');
      if (CI_TAG.test(s) && wide) {
        failures.push({
          code: 'ci-wide',
          message: `grant ${index} gives CI lane ${s} more than one target's ports`,
        });
      }
    }
  });

  acls.forEach((acl, index) => {
    if (strings(acl.src).includes('*') && strings(acl.dst).includes('*:*')) {
      failures.push({ code: 'allow-all', message: `acls entry ${index} lets * reach *:*` });
    }
  });
  if (acls.length > 0) {
    warnings.push({
      code: 'legacy-acls',
      message: `${acls.length} legacy acls entries remain; write new rules as grants and move these when touched`,
    });
  }

  ssh.forEach((rule, index) => {
    for (const d of strings(rule.dst)) {
      if (!sshTests.some((t) => strings(t.dst).includes(d))) {
        failures.push({
          code: 'untested-ssh',
          message: `ssh rule ${index} reaches ${d}, but no sshTests entry covers it`,
        });
      }
    }
    const ciSource = strings(rule.src).filter((s) => CI_TAG.test(s));
    if (ciSource.length > 0 && strings(rule.users).includes('root')) {
      failures.push({
        code: 'ci-wide',
        message: `ssh rule ${index} lets ${ciSource.join(', ')} log in as root`,
      });
    }
  });

  return { ok: failures.length === 0, failures, warnings };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const files = argv.filter((a) => a !== '--json');
  if (files.length !== 1 || files[0]?.startsWith('--')) {
    process.stderr.write('usage: check-policy.mjs <policy.hujson> [--json]\n');
    return 2;
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(stripHujson(readFileSync(/** @type {string} */ (files[0]), 'utf8')));
  } catch (error) {
    process.stderr.write(
      `cannot read or parse ${files[0]}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    process.stderr.write('the policy is not a JSON object\n');
    return 2;
  }
  const result = checkPolicy(/** @type {Record<string, unknown>} */ (parsed));
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    for (const f of result.failures) process.stdout.write(`FAIL ${f.code}: ${f.message}\n`);
    for (const w of result.warnings) process.stdout.write(`WARN ${w.code}: ${w.message}\n`);
    process.stdout.write(result.ok ? 'policy check passed\n' : 'policy check failed\n');
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
