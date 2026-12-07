#!/usr/bin/env node
// Scores text for the patterns `deslop` removes, with no model: banned phrases, long sentences,
// dashes, emoji and inline lists. Code blocks, inline code, URLs and HTML comments are skipped.
// Usage: node slop-check.mjs <file | -> [--max-words <n>] [--json]
//        node slop-check.mjs --grader-pattern <phrases | long-sentence>
// Exit codes: 0 clean, 1 findings, 2 usage error or unreadable file.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Longest sentence allowed, in words. */
export const MAX_WORDS = 25;

/** An apostrophe, straight or curly, written without a quote character. */
const APOS = '[\\x27\\u2019]';

/**
 * Banned phrases by rule. Each entry is a regular expression source, matched case-insensitively
 * at word boundaries.
 * @type {Record<string, string[]>}
 */
export const PHRASES = {
  opener: [
    `here${APOS}s (?:the thing|what|why|how)`,
    'it turns out',
    'the (?:truth|reality) is',
    'let me be clear',
    `let${APOS}s dive`,
    'dive into',
    'deep dive',
    'let me walk you through',
    'great question',
    `(?:i${APOS}m|we${APOS}re|i am|we are) (?:excited|thrilled|happy|pleased) to`,
  ],
  announcement: [
    'this (?:pr|pull request|change|commit|document|section|update) (?:introduces|aims to|is designed to|seeks to)',
    'in this (?:pr|pull request|section|document|post)(?=,)',
    'below (?:is|are|you will find) (?:a|an|the) (?:summary|overview|breakdown)',
    'as (?:mentioned|noted|discussed) (?:above|earlier|before)',
  ],
  filler: [
    `it${APOS}s (?:worth noting|important to note)`,
    'it is (?:worth noting|important to note)',
    'at the end of the day',
    'when it comes to',
    'at its core',
    `in today${APOS}s`,
    'in order to',
    'needless to say',
    '(?:that being|with that) said',
    `for what it${APOS}s worth`,
    'it should be noted',
  ],
  intensifier: [
    'really',
    'very',
    'simply',
    'basically',
    'essentially',
    'actually',
    'truly',
    'extremely',
    'incredibly',
    'literally',
    'genuinely',
    'honestly',
  ],
  'ai-vocabulary': [
    'delve[sd]?',
    'robust',
    'seamless(?:ly)?',
    'leverag(?:e|es|ed|ing)',
    'utiliz(?:e|es|ed|ing)',
    'tapestry',
    'testament',
    'pivotal',
    'crucial',
    'showcas(?:e|es|ed|ing)',
    'underscor(?:e|es|ed|ing)',
    'meticulous(?:ly)?',
    'comprehensive',
    'streamlin(?:e|es|ed|ing)',
    'game(?:-| )changer',
    'cutting(?:-| )edge',
    'holistic',
    'synergy',
    'landscape',
    'enhanc(?:e|es|ed|ing|ement|ements)',
    'elevat(?:e|es|ed|ing)',
    'empower(?:s|ed|ing)?',
  ],
  recap: ['in summary', 'to summarize', 'to sum up', 'in conclusion', 'all in all', 'tl;dr'],
  'sign-off': [
    'hope this helps',
    '(?:please )?let me know if',
    'feel free to',
    'happy to help',
    `don${APOS}t hesitate`,
    'thanks for reading',
    'best regards',
    'i hope',
  ],
  hedge: ['it (?:seems|appears) that', '(?:might|could|may) potentially', 'arguably'],
  contrast: [
    `not (?:just|only) [^.\\n]{1,60}\\bbut\\b`,
    `isn${APOS}t [^.\\n]{1,40}[,;] it${APOS}s`,
  ],
  // A form of "be" before a past participle hides who acts: "the cache was cleared". State
  // words such as "closed" or "merged" describe a thing, not an action, and stay allowed.
  passive: [
    '(?:is|are|was|were|be|been|being)(?: not)? (?:\\w+ly )?(?!(?:closed|merged|finished|based|located|supposed|related|involved|concerned|interested|unverified)\\b)(?:\\w{2,}ed|written|taken|given|broken|chosen|driven|proven|hidden|seen|made|kept|built|sent|shown|known|thrown|drawn|found|held)',
  ],
};

/** Rules found outside the phrase lists. */
export const OTHER_RULES = ['long-sentence', 'dash', 'emoji', 'inline-list'];

/** Fenced code: 3 or more backticks or tildes, indented or not, closed by the same character at
 * least as many times, or by the end of the text. */
export const FENCE = /^[ \t]*((`|~)\2{2,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1\2*[ \t]*$|(?![\s\S]))/gm;

/** Emoji shown as pictures. Text symbols such as © and ™ are not emoji. */
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/gu;

/** A line that starts a list item, after any blockquote markers. */
const LIST_ITEM = /^(?:[-*+]|\d+[.)])\s+/;

/**
 * Lets a phrase match across a line break: every space becomes `\s+`. Phrase sources never put a
 * space inside a character class, so this is safe.
 * @param {string} source Phrase source.
 * @returns {string} The source with flexible spaces.
 */
function flexSpaces(source) {
  return source.replaceAll(' ', '\\s+');
}

/**
 * @typedef {object} Finding
 * @property {string} rule Rule name: a key of PHRASES or one of OTHER_RULES.
 * @property {number} line 1-based line in the input.
 * @property {string} text The matched text, or the start of the sentence.
 */

/**
 * @typedef {object} Report
 * @property {boolean} ok True when nothing was found.
 * @property {number} words Words checked.
 * @property {number} sentences Sentences checked.
 * @property {number} longestSentence Words in the longest sentence.
 * @property {Finding[]} findings Everything found, in input order.
 */

/**
 * Builds one regular expression that matches any banned phrase.
 * @returns {string} The regular expression source, to use with the `i` flag.
 */
export function phrasePattern() {
  const all = Object.values(PHRASES).flat().map(flexSpaces);
  return `\\b(?:${all.join('|')})\\b`;
}

/**
 * A regular expression that approximates the long-sentence rule: more than MAX_WORDS words with
 * no sentence end and no table pipe between them. Words may continue on the next line, unless
 * that line is blank or starts a list item, heading, quote or table row.
 * @param {number} maxWords Longest sentence allowed, in words.
 * @returns {string} The regular expression source.
 */
export function longSentencePattern(maxWords = MAX_WORDS) {
  const gap = '(?:[ \\t]+|[ \\t]*\\n(?![ \\t]*(?:\\n|[-*+>#|]|\\d+[.)]))[ \\t]*)';
  return `(?:[^\\s.!?|]+${gap}){${maxWords}}[^\\s.!?|]+`;
}

/**
 * Blanks out text the rules must not read, keeping line numbers: fenced code, inline code,
 * HTML comments, URLs and link targets.
 * @param {string} text Markdown.
 * @returns {string} Text of the same line count with skipped parts replaced by spaces.
 */
export function stripSkipped(text) {
  /**
   * Replaces a match with spaces, keeping its newlines.
   * @param {string} match The skipped text.
   * @returns {string} Blank text with the same newlines.
   */
  const blank = (match) => match.replace(/[^\n]/g, ' ');
  return text
    .replace(FENCE, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/\]\([^)\s]*\)/g, (match) => `]${blank(match.slice(1))}`)
    .replace(/https?:\/\/\S+/g, blank);
}

/**
 * Counts words: whitespace-separated tokens that hold a letter or digit.
 * @param {string} sentence One sentence.
 * @returns {number} Word count.
 */
function countWords(sentence) {
  return sentence.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/**
 * @typedef {object} Block
 * @property {boolean} prose True for paragraphs and list items; false for headings and table rows.
 * @property {string} text The block's lines joined with spaces.
 * @property {{ offset: number, line: number }[]} starts Where each source line starts in `text`.
 */

/**
 * Groups lines into blocks, so a hard-wrapped sentence is read as one sentence. A paragraph ends at
 * a blank line, a heading, a table row or a new list item.
 * @param {string[]} lines Lines with skipped parts blanked.
 * @returns {Block[]} Blocks in input order.
 */
function toBlocks(lines) {
  /** @type {Block[]} */
  const blocks = [];
  /** @type {Block | null} */
  let current = null;
  lines.forEach((raw, index) => {
    const line = index + 1;
    const content = raw.replace(/^\s*(?:>\s?)*/, '').trim();
    if (content === '') {
      current = null;
      return;
    }
    if (content.startsWith('#') || content.startsWith('|')) {
      blocks.push({ prose: false, text: content, starts: [{ offset: 0, line }] });
      current = null;
      return;
    }
    const item = LIST_ITEM.exec(content);
    const text = item === null ? content : content.slice(item[0].length);
    if (current === null || item !== null) {
      current = { prose: true, text, starts: [{ offset: 0, line }] };
      blocks.push(current);
      return;
    }
    current.starts.push({ offset: current.text.length + 1, line });
    current.text += ` ${text}`;
  });
  return blocks;
}

/**
 * Finds the source line of a position in a block.
 * @param {Block} block The block.
 * @param {number} offset Position in `block.text`.
 * @returns {number} 1-based source line.
 */
function lineAt(block, offset) {
  let line = block.starts[0].line;
  for (const start of block.starts) if (start.offset <= offset) line = start.line;
  return line;
}

/**
 * Checks text against every rule.
 * @param {string} text Markdown or plain text.
 * @param {{ maxWords?: number }} [options] Longest sentence allowed, in words.
 * @returns {Report} The report.
 */
export function checkText(text, options = {}) {
  const maxWords = options.maxWords ?? MAX_WORDS;
  const lines = stripSkipped(text.replace(/\r\n/g, '\n')).split('\n');
  /** @type {Finding[]} */
  const findings = [];
  const phraseRules = Object.entries(PHRASES).map(([rule, sources]) => ({
    rule,
    pattern: new RegExp(`\\b(?:${sources.map(flexSpaces).join('|')})\\b`, 'gi'),
  }));
  lines.forEach((raw, index) => {
    for (const match of raw.matchAll(/\u2014|\s--\s/g)) {
      findings.push({ rule: 'dash', line: index + 1, text: match[0].trim() });
    }
    for (const match of raw.matchAll(EMOJI)) {
      findings.push({ rule: 'emoji', line: index + 1, text: match[0] });
    }
  });
  let words = 0;
  let sentences = 0;
  let longestSentence = 0;
  for (const block of toBlocks(lines)) {
    for (const { rule, pattern } of phraseRules) {
      for (const match of block.text.matchAll(pattern)) {
        findings.push({ rule, line: lineAt(block, match.index), text: match[0] });
      }
    }
    // Headings and table rows are labels, not sentences.
    if (!block.prose) continue;
    let cursor = 0;
    for (const sentence of block.text.split(/(?<=[.!?])\s+/)) {
      const offset = block.text.indexOf(sentence, cursor);
      cursor = offset + sentence.length;
      const count = countWords(sentence);
      if (count === 0) continue;
      const line = lineAt(block, offset);
      sentences += 1;
      words += count;
      longestSentence = Math.max(longestSentence, count);
      if (count > maxWords) {
        findings.push({
          rule: 'long-sentence',
          line,
          text: `${count} words: ${sentence.slice(0, 60)}`,
        });
      }
      if ((sentence.match(/,/g) ?? []).length >= 3 && /\b(?:and|or)\b/.test(sentence)) {
        findings.push({ rule: 'inline-list', line, text: sentence.slice(0, 60) });
      }
    }
  }
  findings.sort((a, b) => a.line - b.line);
  return { ok: findings.length === 0, words, sentences, longestSentence, findings };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const args = argv.filter((arg) => arg !== '--json');
  if (args[0] === '--grader-pattern') {
    if (args[1] === 'phrases') process.stdout.write(`${phrasePattern()}\n`);
    else if (args[1] === 'long-sentence') process.stdout.write(`${longSentencePattern()}\n`);
    else {
      process.stderr.write('usage: slop-check.mjs --grader-pattern <phrases | long-sentence>\n');
      return 2;
    }
    return 0;
  }
  let maxWords = MAX_WORDS;
  const at = args.indexOf('--max-words');
  if (at !== -1) {
    maxWords = Number(args[at + 1]);
    args.splice(at, 2);
    if (!Number.isInteger(maxWords) || maxWords < 1) {
      process.stderr.write('--max-words takes a positive whole number\n');
      return 2;
    }
  }
  if (args.length !== 1) {
    process.stderr.write('usage: slop-check.mjs <file | -> [--max-words <n>] [--json]\n');
    return 2;
  }
  let text;
  try {
    text = readFileSync(args[0] === '-' ? 0 : args[0], 'utf8');
  } catch (error) {
    process.stderr.write(
      `cannot read ${args[0]}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  const report = checkText(text, { maxWords });
  if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else {
    for (const finding of report.findings) {
      process.stdout.write(`${finding.line}: ${finding.rule}: ${finding.text}\n`);
    }
    process.stdout.write(
      `${report.ok ? 'PASS' : 'FAIL'} ${report.findings.length} findings, ${report.sentences} sentences, longest ${report.longestSentence} words\n`,
    );
  }
  return report.ok ? 0 : 1;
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
