#!/usr/bin/env node
// Scores text for the patterns `deslop` removes, with no model: banned phrases, long sentences,
// dashes, emoji and inline lists. Code blocks, inline code, URLs and HTML comments are skipped.
// Usage: node slop-check.mjs <file | -> [--max-words <n>] [--json]
//        node slop-check.mjs --grader-pattern <phrases | long-sentence>
// Exit codes: 0 clean, 1 findings, 2 usage error or unreadable file.

import { readFileSync } from 'node:fs';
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
    'game[- ]changer',
    'cutting[- ]edge',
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
  const all = Object.values(PHRASES).flat();
  return `\\b(?:${all.join('|')})\\b`;
}

/**
 * A regular expression that approximates the long-sentence rule on one line: more than
 * MAX_WORDS words with no sentence end and no table pipe between them.
 * @param {number} maxWords Longest sentence allowed, in words.
 * @returns {string} The regular expression source.
 */
export function longSentencePattern(maxWords = MAX_WORDS) {
  return `(?:[^\\s.!?|]+[ \\t]+){${maxWords}}[^\\s.!?|]+`;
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
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, blank)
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
 * Checks text against every rule.
 * @param {string} text Markdown or plain text.
 * @param {{ maxWords?: number }} [options] Longest sentence allowed, in words.
 * @returns {Report} The report.
 */
export function checkText(text, options = {}) {
  const maxWords = options.maxWords ?? MAX_WORDS;
  const clean = stripSkipped(text.replace(/\r\n/g, '\n'));
  const lines = clean.split('\n');
  /** @type {Finding[]} */
  const findings = [];
  const phraseRules = Object.entries(PHRASES).map(([rule, sources]) => ({
    rule,
    pattern: new RegExp(`\\b(?:${sources.join('|')})\\b`, 'gi'),
  }));
  let words = 0;
  let sentences = 0;
  let longestSentence = 0;
  lines.forEach((raw, index) => {
    const line = index + 1;
    for (const { rule, pattern } of phraseRules) {
      for (const match of raw.matchAll(pattern)) findings.push({ rule, line, text: match[0] });
    }
    for (const match of raw.matchAll(/—|\s--\s/g)) {
      findings.push({ rule: 'dash', line, text: match[0].trim() });
    }
    for (const match of raw.matchAll(/\p{Extended_Pictographic}/gu)) {
      findings.push({ rule: 'emoji', line, text: match[0] });
    }
    const trimmed = raw.trim();
    // Headings and table rows are labels, not sentences.
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('|')) return;
    const prose = trimmed.replace(/^(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?/, '');
    for (const sentence of prose.split(/(?<=[.!?])\s+/)) {
      const count = countWords(sentence);
      if (count === 0) continue;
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
  });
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

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
