#!/usr/bin/env node
// Checks an app's UI tests and their CI against the ui-testing rules a machine can see in the text:
// exactly one lane tag per end-to-end test, no `networkidle` or fixed waits, axe at error level in
// stories, Lighthouse CI reports kept private with failing assertions, Playwright run only in the
// pinned image at the same version as @playwright/test, and baselines updated only by a workflow a
// person starts. It reads text: it catches honest mistakes, not files written to hide from it.
// Usage: node check-ui-tests.mjs [<app-folder>] [--today <YYYY-MM-DD>] [--json]
//   With no folder it reads the current folder.
// Exit codes: 0 every check passes, 1 at least one failure or nothing to check, 2 usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Rule codes and the rule each one enforces. */
export const RULES = {
  'spec-tag': 'Each end-to-end test carries exactly one of @smoke, @regression, @probe',
  'wait-networkidle': 'No test waits for `networkidle`; wait for what the user sees',
  'wait-timeout': 'No test sleeps with `waitForTimeout`',
  'a11y-level': "`.storybook/preview` sets `a11y: { test: 'error' }` for every story",
  'a11y-off-reason': "A story's `test: 'off'` has an `a11y-off: <reason>` comment",
  'a11y-todo':
    "A story's `test: 'todo'` has `a11y-todo: <TICKET-1> until <YYYY-MM-DD>` with a date not past",
  'lhci-public': "Lighthouse CI writes reports to files: `upload.target: 'filesystem'`",
  'lhci-warn': 'Lighthouse CI assertions are `error`, never `warn`',
  'playwright-container':
    'A CI job that runs Playwright runs in the `mcr.microsoft.com/playwright` image',
  'playwright-image-version':
    'The Playwright image version equals `@playwright/test`, pinned exactly (a `catalog:` entry is read)',
  'baseline-update':
    'Only a workflow started by `workflow_dispatch` alone updates screenshot baselines',
  'workflows-missing': 'The app or its repository has CI workflows under `.github/workflows`',
  'no-files': 'There are UI tests, stories, Lighthouse configs or workflows to check',
};

/** The lane tags; each end-to-end test has exactly one. */
const LANES = /@(smoke|regression|probe)\b/g;
/** Source file extensions that are read. */
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
/** Test files by name. */
const TEST_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
/** Folders whose files are test code. */
const TEST_DIRS = new Set(['test', 'tests', 'e2e']);
/** Story files. */
const STORY = /\.stories\.[cm]?[jt]sx?$/;
/** Lighthouse CI config files. */
const LHCI = /^\.?lighthouserc\.(?:[cm]?js|json|ya?ml)$/;
/** Folders never read. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.git',
  'storybook-static',
  'playwright-report',
]);
/** The official image, its version and an optional digest. */
const IMAGE = /^mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-[a-z]+(?:@sha256:[0-9a-f]{64})?$/;

/**
 * @typedef {object} Failure
 * @property {string} code Rule code from RULES.
 * @property {string} file Path as found.
 * @property {number} line One-based line, or 0 when the whole file is meant.
 * @property {string} message One line for people.
 */

/** Keywords after which a `/` starts a regular expression. */
const REGEX_KEYWORDS = new Set([
  'return',
  'typeof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'yield',
  'await',
  'void',
  'delete',
  'throw',
  'new',
]);
/** Characters after which a `/` starts a regular expression. */
const REGEX_AFTER = new Set([...'(,=:[!&|?{;+-*%~^']);
/**
 * Blanks comments, and the insides of strings, templates and regular expressions, keeping every
 * offset and newline, so patterns run on code only. JSX text is code; an apostrophe right after a
 * letter, or a quote with no partner on its line, is not taken as a string.
 * @param {string} source File text.
 * @returns {{ code: string, bare: string }} `code` without comments or literal text; `bare` without comments only.
 */
export function mask(source) {
  const code = source.split('');
  const bare = source.split('');
  const n = source.length;
  /** @type {number[]} */
  const templates = [];
  let depth = 0;
  let prev = '';
  let word = '';
  /**
   * Blanks a range in one or both outputs, keeping newlines.
   * @param {string[]} out Output characters.
   * @param {number} from First offset.
   * @param {number} to Offset after the last.
   */
  const blank = (out, from, to) => {
    for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' ';
  };
  /**
   * Scans template text from an offset to its end or to a `${`.
   * @param {number} from Offset after the backtick or the closing brace.
   * @returns {number} Offset to continue from.
   */
  const templateText = (from) => {
    let k = from;
    while (k < n) {
      const c = source[k];
      if (c === '\\') k += 2;
      else if (c === '`') {
        blank(code, from, k);
        return k + 1;
      } else if (c === '$' && source[k + 1] === '{') {
        blank(code, from, k);
        depth += 1;
        templates.push(depth);
        return k + 2;
      } else k += 1;
    }
    blank(code, from, n);
    return n;
  };
  let i = 0;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
      continue;
    }
    if ((ch === '"' || ch === "'") && !/\w/.test(source[i - 1] ?? '')) {
      const close = closeOnLine(source, i, ch);
      if (close !== -1) {
        blank(code, i + 1, close);
        i = close + 1;
        prev = ch;
        word = '';
        continue;
      }
    }
    if (ch === '`') {
      i = templateText(i + 1);
      prev = '`';
      word = '';
      continue;
    }
    if (ch === '/' && (REGEX_AFTER.has(prev) || prev === '' || REGEX_KEYWORDS.has(word))) {
      const close = regexEnd(source, i);
      if (close !== -1) {
        blank(code, i + 1, close);
        i = close + 1;
        prev = '/';
        word = '';
        continue;
      }
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      if (templates.length > 0 && templates[templates.length - 1] === depth) {
        templates.pop();
        depth -= 1;
        i = templateText(i + 1);
        prev = '`';
        word = '';
        continue;
      }
      depth -= 1;
    }
    if (/\w/.test(ch)) word = /\w/.test(prev) ? word + ch : ch;
    else if (!/\s/.test(ch)) word = '';
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }
  return { code: code.join(''), bare: bare.join('') };
}

/**
 * Finds the closing quote of a string on the same line.
 * @param {string} source File text.
 * @param {number} open Offset of the opening quote.
 * @param {string} quote The quote character.
 * @returns {number} Offset of the closing quote, or -1.
 */
function closeOnLine(source, open, quote) {
  for (let k = open + 1; k < source.length; k += 1) {
    const c = source[k];
    if (c === '\\') k += 1;
    else if (c === quote) return k;
    else if (c === '\n') return -1;
  }
  return -1;
}

/**
 * Finds the closing slash of a regular expression literal on the same line.
 * @param {string} source File text.
 * @param {number} open Offset of the opening slash.
 * @returns {number} Offset of the closing slash, or -1.
 */
function regexEnd(source, open) {
  let inClass = false;
  for (let k = open + 1; k < source.length; k += 1) {
    const c = source[k];
    if (c === '\\') k += 1;
    else if (c === '\n') return -1;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return k === open + 1 ? -1 : k;
  }
  return -1;
}

/** Closing bracket for each opening one. */
const PAIRS = /** @type {Record<string, string>} */ ({ '(': ')', '[': ']', '{': '}' });

/**
 * Finds the bracket that closes the one at an offset, in masked code.
 * @param {string} code Masked code.
 * @param {number} open Offset of `(`, `[` or `{`.
 * @returns {number} Offset of the closing bracket, or the code's length.
 */
export function matchClose(code, open) {
  let depth = 0;
  for (let k = open; k < code.length; k += 1) {
    const c = code[k] ?? '';
    if (c in PAIRS) depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) return k;
    }
  }
  return code.length;
}

/**
 * Finds the innermost bracket that encloses an offset, in masked code.
 * @param {string} code Masked code.
 * @param {number} at Offset inside.
 * @returns {number} Offset of the enclosing opening bracket, or -1.
 */
export function enclosingOpen(code, at) {
  let depth = 0;
  for (let k = at - 1; k >= 0; k -= 1) {
    const c = code[k] ?? '';
    if (c === ')' || c === ']' || c === '}') depth += 1;
    else if (c in PAIRS) {
      if (depth === 0) return k;
      depth -= 1;
    }
  }
  return -1;
}

/**
 * Tells whether an offset sits directly inside a bracket, not in a nested one.
 * @param {string} code Masked code.
 * @param {number} open Offset of the opening bracket.
 * @param {number} at Offset to test.
 * @returns {boolean} True at the first level.
 */
function atTopLevel(code, open, at) {
  return enclosingOpen(code, at) === open;
}

/**
 * Converts an offset to a one-based line number.
 * @param {string} text File text.
 * @param {number} at Offset.
 * @returns {number} Line number.
 */
function lineOf(text, at) {
  let line = 1;
  for (let k = 0; k < at && k < text.length; k += 1) if (text[k] === '\n') line += 1;
  return line;
}

/**
 * Splits the arguments of a call at its top-level commas.
 * @param {string} code Masked code.
 * @param {number} open Offset of the call's `(`.
 * @returns {{ from: number, to: number }[]} Each argument's range.
 */
function callArgs(code, open) {
  const close = matchClose(code, open);
  /** @type {{ from: number, to: number }[]} */
  const args = [];
  let from = open + 1;
  for (let k = open + 1; k < close; k += 1) {
    const c = code[k] ?? '';
    if (c === '(' || c === '[' || c === '{') k = matchClose(code, k);
    else if (c === ',') {
      args.push({ from, to: k });
      from = k + 1;
    }
  }
  if (code.slice(from, close).trim() !== '') args.push({ from, to: close });
  return args;
}

/**
 * Reads the lane tags of a test or describe call: from its title and its options object.
 * @param {string} source File text.
 * @param {string} code Masked code.
 * @param {number} open Offset of the call's `(`.
 * @returns {Set<string> | null} The tags, or null when the first argument is not a title.
 */
function laneTags(source, code, open) {
  const args = callArgs(code, open);
  const title = args[0];
  if (title === undefined || !/^\s*['"`]/.test(code.slice(title.from, title.to))) return null;
  let text = source.slice(title.from, title.to);
  const options = args[1];
  if (options !== undefined && /^\s*\{/.test(code.slice(options.from, options.to))) {
    text += source.slice(options.from, options.to);
  }
  return new Set([...text.matchAll(LANES)].map((m) => m[1] ?? ''));
}

/**
 * Checks the lane tags of every test in an end-to-end spec.
 * @param {string} file Path for messages.
 * @param {string} source File text.
 * @returns {Failure[]} Failures found.
 */
export function checkSpecTags(file, source) {
  const { code } = mask(source);
  /** @type {{ from: number, to: number, tags: Set<string> }[]} */
  const describes = [];
  for (const m of code.matchAll(
    /(?<![.\w$])test\.describe(?:\.(?:only|skip|fixme|serial|parallel))*\s*\(/g,
  )) {
    const open = m.index + m[0].length - 1;
    const tags = laneTags(source, code, open);
    if (tags !== null) describes.push({ from: open, to: matchClose(code, open), tags });
  }
  /** @type {Failure[]} */
  const failures = [];
  for (const m of code.matchAll(/(?<![.\w$])test(?:\.(?:only|skip|fixme|fail|slow))?\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const own = laneTags(source, code, open);
    if (own === null) continue;
    const tags = new Set(own);
    for (const d of describes)
      if (d.from < open && open < d.to) for (const t of d.tags) tags.add(t);
    if (tags.size !== 1) {
      const found =
        tags.size === 0
          ? 'no lane tag'
          : `${tags.size} lane tags (${[...tags].map((t) => `@${t}`).join(', ')})`;
      failures.push({
        code: 'spec-tag',
        file,
        line: lineOf(source, m.index),
        message: `the test has ${found}; give it exactly one of @smoke, @regression, @probe`,
      });
    }
  }
  return failures;
}

/**
 * Checks a test file for waits on network idle or a fixed time.
 * @param {string} file Path for messages.
 * @param {string} source File text.
 * @returns {Failure[]} Failures found.
 */
export function checkWaits(file, source) {
  const { code, bare } = mask(source);
  /** @type {Failure[]} */
  const failures = [];
  for (const m of bare.matchAll(/networkidle/g)) {
    failures.push({
      code: 'wait-networkidle',
      file,
      line: lineOf(source, m.index),
      message: 'networkidle never comes while a push stream is open; wait for a visible result',
    });
  }
  for (const m of code.matchAll(/\bwaitForTimeout\s*\(/g)) {
    failures.push({
      code: 'wait-timeout',
      file,
      line: lineOf(source, m.index),
      message:
        'a fixed wait is slow and flaky; wait for a visible result with expect or expect.poll',
    });
  }
  return failures;
}

/**
 * Finds each `a11y: { ... test: '<level>' }` in a file.
 * @param {string} source File text.
 * @returns {{ level: string, at: number }[]} Levels and their offsets.
 */
function a11yLevels(source) {
  const { code, bare } = mask(source);
  /** @type {{ level: string, at: number }[]} */
  const found = [];
  for (const m of code.matchAll(/\ba11y\s*:\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(code, open);
    for (const t of bare.slice(open, close).matchAll(/\btest\s*:\s*(['"])(\w+)\1/g)) {
      if (atTopLevel(code, open, open + t.index))
        found.push({ level: t[2] ?? '', at: open + t.index });
    }
  }
  return found;
}

/**
 * Checks the Storybook preview sets axe to fail every story.
 * @param {string} file Path for messages.
 * @param {string} source File text.
 * @returns {Failure[]} Failures found.
 */
export function checkPreview(file, source) {
  const levels = a11yLevels(source);
  if (levels.length === 0) {
    return [
      {
        code: 'a11y-level',
        file,
        line: 0,
        message: "preview sets no a11y test level; set parameters.a11y.test to 'error'",
      },
    ];
  }
  return levels
    .filter((l) => l.level !== 'error')
    .map((l) => ({
      code: 'a11y-level',
      file,
      line: lineOf(source, l.at),
      message: `preview sets a11y test to '${l.level}'; set it to 'error'`,
    }));
}

/**
 * Checks a stories file's own a11y levels.
 * @param {string} file Path for messages.
 * @param {string} source File text.
 * @param {string} today The date to compare expiry with, as YYYY-MM-DD.
 * @returns {Failure[]} Failures found.
 */
export function checkStoryLevels(file, source, today) {
  /** @type {Failure[]} */
  const failures = [];
  for (const { level, at } of a11yLevels(source)) {
    const line = lineOf(source, at);
    const near = commentsAbove(source, line);
    if (level === 'off' && !/a11y-off:\s*\S.{3,}/.test(near)) {
      failures.push({
        code: 'a11y-off-reason',
        file,
        line,
        message: "a11y test 'off' needs an a11y-off: <reason> comment right above its story",
      });
    } else if (level === 'todo') {
      const marker = /a11y-todo:\s*[A-Z][A-Z0-9]*-\d+\s+until\s+(\d{4}-\d{2}-\d{2})/.exec(near);
      if (marker === null) {
        failures.push({
          code: 'a11y-todo',
          file,
          line,
          message:
            "a11y test 'todo' needs an a11y-todo: <TICKET-1> until <YYYY-MM-DD> comment right above its story",
        });
      } else if ((marker[1] ?? '') < today) {
        failures.push({
          code: 'a11y-todo',
          file,
          line,
          message: `a11y test 'todo' expired on ${marker[1]}; fix the violation and set 'error'`,
        });
      }
    } else if (level !== 'error' && level !== 'off' && level !== 'todo') {
      failures.push({
        code: 'a11y-level',
        file,
        line,
        message: `unknown a11y test level '${level}'`,
      });
    }
  }
  return failures;
}

/**
 * Reads the comment lines directly above the declaration that holds a line: the story's own
 * comments, not those of the story before it.
 * @param {string} source File text.
 * @param {number} line One-based line inside the declaration.
 * @returns {string} The comment lines, joined.
 */
function commentsAbove(source, line) {
  const lines = source.split('\n');
  let start = line - 1;
  while (
    start > 0 &&
    !/^(?:export\s+)?(?:const|let|var)\s+\w+|^export\s+default\b/.test(lines[start] ?? '')
  ) {
    start -= 1;
  }
  /** @type {string[]} */
  const comments = [];
  for (let k = start - 1; k >= 0 && /^\s*(?:\/\/|\/\*|\*)/.test(lines[k] ?? ''); k -= 1) {
    comments.unshift(lines[k] ?? '');
  }
  return comments.join('\n');
}

/**
 * Checks a Lighthouse CI config.
 * @param {string} file Path for messages.
 * @param {string} source File text.
 * @returns {Failure[]} Failures found.
 */
export function checkLhci(file, source, cliTarget = null) {
  const yaml = /\.ya?ml$/.test(file);
  const text = yaml ? stripYamlComments(source) : mask(source).bare;
  /** @type {Failure[]} */
  const failures = [];
  const upload = section(text, 'upload', yaml);
  const target = upload === null ? null : /\btarget['"]?\s*:\s*['"]?([\w-]+)/.exec(upload.text);
  const found = target?.[1] ?? cliTarget;
  if (found !== 'filesystem') {
    const what =
      found === null ? 'no upload target, so the default public storage' : `upload target ${found}`;
    failures.push({
      code: 'lhci-public',
      file,
      line: upload === null || target === null ? 0 : lineOf(text, upload.at + target.index),
      message: `${what}; set upload.target to 'filesystem'`,
    });
  }
  const assert = section(text, 'assert', yaml);
  for (const m of (assert?.text ?? '').matchAll(/(['"])warn\1|^\s*-\s*warn\b|:\s*warn\b/gm)) {
    failures.push({
      code: 'lhci-warn',
      file,
      line: lineOf(text, (assert?.at ?? 0) + m.index),
      message: "a warn assertion never fails the job; use 'error'",
    });
  }
  return failures;
}

/**
 * Finds the text of a named section: a JS or JSON object property, or a YAML block.
 * @param {string} text Config text without comments.
 * @param {string} name Section name.
 * @param {boolean} yaml Whether the text is YAML.
 * @returns {{ text: string, at: number } | null} The section and its offset, or null.
 */
function section(text, name, yaml) {
  if (yaml) {
    const m = new RegExp(
      `^([ \\t]*)${name}:[ \\t]*\\n((?:\\1[ \\t]+.*(?:\\n|$)|[ \\t]*\\n)*)`,
      'm',
    ).exec(text);
    return m === null
      ? null
      : { text: m[2] ?? '', at: m.index + m[0].length - (m[2] ?? '').length };
  }
  // Keys are matched on the text, where quoted JSON keys survive; the masked code says which
  // matches are real code and where each object closes.
  const code = mask(text).code;
  for (const m of text.matchAll(new RegExp(`(['"]?)\\b${name}\\1\\s*:\\s*\\{`, 'g'))) {
    const open = m.index + m[0].length - 1;
    if (code[open] !== '{') continue;
    return { text: text.slice(open, matchClose(code, open) + 1), at: open };
  }
  return null;
}

/**
 * Removes YAML comments: a `#` at the start of a line or after a space, outside quotes.
 * @param {string} source YAML text.
 * @returns {string} The text with comments blanked, offsets kept.
 */
function stripYamlComments(source) {
  return source
    .split('\n')
    .map((line) => {
      let quote = '';
      for (let k = 0; k < line.length; k += 1) {
        const c = line[k] ?? '';
        if (quote !== '') {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '#' && (k === 0 || /\s/.test(line[k - 1] ?? ''))) {
          return line.slice(0, k) + ' '.repeat(line.length - k);
        }
      }
      return line;
    })
    .join('\n');
}

/**
 * Splits a workflow into its jobs by indentation.
 * @param {string} source Workflow text.
 * @returns {{ id: string, line: number, text: string }[]} Each job's id, line and text.
 */
function workflowJobs(source) {
  const lines = source.split('\n');
  /** @type {{ id: string, line: number, text: string }[]} */
  const jobs = [];
  const start = lines.findIndex((l) => /^jobs:\s*(?:#.*)?$/.test(l));
  if (start === -1) return jobs;
  /** @type {number | null} */
  let indent = null;
  for (let k = start + 1; k < lines.length; k += 1) {
    const line = lines[k] ?? '';
    if (line.trim() === '' || /^\s*#/.test(line)) continue;
    const width = line.length - line.trimStart().length;
    if (width === 0) break;
    indent ??= width;
    const id = width === indent ? /^\s*([\w-]+):/.exec(line) : null;
    if (id !== null) jobs.push({ id: id[1] ?? '', line: k + 1, text: '' });
    else if (jobs.length > 0) {
      const job = jobs[jobs.length - 1];
      if (job !== undefined) job.text += `${line}\n`;
    }
  }
  return jobs;
}

/**
 * Reads a job's container image.
 * @param {string} text Job text.
 * @returns {string | null} The image, or null when the job has no container.
 */
function jobImage(text) {
  const flow = /^[ \t]*container:[ \t]*\{([^}]*)\}/m.exec(text);
  if (flow !== null) return /\bimage:\s*['"]?([^'"\s,}]+)/.exec(flow[1] ?? '')?.[1] ?? null;
  const inline = /^[ \t]*container:[ \t]*['"]?([^'"\s#{][^'"\s#]*)/m.exec(text);
  if (inline !== null) return inline[1] ?? null;
  const block = /^([ \t]*)container:[ \t]*\n((?:\1[ \t]+.*\n?)*)/m.exec(text);
  const image = block === null ? null : /^\s*image:\s*['"]?([^'"\s#]+)/m.exec(block[2] ?? '');
  return image === null ? null : (image[1] ?? null);
}

/**
 * Reads a workflow's triggers.
 * @param {string} source Workflow text.
 * @returns {string[]} Trigger names.
 */
function workflowTriggers(source) {
  const inline = /^(?:on|"on"|'on'):\s*(\[[^\]]*\]|[\w-]+)\s*(?:#.*)?$/m.exec(source);
  if (inline !== null)
    return (inline[1] ?? '')
      .replace(/[[\]\s]/g, '')
      .split(',')
      .filter(Boolean);
  const block = /^(?:on|"on"|'on'):\s*(?:#.*)?\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(source);
  if (block === null) return [];
  const body = block[1] ?? '';
  const indent = /^([ \t]+)\S/m.exec(body)?.[1] ?? '  ';
  return [...body.matchAll(new RegExp(`^${indent}([\\w-]+):`, 'gm'))].map((m) => m[1] ?? '');
}

/**
 * Checks a workflow: Playwright jobs run in the pinned image, and only a dispatch updates baselines.
 * @param {string} file Path for messages.
 * @param {string} source Workflow text.
 * @param {{ scripts: Record<string, string>, playwright: string | null }} pkg The app's scripts and Playwright version.
 * @returns {Failure[]} Failures found.
 */
export function checkWorkflow(file, raw, pkg) {
  const source = stripYamlComments(raw);
  /** @type {Failure[]} */
  const failures = [];
  const runners = scriptRunners(pkg.scripts, /\bplaywright\s+test\b/);
  const updaters = scriptRunners(pkg.scripts, UPDATE);
  for (const job of workflowJobs(source)) {
    const runsPlaywright =
      /\bplaywright\s+test\b/.test(job.text) || runners.some((r) => r.test(job.text));
    if (!runsPlaywright) continue;
    const image = jobImage(job.text);
    const pinned = image === null ? null : IMAGE.exec(image);
    if (pinned === null) {
      failures.push({
        code: 'playwright-container',
        file,
        line: job.line,
        message: `job ${job.id} runs Playwright ${image === null ? 'on the runner' : `in ${image}`}; run it in mcr.microsoft.com/playwright:v<version>-noble`,
      });
    } else if (pkg.problem !== null) {
      failures.push({
        code: 'playwright-image-version',
        file,
        line: job.line,
        message: pkg.problem,
      });
    } else if (pkg.playwright !== null && pinned[1] !== pkg.playwright) {
      failures.push({
        code: 'playwright-image-version',
        file,
        line: job.line,
        message: `job ${job.id} uses Playwright image ${pinned[1]} but @playwright/test is ${pkg.playwright}`,
      });
    }
  }
  const update = UPDATE.exec(source) ?? updaters.map((r) => r.exec(source)).find((m) => m !== null);
  if (update !== undefined && update !== null) {
    const triggers = workflowTriggers(source);
    if (triggers.length === 0 || triggers.some((t) => t !== 'workflow_dispatch')) {
      failures.push({
        code: 'baseline-update',
        file,
        line: lineOf(source, update.index),
        message: `baselines are updated on ${triggers.join(', ') || 'no trigger'}; only a workflow_dispatch run may update them`,
      });
    }
  }
  for (const m of source.matchAll(/\blhci\b[^\n]*--upload\.target[= ]['"]?([\w-]+)/g)) {
    if (m[1] !== 'filesystem') {
      failures.push({
        code: 'lhci-public',
        file,
        line: lineOf(source, m.index),
        message: `lhci uploads to ${m[1]}; use --upload.target=filesystem`,
      });
    }
  }
  return failures;
}

/** A Playwright run that rewrites baselines: `--update-snapshots`, or `-u` after `playwright test`. */
const UPDATE = /--update-snapshots\b|\bplaywright\s+test\b[^\n]*?\s-u(?=[\s=]|$)/m;

/**
 * Builds a pattern per package script whose command matches, to find jobs that run it.
 * @param {Record<string, string>} scripts The app's scripts.
 * @param {RegExp} command What the script's command must contain.
 * @returns {RegExp[]} One pattern per matching script.
 */
function scriptRunners(scripts, command) {
  return Object.entries(scripts)
    .filter(([, text]) => command.test(text))
    .map(
      ([name]) =>
        new RegExp(
          `\\b(?:pnpm|npm|yarn|bun)\\b[^\\n]*?(?<![\\w:-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w:-])`,
        ),
    );
}

/**
 * Reads the app's scripts and its exact @playwright/test version.
 * @param {string} root App folder.
 * @returns {{ scripts: Record<string, string>, playwright: string | null }} Scripts and version.
 */
function readPackage(root) {
  const path = join(root, 'package.json');
  if (!existsSync(path)) return { scripts: {}, playwright: null, problem: null };
  /** @type {{ scripts?: Record<string, string>, dependencies?: Record<string, string>, devDependencies?: Record<string, string> }} */
  const pkg = JSON.parse(readFileSync(path, 'utf8'));
  const scripts = pkg.scripts ?? {};
  let version =
    pkg.devDependencies?.['@playwright/test'] ?? pkg.dependencies?.['@playwright/test'] ?? null;
  if (version?.startsWith('catalog:') === true) {
    const name = version.slice('catalog:'.length).trim() || 'default';
    version = catalogVersion(root, name, '@playwright/test');
    if (version === null) {
      return {
        scripts,
        playwright: null,
        problem: `@playwright/test comes from catalog ${name}, which no pnpm-workspace.yaml defines`,
      };
    }
  }
  if (version === null) return { scripts, playwright: null, problem: null };
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    return {
      scripts,
      playwright: null,
      problem: `@playwright/test is ${version}; pin it exactly so the image tag can match`,
    };
  }
  return { scripts, playwright: version, problem: null };
}

/**
 * Reads one package's version from a pnpm catalog, in the nearest pnpm-workspace.yaml above a folder.
 * @param {string} from Folder to start from.
 * @param {string} catalog `default` or a named catalog.
 * @param {string} name Package name.
 * @returns {string | null} The version, or null.
 */
export function catalogVersion(from, catalog, name) {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const file = join(dir, 'pnpm-workspace.yaml');
    if (existsSync(file)) {
      const text = stripYamlComments(readFileSync(file, 'utf8'));
      const body =
        catalog === 'default'
          ? /^catalog:[ \t]*\n((?:[ \t]+.*\n?|[ \t]*\n)*)/m.exec(text)?.[1]
          : new RegExp(
              `^catalogs:[ \\t]*\\n(?:(?:[ \\t]+.*|[ \\t]*)\\n)*?([ \\t]+)${catalog}:[ \\t]*\\n((?:\\1[ \\t]+.*\\n?|[ \\t]*\\n)*)`,
              'm',
            ).exec(text)?.[2];
      const key = name.replace(/[/@]/g, (c) => `\\${c}`);
      const entry = new RegExp(`^[ \\t]+['"]?${key}['"]?:[ \\t]*['"]?([^'"\\s]+)`, 'm').exec(
        body ?? '',
      );
      return entry?.[1] ?? null;
    }
    if (dirname(dir) === dir) return null;
  }
}

/**
 * Lists every file under a folder, skipping dependencies and build output.
 * @param {string} dir Folder.
 * @returns {string[]} Files, sorted.
 */
function walk(dir) {
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...walk(full));
    } else files.push(full);
  }
  return files.sort();
}

/**
 * Checks an app folder.
 * @param {string} root App folder.
 * @param {string} today Date for the todo check, YYYY-MM-DD.
 * @returns {{ files: string[], failures: Failure[] }} Files read and failures found.
 */
export function checkApp(root, today) {
  const all = walk(root).filter((f) => !relative(root, f).startsWith(`.github${sep}`));
  const pkg = readPackage(root);
  /** @type {string[]} */
  const read = [];
  /** @type {Failure[]} */
  const failures = [];
  let stories = 0;
  let preview = false;
  const workflowDir = [root, gitRoot(root)]
    .filter((dir) => dir !== null)
    .map((dir) => join(dir, '.github', 'workflows'))
    .find((dir) => existsSync(dir));
  const workflows =
    workflowDir === undefined
      ? []
      : readdirSync(workflowDir)
          .filter((name) => /\.ya?ml$/.test(name))
          .sort()
          .map((name) => join(workflowDir, name));
  const lhciRuns = [...workflows.map((f) => readFileSync(f, 'utf8')), ...Object.values(pkg.scripts)]
    .flatMap((text) => [...text.matchAll(/\blhci\b[^\n]*--upload\.target[= ]['"]?([\w-]+)/g)])
    .map((m) => m[1] ?? '');
  const cliTarget =
    lhciRuns.length > 0 && lhciRuns.every((t) => t === 'filesystem') ? 'filesystem' : null;
  for (const file of all) {
    const rel = relative(root, file);
    const parts = rel.split(sep);
    const name = basename(file);
    const inTests = parts.slice(0, -1).some((p) => TEST_DIRS.has(p));
    if (SOURCE.test(name) && STORY.test(name)) {
      read.push(file);
      stories += 1;
      failures.push(...checkStoryLevels(file, readFileSync(file, 'utf8'), today));
    } else if (SOURCE.test(name) && parts.at(-2) === '.storybook' && /^preview\./.test(name)) {
      read.push(file);
      preview = true;
      failures.push(...checkPreview(file, readFileSync(file, 'utf8')));
    } else if (SOURCE.test(name) && (inTests || TEST_NAME.test(name))) {
      read.push(file);
      const source = readFileSync(file, 'utf8');
      failures.push(...checkWaits(file, source));
      if (parts.includes('e2e') && /\.spec\.[cm]?[jt]sx?$/.test(name))
        failures.push(...checkSpecTags(file, source));
    } else if (LHCI.test(name)) {
      read.push(file);
      failures.push(...checkLhci(file, readFileSync(file, 'utf8'), cliTarget));
    }
  }
  for (const file of workflows) {
    read.push(file);
    failures.push(...checkWorkflow(file, readFileSync(file, 'utf8'), pkg));
  }
  if (stories > 0 && !preview) {
    failures.push({
      code: 'a11y-level',
      file: join(root, '.storybook'),
      line: 0,
      message: "stories exist but no .storybook/preview sets a11y test to 'error'",
    });
  }
  if (read.length > 0 && workflows.length === 0) {
    failures.push({
      code: 'workflows-missing',
      file: root,
      line: 0,
      message:
        'no .github/workflows in the app or at the git root, so the CI rules cannot be checked',
    });
  }
  if (read.length === 0) {
    failures.push({
      code: 'no-files',
      file: root,
      line: 0,
      message: 'no tests, stories, Lighthouse configs or workflows to check',
    });
  }
  return { files: read, failures };
}

/**
 * Finds the git root above a folder: the nearest folder with a `.git` entry.
 * @param {string} from Folder to start from.
 * @returns {string | null} The git root, or null outside a repository.
 */
function gitRoot(from) {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return null;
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
      options: { json: { type: 'boolean', default: false }, today: { type: 'string' } },
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const root = positionals[0] ?? '.';
  const today =
    typeof values.today === 'string' ? values.today : new Date().toISOString().slice(0, 10);
  if (positionals.length > 1 || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    process.stderr.write(
      'usage: check-ui-tests.mjs [<app-folder>] [--today <YYYY-MM-DD>] [--json]\n',
    );
    return 2;
  }
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    process.stderr.write(`no such folder: ${root}\n`);
    return 2;
  }
  const { files, failures } = checkApp(root, today);
  const ok = failures.length === 0;
  if (values.json === true) {
    process.stdout.write(`${JSON.stringify({ ok, files, failures }, null, 2)}\n`);
  } else {
    for (const f of failures)
      process.stdout.write(`${relative('.', f.file)}:${f.line} ${f.code}: ${f.message}\n`);
    process.stdout.write(
      ok
        ? `ok: ${files.length} files pass\n`
        : `${failures.length} failures in ${files.length} files\n`,
    );
  }
  return ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also through a symlink.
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
