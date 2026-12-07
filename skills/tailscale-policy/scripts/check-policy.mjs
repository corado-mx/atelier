#!/usr/bin/env node
// Checks a tailnet policy file offline. Fails when: a tag is not in tagOwners; a port a grant opens
// has no tests entry, from one of the grant's sources (or a member of its group), that accepts it
// (grants with only an `app` block are skipped); a tagged source has no test with a deny list; an
// SSH rule's user on a destination has no sshTests entry from one of the rule's sources that lists
// it under the rule's action; an SSH rule lets root in without `check` or lets `*` in; a CI lane
// (tag:ci-*) reaches more than one destination across all its rules, every port, a CIDR, an
// autogroup or `*`, or logs in as root; `*` reaches a tag; or autogroup:tagged is a source. The CI
// and wide checks cover legacy acls too, including entries written with the oldest `users` and
// `ports` keys, and a port range from 0 or 1 to 65535 counts as every port. It catches common forms,
// not every form, and does not replace Tailscale's own validation, which runs the tests against
// the real tailnet.
// Usage: node check-policy.mjs <policy.hujson> [--json]
// Exit codes: 0 pass (warnings allowed), 1 a check failed, 2 usage error, unreadable or unparsable file.

import { readFileSync, realpathSync } from 'node:fs';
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

/**
 * @typedef {object} Rule
 * @property {string} name `grant <n>` or `acls entry <n>`.
 * @property {boolean} legacy True for an acls entry.
 * @property {string[]} src Sources.
 * @property {string[]} dst Destination hosts, without ports.
 * @property {string[]} ports Ports opened, or `*`.
 * @property {boolean} appOnly True for a grant with an `app` block and no `ip`.
 */

/** Tags whose name starts with this are CI lanes and must stay narrow. */
const CI_TAG = /^tag:ci-/;

/** A destination that is an address or a range rather than a name. */
const ADDRESS = /^[\d.:a-fA-F]+(?:\/\d+)?$|\//;

/**
 * Turns HuJSON (JSON with comments and trailing commas) into JSON text. Comments and trailing
 * commas are dropped only outside strings.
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
      // A closing bracket drops a comma left before it; the tail of `out` is never inside a string.
      if (ch === '}' || ch === ']') out = out.replace(/,(\s*)$/, '$1');
      out += ch;
      i += 1;
    }
  }
  return out;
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
 * Splits a target such as `tag:vps:22` into its host part.
 * @param {string} target Test target or acls destination.
 * @returns {string} The part before the last colon.
 */
function hostOf(target) {
  const at = target.lastIndexOf(':');
  return at === -1 ? target : target.slice(0, at);
}

/**
 * Returns the port of a target (`tag:vps:22`) or a grant `ip` entry (`tcp:22`, `22`, `*`).
 * @param {string} value Target or ip entry.
 * @returns {string} The port, a range, or `*`.
 */
function portOf(value) {
  const at = value.lastIndexOf(':');
  return at === -1 ? value : value.slice(at + 1);
}

/**
 * Returns a port as `*` when it opens every port: `*`, or a range from 0 or 1 up to 65535.
 * @param {string} port A port, range or `*`.
 * @returns {string} The port, or `*`.
 */
export function widenPort(port) {
  const range = /^(\d+)-(\d+)$/.exec(port);
  if (range !== null && Number(range[1]) <= 1 && Number(range[2]) >= 65535) return '*';
  return port;
}

/**
 * Reads grants and legacy acls into one rule shape. Legacy acls entries written with the oldest
 * keys, `users` and `ports`, are read as `src` and `dst`, so every check applies to them.
 * @param {Record<string, unknown>[]} grants Grants.
 * @param {Record<string, unknown>[]} acls Legacy acls entries.
 * @returns {Rule[]} Rules.
 */
function readRules(grants, acls) {
  /** @type {Rule[]} */
  const rules = grants.map((g, index) => ({
    name: `grant ${index}`,
    legacy: false,
    src: strings(g.src),
    dst: strings(g.dst),
    ports: strings(g.ip).map(portOf).map(widenPort),
    appOnly: g.ip === undefined && typeof g.app === 'object' && g.app !== null,
  }));
  acls.forEach((a, index) => {
    const dst = strings(a.dst ?? a.ports);
    rules.push({
      name: `acls entry ${index}`,
      legacy: true,
      src: strings(a.src ?? a.users),
      dst: [...new Set(dst.map(hostOf))],
      ports: dst.flatMap((d) => portOf(d).split(',')).map(widenPort),
      appOnly: false,
    });
  });
  return rules;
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
  const fail = (/** @type {string} */ code, /** @type {string} */ message) =>
    failures.push({ code, message });
  const grants = objects(policy.grants);
  const acls = objects(policy.acls);
  const ssh = objects(policy.ssh);
  const tests = objects(policy.tests);
  const sshTests = objects(policy.sshTests);
  const groups = /** @type {Record<string, unknown>} */ (
    typeof policy.groups === 'object' && policy.groups !== null ? policy.groups : {}
  );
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
    if (!owners.has(tag)) fail('unowned-tag', `${tag} is used but not in tagOwners`);
  }

  /**
   * Tells whether a test's source is one of a rule's sources or a member of one of its groups.
   * @param {unknown} testSrc The test's src.
   * @param {string[]} sources The rule's sources.
   * @returns {boolean} True when the test speaks for the rule.
   */
  const speaksFor = (testSrc, sources) =>
    typeof testSrc === 'string' &&
    sources.some(
      (s) =>
        s === testSrc ||
        s === '*' ||
        (s === 'autogroup:member' && testSrc.includes('@')) ||
        (s.startsWith('group:') && strings(groups[s]).includes(testSrc)),
    );

  const rules = readRules(grants, acls);
  for (const rule of rules) {
    if (!rule.legacy && !rule.appOnly) {
      for (const d of rule.dst) {
        for (const port of rule.ports.length > 0 ? rule.ports : ['(none)']) {
          const covered = tests.some(
            (t) =>
              speaksFor(t.src, rule.src) &&
              strings(t.accept).some(
                (target) =>
                  (d === '*' || hostOf(target) === d) &&
                  (port === '*' || portOf(target) === port || portOf(target) === '*'),
              ),
          );
          if (!covered) {
            fail(
              'untested-grant',
              `${rule.name} opens ${d} port ${port}, but no tests entry from its sources accepts it`,
            );
          }
        }
      }
    }
    if (rule.src.includes('*')) {
      if (rule.dst.includes('*')) fail('allow-all', `${rule.name} lets * reach *`);
      for (const d of rule.dst.filter((x) => x.startsWith('tag:'))) {
        fail('star-source', `${rule.name} lets * reach ${d}; name the sources`);
      }
    }
    if (rule.src.includes('autogroup:tagged')) {
      fail('tagged-source', `${rule.name} lets every tagged device in; name the tags`);
    }
    for (const s of rule.src.filter((x) => x.startsWith('tag:'))) {
      if (!tests.some((t) => t.src === s && strings(t.deny).length > 0)) {
        fail('no-deny-test', `${s} has no tests entry with a deny list for what it must not reach`);
      }
      if (!CI_TAG.test(s)) continue;
      const wide =
        rule.dst.some((d) => d === '*' || d.startsWith('autogroup:') || ADDRESS.test(d)) ||
        rule.ports.some((p) => p === '*');
      if (wide) {
        fail('ci-wide', `${rule.name} gives CI lane ${s} every port, a range or a wide target`);
      }
    }
  }
  // A CI lane reaches one target, counted across every grant and acls entry that names it.
  /** @type {Map<string, Set<string>>} */
  const laneTargets = new Map();
  for (const rule of rules) {
    for (const s of rule.src.filter((x) => CI_TAG.test(x))) {
      const targets = laneTargets.get(s) ?? new Set();
      for (const d of rule.dst) targets.add(d);
      laneTargets.set(s, targets);
    }
  }
  for (const [lane, targets] of laneTargets) {
    if (targets.size > 1) {
      fail(
        'ci-wide',
        `CI lane ${lane} reaches ${[...targets].sort().join(', ')}; one target per lane`,
      );
    }
  }
  if (acls.length > 0) {
    warnings.push({
      code: 'legacy-acls',
      message: `${acls.length} legacy acls entries remain; write new rules as grants and move these when touched`,
    });
  }

  ssh.forEach((rule, index) => {
    const users = strings(rule.users);
    const sources = strings(rule.src);
    const action = rule.action === 'check' ? 'check' : 'accept';
    for (const d of strings(rule.dst)) {
      for (const user of users) {
        const covered = sshTests.some((t) => {
          if (!strings(t.dst).includes(d) || !speaksFor(t.src, sources)) return false;
          const listed = strings(t[action]);
          // An autogroup such as autogroup:nonroot is covered by any concrete non-root user.
          return user.startsWith('autogroup:')
            ? listed.some((u) => u !== 'root' && !u.startsWith('autogroup:'))
            : listed.includes(user);
        });
        if (!covered) {
          fail(
            'untested-ssh',
            `ssh rule ${index} lets ${user} into ${d}, but no sshTests entry from its sources lists that user under "${action}"`,
          );
        }
      }
    }
    if (sources.includes('*')) {
      fail('star-source', `ssh rule ${index} lets * log in; name the sources`);
    }
    if (users.includes('root') && rule.action !== 'check') {
      fail(
        'root-not-check',
        `ssh rule ${index} lets root in with "${String(rule.action)}"; use "check"`,
      );
    }
    if (sources.includes('autogroup:tagged')) {
      fail('tagged-source', `ssh rule ${index} lets every tagged device in; name the tags`);
    }
    const ciSource = sources.filter((s) => CI_TAG.test(s));
    if (ciSource.length > 0 && users.includes('root')) {
      fail('ci-wide', `ssh rule ${index} lets ${ciSource.join(', ')} log in as root`);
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
