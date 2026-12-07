#!/usr/bin/env node
// Checks Podman Quadlet units (.container, .pod, .volume, .network), each with its drop-ins
// (<unit>.d/*.conf), against the production rules: image pinned by digest, no auto-update, no
// port on all interfaces, no host network, a health check gated with Notify=healthy, an [Install]
// section, no secret in Environment= or in a URL, no User= in [Service], and no unit made by
// `podman generate systemd`.
// Usage: node check-quadlet.mjs <file-or-folder>... [--json]
// Exit codes: 0 pass, 1 a unit fails a rule, 2 usage error, unreadable path or no unit found.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { codeBlocks } from './fences.mjs';

/** File extensions this checker reads. A `.service` file is read only to catch generated units. */
export const UNIT_EXTENSIONS = ['.container', '.pod', '.volume', '.network', '.service'];

/** Section each Quadlet kind must have. */
const KIND_SECTION = {
  '.container': 'Container',
  '.pod': 'Pod',
  '.volume': 'Volume',
  '.network': 'Network',
};

/** A URL that carries a password: scheme://user:password@host, with or without a user. */
const URL_PASSWORD = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:[^\s/@]+@/i;

/** Names in an Environment= key that mean the value is a secret. */
const SECRET_NAME = /(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)/i;

/**
 * @typedef {object} Finding
 * @property {string} file The unit file.
 * @property {string} code Stable code for the rule.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Unit
 * @property {Map<string, Array<{ key: string, value: string }>>} sections Entries per section.
 * @property {string[]} comments Comment lines.
 */

/**
 * Parses a systemd-style unit file, joining lines that end in a backslash.
 * @param {string} text The file's text.
 * @returns {Unit} Sections with their entries, and the comment lines.
 */
export function parseUnit(text) {
  /** @type {Unit} */
  const unit = { sections: new Map(), comments: [] };
  let current = '';
  // Comment lines are dropped first: a backslash at the end of a comment continues nothing, and a
  // comment inside a continued value does not end it.
  /** @type {string[]} */
  const lines = [];
  /** @type {string | null} */
  let pending = null;
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('#') || trimmed.startsWith(';')) {
      unit.comments.push(trimmed);
      continue;
    }
    const continues = /\\$/.test(raw);
    const part = continues ? raw.replace(/\\$/, '') : raw;
    pending = pending === null ? part : `${pending} ${part.trim()}`;
    if (!continues) {
      lines.push(pending);
      pending = null;
    }
  }
  if (pending !== null) lines.push(pending);
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '') continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header !== null) {
      current = header[1];
      if (!unit.sections.has(current)) unit.sections.set(current, []);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const entries = unit.sections.get(current) ?? [];
    entries.push({ key: line.slice(0, eq).trim(), value: line.slice(eq + 1).trim() });
    unit.sections.set(current, entries);
  }
  return unit;
}

/**
 * Returns every value of a key in a section.
 * @param {Unit} unit The parsed unit.
 * @param {string} section Section name.
 * @param {string} key Key name.
 * @returns {string[]} Values in file order.
 */
function values(unit, section, key) {
  return (unit.sections.get(section) ?? []).filter((e) => e.key === key).map((e) => e.value);
}

/** Network modes that are not a network of their own; every one of them fails. */
const NETWORK_MODES = new Set([
  'host',
  'ns',
  'container',
  'private',
  'bridge',
  'slirp4netns',
  'pasta',
]);

/**
 * Tells whether a Network= value is on the allowlist: `none`, a `<name>.network` unit, or a named
 * network. Options after the first `:` are kept with the network.
 * @param {string} value The value after `Network=`.
 * @returns {boolean} True when allowed.
 */
export function networkAllowed(value) {
  const name = value.split(':')[0];
  if (name === 'none') return true;
  if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) return false;
  return name.endsWith('.network') || !NETWORK_MODES.has(name);
}

/** PodmanArgs= options that are allowed, all taking a value except --init. */
const SAFE_PODMAN_ARGS = new Set([
  '--init',
  '--log-driver',
  '--log-opt',
  '--stop-signal',
  '--stop-timeout',
  '--tz',
  '--umask',
  '--shm-size',
  '--ulimit',
]);

/**
 * Checks a PodmanArgs= value against the allowlist. Ports, networks and every option not on the
 * list fail, in any spelling.
 * @param {string} value The value after `PodmanArgs=`.
 * @returns {string[]} One problem per option that is not allowed.
 */
export function podmanArgsProblems(value) {
  const words = splitWords(value);
  /** @type {string[]} */
  const problems = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const flag = word.startsWith('--') ? word.split('=')[0] : word;
    if (!SAFE_PODMAN_ARGS.has(flag)) {
      problems.push(`PodmanArgs=${value}: ${word} is not on the allowed list; use a Quadlet key`);
      if (word.startsWith('-') && !word.includes('=') && !(words[i + 1] ?? '-').startsWith('-'))
        i += 1;
      continue;
    }
    if (flag !== '--init' && !word.includes('=')) i += 1;
  }
  return problems;
}

/**
 * Splits a value into words as systemd does, honouring double and single quotes.
 * @param {string} value A unit value.
 * @returns {string[]} The words, quotes removed.
 */
export function splitWords(value) {
  /** @type {string[]} */
  const words = [];
  let word = '';
  /** @type {string | null} */
  let quote = null;
  let started = false;
  for (const ch of value) {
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
 * Splits a systemd Environment= value into KEY=VALUE assignments, honouring double and single
 * quotes. Words without `=` are not assignments and are left out.
 * @param {string} value The value after `Environment=`.
 * @returns {Array<{ name: string, value: string }>} The assignments.
 */
export function parseEnvironment(value) {
  return splitWords(value)
    .filter((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
    .map((w) => ({ name: w.slice(0, w.indexOf('=')), value: w.slice(w.indexOf('=') + 1) }));
}

/**
 * Lists the drop-in folders for a unit, most general first, as Quadlet reads them: `<type>.d/`
 * (for example `container.d/`), then each dash prefix of the name (`foo-.container.d/` for
 * `foo-bar.container`), then `<name>.<type>.d/`.
 * @param {string} file The unit file.
 * @returns {string[]} Folder paths, existing or not.
 */
export function dropInDirs(file) {
  const folder = dirname(file);
  const unit = basename(file);
  const ext = extname(unit);
  const stem = unit.slice(0, -ext.length);
  const parts = stem.split('-');
  const prefixes = parts.slice(0, -1).map((_, i) => `${parts.slice(0, i + 1).join('-')}-${ext}.d`);
  return [`${ext.slice(1)}.d`, ...prefixes, `${unit}.d`].map((d) => join(folder, d));
}

/**
 * Reads a unit and appends its drop-ins, as systemd does: every `.conf` file in its drop-in
 * folders, a more specific folder replacing a same-named file, applied in file-name order.
 * @param {string} file The unit file.
 * @returns {string} The unit text followed by each drop-in's text.
 */
export function readWithDropIns(file) {
  let text = readFileSync(file, 'utf8');
  /** @type {Map<string, string>} */
  const confs = new Map();
  for (const dir of dropInDirs(file)) {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.conf'))) {
      confs.set(name, join(dir, name));
    }
  }
  for (const name of [...confs.keys()].sort()) {
    text += `\n${readFileSync(/** @type {string} */ (confs.get(name)), 'utf8')}`;
  }
  return text;
}

/** Tailscale's IPv4 range, 100.64.0.0/10. */
const TAILNET = /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/;

/**
 * Tells whether a PublishPort= value binds only loopback or a tailnet address. No address, a
 * wildcard such as `0.0.0.0` or `[::]`, any other address and every IPv6 form fail.
 * @param {string} value The value, such as `127.0.0.1:8080:8080`.
 * @returns {boolean} True for `127.0.0.1` or an address in 100.64.0.0/10.
 */
export function publishAllowed(value) {
  const spec = value.replace(/\/(?:tcp|udp|sctp)$/i, '');
  if (spec.startsWith('[')) return false;
  const parts = spec.split(':');
  if (parts.length !== 3) return false;
  return parts[0] === '127.0.0.1' || TAILNET.test(parts[0]);
}

/**
 * Checks one unit's text.
 * @param {string} file The file name, used for its extension and in findings.
 * @param {string} text The file's text.
 * @returns {Finding[]} Findings; empty when the unit passes.
 */
export function checkUnit(file, text) {
  /** @type {Finding[]} */
  const findings = [];
  /**
   * Adds a finding.
   * @param {string} code Stable code.
   * @param {string} message One line for people.
   */
  const add = (code, message) => findings.push({ file, code, message });
  const ext = extname(file);
  const unit = parseUnit(text);

  if (/podman generate systemd|autogenerated by Podman/i.test(text)) {
    add('generated-unit', 'made by `podman generate systemd`; write a Quadlet unit instead');
  }
  if (ext === '.service') return findings;

  const section = KIND_SECTION[/** @type {keyof typeof KIND_SECTION} */ (ext)];
  if (!unit.sections.has(section)) {
    add('section-missing', `a ${ext} unit needs a [${section}] section`);
    return findings;
  }
  for (const key of ['User', 'Group', 'DynamicUser']) {
    if (values(unit, 'Service', key).length > 0) {
      add(
        'service-user',
        `${key}= in [Service] does not make a unit rootless; use the user's search path`,
      );
    }
  }
  const kind = section;
  for (const [name, entries] of unit.sections) {
    for (const entry of entries) {
      if (URL_PASSWORD.test(entry.value)) {
        add(
          'password-in-url',
          `${entry.key}= in [${name}] holds a URL with a password; use a secret`,
        );
      }
    }
  }
  for (const network of values(unit, kind, 'Network')) {
    if (!networkAllowed(network)) {
      add(
        'network-not-allowed',
        `Network=${network}: only none, a <name>.network unit or a named network are allowed`,
      );
    }
  }
  for (const args of values(unit, kind, 'PodmanArgs')) {
    for (const problem of podmanArgsProblems(args)) add('podman-args-not-allowed', problem);
  }
  for (const port of values(unit, kind, 'PublishPort')) {
    if (!publishAllowed(port)) {
      add(
        'port-not-allowed',
        `PublishPort=${port}: bind 127.0.0.1 or the host's tailnet address (100.64.0.0/10) only`,
      );
    }
  }
  if (ext !== '.container') return findings;

  const images = values(unit, 'Container', 'Image');
  if (images.length === 0) add('image-missing', 'no Image= in [Container]');
  for (const image of images) {
    if (!/@sha256:[0-9a-f]{64}$/.test(image)) {
      add('image-not-pinned', `Image=${image} is not pinned by a full sha256 digest`);
    }
  }
  const autoUpdateLabel = [
    ...values(unit, 'Container', 'Label'),
    ...values(unit, 'Container', 'PodmanArgs'),
  ].some((v) => /io\.containers\.autoupdate/i.test(v));
  if (values(unit, 'Container', 'AutoUpdate').length > 0 || autoUpdateLabel) {
    add(
      'auto-update-on',
      'AutoUpdate= or the io.containers.autoupdate label is set; production pins a digest and leaves auto-update off',
    );
  }
  const oneshot = values(unit, 'Service', 'Type').includes('oneshot');
  const health = values(unit, 'Container', 'HealthCmd').filter((v) => v !== '' && v !== 'none');
  const notify = values(unit, 'Container', 'Notify');
  if (!oneshot && health.length === 0)
    add('health-missing', 'no HealthCmd= that tests the service');
  if (!oneshot && !notify.includes('healthy')) {
    add('not-health-gated', 'set Notify=healthy so systemd waits for the health check');
  }
  if (notify.includes('healthy') && health.length === 0) {
    add('notify-without-health', 'Notify=healthy needs a HealthCmd=');
  }
  if (
    values(unit, 'Install', 'WantedBy').length === 0 &&
    values(unit, 'Install', 'RequiredBy').length === 0
  ) {
    add(
      'install-missing',
      'no [Install] WantedBy=; Quadlet services are enabled there, not with systemctl enable',
    );
  }
  for (const env of values(unit, 'Container', 'Environment')) {
    for (const { name } of parseEnvironment(env)) {
      if (SECRET_NAME.test(name) && !/_(?:FILE|PATH)$/i.test(name)) {
        add('secret-in-environment', `Environment= sets ${name}; use Secret=<name>,type=mount`);
      }
    }
  }
  return findings;
}

/**
 * Checks the units written out in a Markdown file: each fenced block whose first line is a comment
 * naming the unit file, such as `# api.container`.
 * @param {string} file The Markdown file, used in findings.
 * @param {string} text Its text.
 * @returns {Finding[]} Findings for every unit block.
 */
export function checkMarkdown(file, text) {
  return codeBlocks(text).flatMap((block) => {
    const name = /^#\s*(\S+\.(?:container|pod|volume|network))\b/.exec(block.body.trim())?.[1];
    return name === undefined ? [] : checkUnit(`${file}#${name}`, block.body);
  });
}

/**
 * Lists the unit files under the given paths.
 * @param {string[]} paths Files or folders.
 * @returns {string[]} Unit files, sorted.
 */
export function listUnits(paths) {
  /** @type {string[]} */
  const files = [];
  for (const path of paths) {
    if (statSync(path).isDirectory()) {
      for (const entry of readdirSync(path, { recursive: true, encoding: 'utf8' })) {
        const full = join(path, entry);
        if (UNIT_EXTENSIONS.includes(extname(entry)) && statSync(full).isFile()) files.push(full);
      }
    } else {
      files.push(path);
    }
  }
  return files.sort();
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const paths = argv.filter((arg) => arg !== '--json');
  if (paths.length === 0) {
    process.stderr.write('usage: check-quadlet.mjs <file-or-folder>... [--json]\n');
    return 2;
  }
  /** @type {string[]} */
  let files;
  try {
    files = listUnits(paths);
  } catch (error) {
    process.stderr.write(
      `cannot read: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  if (files.length === 0) {
    process.stderr.write('no .container, .pod, .volume, .network or .service file found\n');
    return 2;
  }
  /** @type {Finding[]} */
  const findings = [];
  for (const file of files) {
    if (extname(file) === '.md') findings.push(...checkMarkdown(file, readFileSync(file, 'utf8')));
    else findings.push(...checkUnit(file, readWithDropIns(file)));
  }
  const ok = findings.length === 0;
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok, files, findings })}\n`);
  } else if (ok) {
    process.stdout.write(`PASS ${files.length} unit(s)\n`);
  } else {
    for (const f of findings) process.stdout.write(`FAIL ${f.file} ${f.code}: ${f.message}\n`);
  }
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
