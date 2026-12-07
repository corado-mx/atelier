#!/usr/bin/env node
// Checks GitHub Actions workflows and composite actions against the corado-mx rules that
// actionlint and zizmor do not enforce: who owns each `uses:`, a full commit SHA with a version
// comment, a top-level `permissions: {}`, `persist-credentials: false` on every checkout, a
// checksum check on every downloaded binary, no download piped to a shell, the aggregate gate job,
// secrets only in jobs with an environment, image digests with tags, gitleaks scoped to HEAD, and a
// `name:` on every step.
// Usage: node check-workflows.mjs [<file-or-folder>...] [--allow-owner <owner>]... [--gate <job>] [--json]
//   With no path it reads `.github`. A folder yields its `workflows/*.yml` files and every
//   `action.yml`; a file is always read.
// Exit codes: 0 every check passes, 1 at least one failure or nothing to check, 2 usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Owners whose actions the organization allows by default. */
export const DEFAULT_OWNERS = ['actions', 'github', 'corado-mx'];

/** Rule codes and the rule each one enforces. */
export const RULES = {
  'parse-error':
    'The file reads as a workflow or an action, with no anchors, aliases, tags or multi-line flow collections',
  'uses-owner': 'A `uses:` names a GitHub-owned action, an allowed owner or a local path',
  'uses-unpinned': 'A remote `uses:`, reusable workflows too, is pinned to a full 40-character SHA',
  'uses-version-comment': 'A SHA pin has a `# vX.Y.Z` comment so people and Renovate can read it',
  'permissions-missing': 'A workflow sets `permissions:` at the top',
  'permissions-not-empty': 'The top-level `permissions:` is `{}`; jobs grant what they need',
  'permissions-broad': 'No job asks for `write-all` or `read-all`',
  'checkout-credentials': 'Every checkout sets `persist-credentials: false`',
  'step-unnamed': 'Every step has a `name:`, so logs and reviews can tell the steps apart',
  'download-unverified':
    'A downloaded file is checked with `sha256sum -c` against a committed SHA-256 before it is unpacked or run',
  'pipe-to-shell': 'Nothing downloaded is run by a shell through a pipe or a substitution',
  'gate-missing': 'A pull request workflow with several jobs has one aggregate gate job',
  'gate-not-cancelled': 'The gate job runs with `if: ${{ !cancelled() }}`',
  'gate-needs': 'The gate job needs every other job in the workflow',
  'gate-ignores-results':
    'The gate job fails unless every needed job succeeded, reading `toJSON(needs)` or `needs.*.result`',
  'secrets-outside-env':
    'A secret other than GITHUB_TOKEN is read only in a job with an environment',
  'image-unpinned': 'A container image is pinned by `@sha256:` digest',
  'image-no-tag': 'A pinned image keeps its tag (`name:tag@sha256:...`) so Renovate can update it',
  'gitleaks-scope': 'gitleaks scans only history reachable from HEAD (`--log-opts=HEAD`)',
};

/**
 * @typedef {object} Scalar
 * @property {'scalar'} kind Node kind.
 * @property {number} line One-based line number.
 * @property {string | null} value The text, or null for an empty value.
 * @property {string} comment Text after `#` on the value's line, without the `#`.
 */

/**
 * @typedef {object} Entry
 * @property {string} key The key text.
 * @property {number} line One-based line of the key.
 * @property {YamlNode} value The value node.
 */

/**
 * @typedef {object} YamlMap
 * @property {'map'} kind Node kind.
 * @property {number} line One-based line number.
 * @property {Map<string, Entry>} entries Entries by key, in file order.
 */

/**
 * @typedef {object} YamlSeq
 * @property {'seq'} kind Node kind.
 * @property {number} line One-based line number.
 * @property {YamlNode[]} items Items in file order.
 */

/** @typedef {Scalar | YamlMap | YamlSeq} YamlNode */

/**
 * @typedef {object} Failure
 * @property {string} code Rule code from RULES.
 * @property {string} file Path as given or found.
 * @property {number} line One-based line, or 0 when the whole file is meant.
 * @property {string} message One line for people.
 */

/**
 * Splits a value from a trailing comment, ignoring `#` inside quotes or not after a space.
 * @param {string} text Text after the key or dash.
 * @returns {{ value: string, comment: string }} Value and comment, both trimmed.
 */
export function splitComment(text) {
  /** @type {string | null} */
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if ((ch === '"' || ch === "'") && text.slice(0, i).trim() === '') quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1] ?? ''))) {
      return { value: text.slice(0, i).trim(), comment: text.slice(i + 1).trim() };
    }
  }
  return { value: text.trim(), comment: '' };
}

/**
 * Removes the quotes around a one-line YAML scalar.
 * @param {string} text Scalar text.
 * @returns {string} Unquoted text.
 */
function unquote(text) {
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    return text.slice(1, -1).replace(/\\(["\\/])/g, '$1');
  }
  return text;
}

/**
 * Splits flow-collection text on commas outside brackets and quotes.
 * @param {string} text Text between the outer brackets.
 * @returns {string[]} Parts, trimmed, empty parts dropped.
 */
function splitFlow(text) {
  /** @type {string[]} */
  const parts = [];
  let depth = 0;
  /** @type {string | null} */
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') depth += 1;
    else if (ch === ']' || ch === '}') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter((part) => part !== '');
}

/**
 * Reads a one-line value: a flow map, a flow sequence or a scalar.
 * @param {string} text Value text without its comment.
 * @param {string} comment The line's comment.
 * @param {number} line One-based line number.
 * @returns {YamlNode} The node.
 */
function parseInline(text, comment, line) {
  if (text.startsWith('{') && text.endsWith('}')) {
    /** @type {Map<string, Entry>} */
    const entries = new Map();
    for (const part of splitFlow(text.slice(1, -1))) {
      const at = part.search(/:(\s|$)/);
      if (at === -1) continue;
      const key = unquote(part.slice(0, at).trim());
      entries.set(key, { key, line, value: parseInline(part.slice(at + 1).trim(), '', line) });
    }
    return { kind: 'map', line, entries };
  }
  if (text.startsWith('[') && text.endsWith(']')) {
    return {
      kind: 'seq',
      line,
      items: splitFlow(text.slice(1, -1)).map((part) => parseInline(part, '', line)),
    };
  }
  return { kind: 'scalar', line, value: text === '' ? null : unquote(text), comment };
}

/** YAML this reader does not follow; the file fails with `parse-error` instead of passing unread. */
export class UnsupportedYaml extends Error {
  /**
   * Builds a parse error for YAML this reader does not support.
   * @param {number} line One-based line number.
   * @param {string} message What is not supported.
   */
  constructor(line, message) {
    super(message);
    /** One-based line number. */
    this.line = line;
  }
}

/**
 * Tells whether a flow collection closes on the same line.
 * @param {string} text Value text that starts with `[` or `{`.
 * @returns {boolean} True when every bracket outside quotes is closed.
 */
function flowClosed(text) {
  let depth = 0;
  /** @type {string | null} */
  let quote = null;
  for (const ch of text) {
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') depth += 1;
    else if (ch === ']' || ch === '}') depth -= 1;
  }
  return depth === 0;
}

/**
 * Parses the block-style YAML that workflows use: maps, sequences, block and flow scalars, and
 * one-line flow collections.
 * @param {string} text File contents.
 * @returns {YamlNode | null} The root node, or null for an empty file.
 * @throws {UnsupportedYaml} On anchors, aliases, tags, multi-line flow collections and lines that
 *   are neither a key nor a sequence item, so no step is skipped unread.
 */
export function parseYaml(text) {
  const lines = text.split(/\r?\n/);
  let i = 0;

  /** Moves past blank and comment-only lines. */
  const skip = () => {
    while (i < lines.length && /^\s*(#.*)?$/.test(lines[i] ?? '')) i += 1;
  };
  /**
   * Measures a line's indent.
   * @param {string} l A line.
   * @returns {number} Its indent.
   */
  const indentOf = (l) => (l.match(/^ */)?.[0] ?? '').length;
  /**
   * Tells whether a line starts a sequence item.
   * @param {string} content Line text after the indent.
   * @returns {boolean} Whether it starts a sequence item.
   */
  const isDash = (content) => content === '-' || content.startsWith('- ');

  /**
   * Reads a block scalar body that follows a `|` or `>` header.
   * @param {number} parentIndent Indent of the key or dash that owns it.
   * @param {string} header The header, such as `|`, `>-` or `|+`.
   * @returns {string} The scalar text.
   */
  const blockScalar = (parentIndent, header) => {
    /** @type {string[]} */
    const body = [];
    let bodyIndent = -1;
    while (i < lines.length) {
      const l = lines[i] ?? '';
      if (l.trim() === '') {
        body.push('');
        i += 1;
        continue;
      }
      const ind = indentOf(l);
      if (ind <= parentIndent) break;
      if (bodyIndent === -1) bodyIndent = ind;
      body.push(l.slice(Math.min(ind, bodyIndent)));
      i += 1;
    }
    while (body.length > 0 && body[body.length - 1] === '') body.pop();
    return header.startsWith('>') ? body.join(' ') : body.join('\n');
  };

  /**
   * Reads a value given after a key or a dash, with any block or continuation lines below it.
   * @param {string} rest Text after `key:` or `- `.
   * @param {number} ownerIndent Indent of the key or dash.
   * @param {number} line One-based line number.
   * @returns {YamlNode} The value node.
   */
  const valueAfter = (rest, ownerIndent, line) => {
    const { value, comment } = splitComment(rest);
    if (/^[&*!]/.test(value)) {
      throw new UnsupportedYaml(line, 'anchors, aliases and tags are not read; write the YAML out');
    }
    if (/^[[{]/.test(value) && !flowClosed(value)) {
      throw new UnsupportedYaml(line, 'a flow collection must close on its own line');
    }
    if (/^[|>][-+0-9]*$/.test(value)) {
      return { kind: 'scalar', line, value: blockScalar(ownerIndent, value), comment };
    }
    if (value === '') {
      skip();
      const next = lines[i];
      if (next !== undefined) {
        const ind = indentOf(next);
        if (ind > ownerIndent || (ind === ownerIndent && isDash(next.slice(ind)))) {
          const child = parseBlock(ind);
          if (child !== null) return child;
        }
      }
      return { kind: 'scalar', line, value: null, comment };
    }
    let text = value;
    // Plain or quoted scalars may continue on more-indented lines.
    while (i < lines.length) {
      const l = lines[i] ?? '';
      if (l.trim() === '' || indentOf(l) <= ownerIndent) break;
      if (/^\s*#/.test(l)) break;
      text += ` ${l.trim()}`;
      i += 1;
    }
    return parseInline(text, comment, line);
  };

  /**
   * Reads a block sequence whose dashes sit at the given indent.
   * @param {number} indent Column of the dashes.
   * @returns {YamlSeq} The sequence.
   */
  const parseSeq = (indent) => {
    /** @type {YamlSeq} */
    const seq = { kind: 'seq', line: i + 1, items: [] };
    for (;;) {
      skip();
      const l = lines[i];
      if (l === undefined || indentOf(l) !== indent || !isDash(l.slice(indent))) break;
      const line = i + 1;
      const after = l.slice(indent + 1);
      const gap = (after.match(/^ */)?.[0] ?? '').length;
      const content = after.slice(gap);
      if (/^[&*!]/.test(content)) {
        throw new UnsupportedYaml(
          line,
          'anchors, aliases and tags are not read; write the YAML out',
        );
      }
      if (content !== '' && !content.startsWith('#') && keyMatch(content) !== null) {
        // A map that starts on the dash line: re-read the line as a key at the content column.
        lines[i] = ' '.repeat(indent + 1 + gap) + content;
        seq.items.push(parseMap(indent + 1 + gap));
      } else {
        i += 1;
        seq.items.push(valueAfter(content, indent, line));
      }
    }
    return seq;
  };

  /**
   * Reads a block map whose keys sit at the given indent.
   * @param {number} indent Column of the keys.
   * @returns {YamlMap} The map.
   */
  const parseMap = (indent) => {
    /** @type {YamlMap} */
    const map = { kind: 'map', line: i + 1, entries: new Map() };
    for (;;) {
      skip();
      const l = lines[i];
      if (l === undefined || indentOf(l) !== indent || isDash(l.slice(indent))) break;
      const match = /^[&*!]/.test(l.slice(indent)) ? null : keyMatch(l.slice(indent));
      if (match === null) {
        throw new UnsupportedYaml(i + 1, 'not a `key: value` line, a sequence item or a comment');
      }
      const line = i + 1;
      i += 1;
      map.entries.set(match.key, {
        key: match.key,
        line,
        value: valueAfter(match.rest, indent, line),
      });
    }
    return map;
  };

  /**
   * Reads the map or sequence that starts at the given indent.
   * @param {number} indent Column of the first key or dash.
   * @returns {YamlNode | null} The node, or null when nothing starts there.
   */
  const parseBlock = (indent) => {
    skip();
    const l = lines[i];
    if (l === undefined || indentOf(l) !== indent) return null;
    return isDash(l.slice(indent)) ? parseSeq(indent) : parseMap(indent);
  };

  skip();
  const first = lines[i];
  if (first === undefined) return null;
  return parseBlock(indentOf(first));
}

/**
 * Splits `key: rest` when the text is a map entry.
 * @param {string} content Line text after the indent.
 * @returns {{ key: string, rest: string } | null} Key and the text after the colon.
 */
function keyMatch(content) {
  const match = content.match(
    /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"[{][^#]*?)\s*:(?:\s+(.*))?$/,
  );
  if (match === null) return null;
  return { key: unquote(match[1] ?? ''), rest: match[2] ?? '' };
}

/**
 * Looks up one key of a map node.
 * @param {YamlNode | undefined | null} node A node.
 * @param {string} key A key.
 * @returns {Entry | undefined} The entry when the node is a map that has the key.
 */
function entry(node, key) {
  return node?.kind === 'map' ? node.entries.get(key) : undefined;
}

/**
 * Reads the text of a scalar node.
 * @param {YamlNode | undefined | null} node A node.
 * @returns {string | null} Scalar text, or null for anything else.
 */
function text(node) {
  return node?.kind === 'scalar' ? node.value : null;
}

/**
 * Collects every scalar below a node.
 * @param {YamlNode | undefined | null} node A node.
 * @returns {Scalar[]} Scalars in file order, map keys excluded.
 */
function scalars(node) {
  if (node === undefined || node === null) return [];
  if (node.kind === 'scalar') return [node];
  if (node.kind === 'seq') return node.items.flatMap(scalars);
  return [...node.entries.values()].flatMap((e) => scalars(e.value));
}

/**
 * Reads the items of a sequence node.
 * @param {YamlNode | undefined | null} node A node.
 * @returns {YamlNode[]} Items of a sequence, or none.
 */
function items(node) {
  return node?.kind === 'seq' ? node.items : [];
}

/**
 * Lists the steps of a workflow job or a composite action, with their owner.
 * @param {YamlMap} root Parsed file.
 * @returns {{ step: YamlNode, job: string }[]} Steps; `job` is "" in an action.
 */
function stepsOf(root) {
  const jobs = entry(root, 'jobs')?.value;
  if (jobs?.kind === 'map') {
    return [...jobs.entries.values()].flatMap((job) =>
      items(entry(job.value, 'steps')?.value).map((step) => ({ step, job: job.key })),
    );
  }
  return items(entry(entry(root, 'runs')?.value, 'steps')?.value).map((step) => ({
    step,
    job: '',
  }));
}

/**
 * Checks one `uses:` value.
 * @param {Scalar} uses The `uses:` scalar.
 * @param {string[]} owners Allowed owners.
 * @returns {{ code: string, message: string }[]} Problems.
 */
export function checkUses(uses, owners) {
  const ref = uses.value ?? '';
  if (ref.startsWith('./') || ref.startsWith('$/') || ref.includes('${{')) return [];
  if (ref.startsWith('docker://')) return checkImage(ref.slice('docker://'.length));
  const at = ref.lastIndexOf('@');
  const name = at === -1 ? ref : ref.slice(0, at);
  const version = at === -1 ? '' : ref.slice(at + 1);
  const owner = name.split('/')[0] ?? '';
  /** @type {{ code: string, message: string }[]} */
  const problems = [];
  if (!owners.includes(owner.toLowerCase())) {
    problems.push({
      code: 'uses-owner',
      message: `${name} is not owned by ${owners.join(', ')}; the org policy refuses the run. Install the tool from its release binary instead`,
    });
  }
  if (!/^[0-9a-f]{40}$/.test(version)) {
    problems.push({
      code: 'uses-unpinned',
      message: `${ref} is not pinned to a full commit SHA`,
    });
  } else if (!/^v?\d+(\.\d+)*\b/.test(uses.comment)) {
    problems.push({
      code: 'uses-version-comment',
      message: `${name} has no "# vX.Y.Z" comment after its SHA`,
    });
  }
  return problems;
}

/**
 * Checks one container image reference.
 * @param {string} image Image reference.
 * @returns {{ code: string, message: string }[]} Problems.
 */
export function checkImage(image) {
  if (image.includes('${{')) return [];
  const digest = image.match(/@sha256:[0-9a-f]{64}$/);
  if (digest === null) {
    return [{ code: 'image-unpinned', message: `${image} has no @sha256: digest` }];
  }
  const name = image.slice(0, digest.index);
  if (!/:[^/]+$/.test(name)) {
    return [
      {
        code: 'image-no-tag',
        message: `${image} has a digest but no tag; write name:tag@sha256:... so Renovate can follow it`,
      },
    ];
  }
  return [];
}

/** An optional `sudo` with its flags, such as `sudo -E `. */
const SUDO = String.raw`(?:sudo(?:\s+-\S+)*\s+)?`;

/** A shell, `source`, `eval` or an interpreter that runs what it is given. */
const SHELL = String.raw`(?:\S*/)?(?:(?:ba|z|da|k|fi)?sh|source|eval|python[\d.]*|node|perl|ruby|pwsh|php|bun|deno)`;

/** Ways a download reaches a shell: a pipe, process substitution or command substitution. */
const PIPE_TO_SHELL = [
  new RegExp(String.raw`\b(?:curl|wget)\b[^\n]*\|\s*${SUDO}${SHELL}\b`),
  new RegExp(String.raw`\b${SHELL}\s+(?:-\S+\s+)*<\(\s*${SUDO}(?:curl|wget)\b`),
  new RegExp(String.raw`\b${SHELL}\s+(?:-\S+\s+)*["']?\$\(\s*${SUDO}(?:curl|wget)\b`),
  /(?:^|[\s;&|(])\.\s+<\(\s*(?:sudo(?:\s+-\S+)*\s+)?(?:curl|wget)\b/,
];

/** A download piped straight into an unpacker, so its bytes are never checked. */
const PIPE_TO_UNPACK = new RegExp(
  String.raw`\b(?:curl|wget)\b[^\n]*\|\s*${SUDO}(?:tar|unzip|gunzip|bsdtar|7z)\b`,
);

/** A command that unpacks, installs, marks executable or runs a file named on its line. */
const USES_FILE =
  /\b(?:tar|unzip|gunzip|bsdtar|7z|chmod|install|dpkg|rpm|apt|apt-get|sh|bash|zsh|source|python3?|node|exec)\b/;

/** A checksum check against a known value. */
const CHECKSUM =
  /\bsha256sum\b[^|\n]*\s(?:-c|--check)\b|\bshasum\s+-a\s*256\b[^|\n]*\s(?:-c|--check)\b/;

/**
 * Normalizes shell text so `"${x}"`, `"$x"` and `$x` compare equal.
 * @param {string} value Shell text.
 * @returns {string} Text without quotes or variable braces.
 */
function plain(value) {
  return value.replace(/\$\{(\w+)\}/g, '$$$1').replace(/["']/g, '');
}

/**
 * Finds the file a curl or wget line writes, if any.
 * @param {string} line One command line, continuations joined.
 * @returns {string | null} The target, "" when it cannot be named, or null for no file.
 */
export function downloadTarget(line) {
  const url = line.match(/https?:\/\/[^\s"')]+/)?.[0] ?? '';
  const urlName = plain(url.split('/').pop() ?? '');
  if (/\bwget\b/.test(line)) {
    const out = line.match(/\s(?:-O\s*|--output-document[= ])(\S+)/)?.[1];
    if (out === undefined) return urlName;
    return out === '-' ? null : plain(out);
  }
  const out =
    line.match(/\s-[A-Za-z]*o\s*(\S+)/)?.[1] ??
    line.match(/\s--output[= ](\S+)/)?.[1] ??
    line.match(/(?:^|\s)>\s*(\S+)/)?.[1];
  if (out !== undefined) return plain(out);
  if (/\s-[A-Za-z]*O\b|\s--remote-name\b/.test(line)) return urlName;
  return null;
}

/**
 * Finds where a script first unpacks, installs, marks executable or runs a downloaded file.
 * @param {string[]} later Normalized commands after the download.
 * @param {string} target Normalized target; "" when unknown.
 * @returns {number} Index into `later`, 0 when the target is unknown, or -1 when never used.
 */
function firstUse(later, target) {
  if (target === '') return 0;
  if (target === '/dev/null') return -1;
  return later.findIndex(
    (line) =>
      line.includes(target) &&
      !CHECKSUM.test(line) &&
      (USES_FILE.test(line) || line.trimStart().startsWith(target) || line.includes(`./${target}`)),
  );
}

/**
 * Tells whether a command checks a downloaded file against a committed hash and stops on a
 * mismatch: `sha256sum -c` naming the file and a *_SHA256 value or a literal hash, with no `||`.
 * @param {string} line A normalized command.
 * @param {string} target Normalized target; "" when unknown.
 * @returns {boolean} True for a real check.
 */
function verifies(line, target) {
  return (
    CHECKSUM.test(line) &&
    (target === '' || line.includes(target)) &&
    /_SHA256\b|\b[0-9a-f]{64}\b/.test(line) &&
    !/\|\|/.test(line)
  );
}

/**
 * Checks one step's `run:` script.
 * @param {Scalar} run The `run:` scalar.
 * @param {string} envText Every `env:` value and key visible to the step, joined.
 * @returns {{ code: string, message: string }[]} Problems.
 */
export function checkRun(run, envText) {
  const script = (run.value ?? '').replace(/\\\n\s*/g, ' ');
  /** @type {{ code: string, message: string }[]} */
  const problems = [];
  if (PIPE_TO_SHELL.some((pattern) => pattern.test(script))) {
    problems.push({
      code: 'pipe-to-shell',
      message: 'a download is run by a shell; download it, check its SHA-256, then run it',
    });
  }
  // One command per entry, so `curl -o x URL && tar -xzf x` counts as a download, then a use.
  // `||` stays inside its command, so `sha256sum -c - || true` is seen and rejected.
  const commands = script.split(/\n|&&|;/).map(plain);
  const pinned = /_SHA256\b|\b[0-9a-f]{64}\b/.test(`${script}\n${envText}`);
  let unverified = false;
  for (const [index, command] of commands.entries()) {
    if (!/\b(?:curl|wget)\b/.test(command)) continue;
    if (PIPE_TO_UNPACK.test(command)) {
      unverified = true;
      continue;
    }
    const target = downloadTarget(command);
    if (target === null) continue;
    const later = commands.slice(index + 1);
    const use = firstUse(later, target);
    if (use === -1) continue;
    const checked = later.slice(0, use === 0 && target === '' ? later.length : use);
    if (!pinned || !checked.some((line) => verifies(line, target))) unverified = true;
  }
  if (unverified) {
    problems.push({
      code: 'download-unverified',
      message:
        'a downloaded file is unpacked or run before `sha256sum -c` checks it against a committed *_SHA256 value (no `|| true`); never pipe a download into an unpacker',
    });
  }
  if (
    /\bgitleaks["']?\s+(git|detect)\b/.test(script) &&
    !/--log-opts[= ]["']?HEAD\b/.test(script)
  ) {
    problems.push({
      code: 'gitleaks-scope',
      message: 'gitleaks scans every fetched ref; add --log-opts="HEAD"',
    });
  }
  return problems;
}

/**
 * Joins the keys and values of `env:` maps.
 * @param {(YamlNode | undefined)[]} nodes Env maps from the workflow, job and step.
 * @returns {string} One text block.
 */
function envText(nodes) {
  return nodes
    .flatMap((node) =>
      node?.kind === 'map'
        ? [...node.entries.values()].map((e) => `${e.key}=${text(e.value) ?? ''}`)
        : [],
    )
    .join('\n');
}

/**
 * Checks one parsed workflow or composite action.
 * @param {string} file Path for messages.
 * @param {YamlNode | null} root Parsed file.
 * @param {{ owners: string[], gate: string }} options Allowed owners and the gate job id.
 * @returns {Failure[]} Failures found.
 */
export function checkDocument(file, root, options) {
  /** @type {Failure[]} */
  const failures = [];
  /**
   * Records one failure.
   * @param {string} code Rule code.
   * @param {number} line Line number.
   * @param {string} message Message.
   */
  const fail = (code, line, message) => failures.push({ code, file, line, message });

  if (root?.kind !== 'map' || (!root.entries.has('jobs') && !root.entries.has('runs'))) {
    fail('parse-error', 0, 'not a workflow (no jobs:) or an action (no runs:)');
    return failures;
  }
  const isWorkflow = root.entries.has('jobs');
  const workflowEnv = entry(root, 'env')?.value;

  if (isWorkflow) {
    const permissions = entry(root, 'permissions');
    if (permissions === undefined) {
      fail('permissions-missing', 1, 'no top-level permissions; add `permissions: {}`');
    } else if (permissions.value.kind !== 'map' || permissions.value.entries.size > 0) {
      fail(
        'permissions-not-empty',
        permissions.line,
        'top-level permissions grant access to every job; set `permissions: {}` and grant per job',
      );
    }
  }

  for (const { step, job } of stepsOf(root)) {
    if (step.kind === 'map' && text(entry(step, 'name')?.value) === null) {
      fail('step-unnamed', step.line, 'step without a `name:`');
    }
    const uses = entry(step, 'uses')?.value;
    if (uses?.kind === 'scalar') {
      for (const p of checkUses(uses, options.owners)) fail(p.code, uses.line, p.message);
      if ((uses.value ?? '').startsWith('actions/checkout@')) {
        const persist = text(entry(entry(step, 'with')?.value, 'persist-credentials')?.value);
        if (persist !== 'false') {
          fail('checkout-credentials', uses.line, 'checkout without `persist-credentials: false`');
        }
      }
    }
    const run = entry(step, 'run')?.value;
    if (run?.kind === 'scalar') {
      const jobNode = job === '' ? undefined : entry(entry(root, 'jobs')?.value, job)?.value;
      const env = envText([workflowEnv, entry(jobNode, 'env')?.value, entry(step, 'env')?.value]);
      for (const p of checkRun(run, env)) fail(p.code, run.line, p.message);
    }
  }

  if (!isWorkflow) return failures;
  const jobs = entry(root, 'jobs')?.value;
  if (jobs?.kind !== 'map') return failures;

  for (const s of scalars(workflowEnv)) {
    for (const name of secretNames(s.value ?? '')) {
      fail(
        'secrets-outside-env',
        s.line,
        `workflow-level env reads secrets.${name}; every job sees it`,
      );
    }
  }

  for (const job of jobs.entries.values()) {
    const uses = entry(job.value, 'uses')?.value;
    if (uses?.kind === 'scalar') {
      for (const p of checkUses(uses, options.owners)) fail(p.code, uses.line, p.message);
    }
    const permissions = text(entry(job.value, 'permissions')?.value);
    if (permissions === 'write-all' || permissions === 'read-all') {
      fail(
        'permissions-broad',
        job.line,
        `job ${job.key} asks for ${permissions}; grant each scope it needs`,
      );
    }
    const hasEnvironment = entry(job.value, 'environment') !== undefined;
    const passed = entry(job.value, 'secrets');
    if (text(passed?.value) === 'inherit' && !hasEnvironment) {
      fail(
        'secrets-outside-env',
        passed?.line ?? job.line,
        `job ${job.key} passes every secret to a reusable workflow with \`secrets: inherit\`; pass only what it needs from a job with an environment`,
      );
    }
    if (!hasEnvironment) {
      for (const s of scalars(job.value)) {
        for (const name of secretNames(s.value ?? '')) {
          fail(
            'secrets-outside-env',
            s.line,
            `job ${job.key} reads secrets.${name} without an environment with required reviewers`,
          );
        }
      }
    }
    const container = entry(job.value, 'container')?.value;
    const images = [text(container) ?? text(entry(container, 'image')?.value)];
    const services = entry(job.value, 'services')?.value;
    if (services?.kind === 'map') {
      for (const service of services.entries.values()) {
        images.push(text(service.value) ?? text(entry(service.value, 'image')?.value));
      }
    }
    for (const image of images) {
      if (image === null) continue;
      for (const p of checkImage(image)) fail(p.code, job.line, p.message);
    }
  }

  const gate = jobs.entries.get(options.gate);
  const others = [...jobs.entries.keys()].filter((key) => key !== options.gate);
  const on = entry(root, 'on')?.value ?? entry(root, 'true')?.value;
  const events =
    on?.kind === 'map'
      ? [...on.entries.keys()]
      : on?.kind === 'seq'
        ? on.items.map((n) => text(n) ?? '')
        : [text(on) ?? ''];
  const onPullRequest = events.some((e) => e === 'pull_request' || e === 'pull_request_target');
  if (gate === undefined) {
    if (onPullRequest && others.length >= 2) {
      fail(
        'gate-missing',
        entry(root, 'jobs')?.line ?? 0,
        `no "${options.gate}" job that needs every job; branch protection can then require only some of them`,
      );
    }
    return failures;
  }
  // Only an aggregate gate: a pull request workflow where the gate has other jobs to wait for.
  if (!onPullRequest || others.length === 0) return failures;
  const reads = scalars(gate.value).some((s) =>
    /\btoJSON\(\s*needs\s*\)|\bneeds\.(?:\*|[\w-]+)\.result\b/.test(s.value ?? ''),
  );
  if (!reads) {
    fail(
      'gate-ignores-results',
      gate.line,
      `job ${options.gate} never reads its needs' results (toJSON(needs) or needs.*.result), so a failed or skipped job still passes it`,
    );
  }
  const condition = text(entry(gate.value, 'if')?.value) ?? '';
  if (!/!\s*cancelled\(\)/.test(condition)) {
    fail(
      'gate-not-cancelled',
      gate.line,
      `job ${options.gate} needs "if: \${{ !cancelled() }}"; without it a failed job skips the gate and GitHub reports skipped as success`,
    );
  }
  const needsNode = entry(gate.value, 'needs')?.value;
  const needs =
    needsNode?.kind === 'seq' ? needsNode.items.map((n) => text(n) ?? '') : [text(needsNode) ?? ''];
  const missing = others.filter((key) => !needs.includes(key));
  if (missing.length > 0) {
    fail('gate-needs', gate.line, `job ${options.gate} does not need: ${missing.join(', ')}`);
  }
  return failures;
}

/**
 * Lists the secret names an expression text reads, except GITHUB_TOKEN.
 * @param {string} value Scalar text.
 * @returns {string[]} Secret names.
 */
function secretNames(value) {
  /** @type {string[]} */
  const names = [];
  for (const expr of value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
    for (const m of (expr[1] ?? '').matchAll(
      /\bsecrets(?:\.([A-Za-z_][\w-]*)|\[\s*['"]([^'"]+)['"]\s*\])/g,
    )) {
      const name = m[1] ?? m[2] ?? '';
      if (name.toUpperCase() !== 'GITHUB_TOKEN') names.push(name);
    }
  }
  return names;
}

/**
 * Finds the workflow and action files under a path.
 * @param {string} path File or folder.
 * @returns {string[]} Files to check.
 */
export function findFiles(path) {
  if (!statSync(path).isDirectory()) return [path];
  /** @type {string[]} */
  const found = [];
  /**
   * Collects the YAML files under a folder.
   * @param {string} dir Folder to walk.
   */
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/^action\.ya?ml$/.test(e.name)) found.push(full);
      else if (/\.ya?ml$/.test(e.name) && basename(dirname(full)) === 'workflows') found.push(full);
    }
  };
  walk(path);
  return found.sort();
}

/**
 * Checks every file and returns the failures.
 * @param {string[]} files Files to check.
 * @param {{ owners: string[], gate: string }} options Allowed owners and the gate job id.
 * @returns {Failure[]} Failures found.
 */
export function checkFiles(files, options) {
  return files.flatMap((file) => checkText(file, readFileSync(file, 'utf8'), options));
}

/**
 * Parses and checks one file's text; YAML the reader does not follow fails as `parse-error`.
 * @param {string} file Path for messages.
 * @param {string} source File contents.
 * @param {{ owners: string[], gate: string }} options Allowed owners and the gate job id.
 * @returns {Failure[]} Failures found.
 */
export function checkText(file, source, options) {
  try {
    return checkDocument(file, parseYaml(source), options);
  } catch (error) {
    if (!(error instanceof UnsupportedYaml)) throw error;
    return [{ code: 'parse-error', file, line: error.line, message: error.message }];
  }
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false },
        'allow-owner': { type: 'string', multiple: true, default: [] },
        gate: { type: 'string', default: 'check' },
      },
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const extra = Array.isArray(values['allow-owner']) ? values['allow-owner'] : [];
  const owners = [...DEFAULT_OWNERS, ...extra.map((o) => String(o).toLowerCase())];
  const gate = typeof values.gate === 'string' ? values.gate : 'check';
  const paths = positionals.length > 0 ? positionals : ['.github'];
  for (const path of paths) {
    if (!existsSync(path)) {
      process.stderr.write(`no such file or folder: ${path}\n`);
      return 2;
    }
  }
  const files = paths.flatMap(findFiles);
  const failures = checkFiles(files, { owners, gate });
  const ok = files.length > 0 && failures.length === 0;
  if (values.json === true) {
    process.stdout.write(`${JSON.stringify({ ok, files, failures }, null, 2)}\n`);
  } else if (files.length === 0) {
    process.stderr.write(`no workflow or action files under ${paths.join(', ')}\n`);
  } else {
    for (const f of failures) {
      process.stdout.write(`${relative('.', f.file)}:${f.line} ${f.code}: ${f.message}\n`);
    }
    process.stdout.write(
      ok
        ? `ok: ${files.length} files pass\n`
        : `${failures.length} failures in ${files.length} files\n`,
    );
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
