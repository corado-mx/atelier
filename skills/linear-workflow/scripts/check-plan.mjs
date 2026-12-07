#!/usr/bin/env node
// Checks a Linear write plan before anything is sent: the workspace is confirmed, lookups come
// before the writes that need them, new tickets go to Backlog, blockers are relations, and every
// ticket text reads well for someone who never saw the conversation. It also keeps tickets current
// and sized: milestone comments are short and linked, a needs-review label comes with the ask, and a
// plan does not split one outcome into step tickets.
// Usage: node check-plan.mjs <plan.json> [--json]
//        node check-plan.mjs --ticket <ticket.md> [--team <KEY>]... [--json]
// Exit codes: 0 pass, 1 the plan or ticket fails a check, 2 usage error or unreadable file.

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Operation names a plan may use. */
export const OPERATIONS = [
  'read-workspace',
  'list-teams',
  'list-statuses',
  'list-labels',
  'search-issues',
  'list-issues',
  'read-issue',
  'create-issue',
  'update-issue',
  'add-relation',
  'add-comment',
];

/** Operations that change Linear. */
const WRITES = new Set(['create-issue', 'update-issue', 'add-relation', 'add-comment']);

/** The status every new ticket starts in. */
export const NEW_TICKET_STATUS = 'Backlog';

/** The label that puts an issue in the team's "Needs review" view. */
export const NEEDS_REVIEW_LABEL = 'needs-review';

/** The most lines a milestone update comment may have, blank lines left out. */
export const UPDATE_MAX_LINES = 3;

/** Comment kinds a plan may name. */
const COMMENT_KINDS = new Set(['update', 'ask']);

/** A link a reader can open. */
const LINK = /\bhttps?:\/\/\S+/;

/** Every link in a text, so ids and question marks inside a URL are not read as prose. */
const LINKS = /\bhttps?:\/\/[^\s<>`]*[^\s<>`?.!,;:)\]]/g;

/**
 * Status names a milestone moves to: started, review, done or blocked. A move to any other status
 * (Backlog, Todo, Canceled, Duplicate) does not make its comment a milestone update.
 */
const MILESTONE_STATUS =
  /\b(?:in progress|(?<!\bnot\s+)started|doing|active|review|reviewing|done|complete|completed|merged|shipped|released|blocked)\b/i;

/**
 * Marks a title as one step of a sequence: "Step 2", "Part 3", "Phase 1", "Round 2", "(2/5)",
 * "[2 of 5]", or a leading "2." or "2)".
 */
const STEP_MARKER =
  /\b(?:step|part|phase|stage|round)\s*#?\d{1,2}\b|^\s*\d{1,2}\s*[.):]\s|[([]\s*\d{1,2}\s*(?:\/|of)\s*\d{1,2}\s*[)\]]/i;

/** A file path with a folder; the extension holds a letter, so "HTTP/1.1" is not a file. */
const PATH_IN_TITLE = /(?:[\w.-]+\/)+[\w.-]*\.[A-Za-z0-9]{0,5}[A-Za-z][A-Za-z0-9]{0,5}\b/;

/** A bare file name with a code or config extension, in any case: "InvoiceList.tsx", "README.md". */
const FILE_NAME_IN_TITLE =
  /(?<![\w./-])[\w-]+(?:\.[\w-]+)*\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|css|scss|html|vue|svelte|md|json|ya?ml|toml|sql|sh)(?![\w.-])/g;

/** Libraries named like files: "Node.js" is a product, not a file to edit. */
const LIBRARY_NAMES = new Set([
  'alpine.js',
  'angular.js',
  'anime.js',
  'backbone.js',
  'chart.js',
  'd3.js',
  'deno.js',
  'ember.js',
  'express.js',
  'moment.js',
  'nest.js',
  'next.js',
  'node.js',
  'nuxt.js',
  'p5.js',
  'react.js',
  'solid.js',
  'three.js',
  'vue.js',
]);

/** Phrases that say a ticket waits on someone's decision. */
const DECISION_WORDS =
  /\b(?:decide[ds]?|deciding|decision|approve|approval|sign[ -]?off)\b|\bchoose between\b|\bwhich\b[^.!?\n]*\bshould\b/i;

/**
 * Prefixes that look like ticket ids but name standards, models or versions (UTF-8, GPT-4). A
 * prefix that is one of the plan's team keys still counts as a ticket id.
 */
const NOT_TICKET_PREFIXES = new Set([
  'AES',
  'COVID',
  'CVE',
  'ECMA',
  'ES',
  'GPT',
  'HTTP',
  'IEC',
  'IPV',
  'ISO',
  'MD',
  'PEP',
  'RFC',
  'SHA',
  'SSL',
  'TLS',
  'UTF',
  'WCAG',
]);

/** A Linear team key, the part of an issue id before the dash. */
const TEAM_KEY = /^[A-Z][A-Z0-9]{1,9}$/;

/** A Linear issue id such as ENG-123. */
const ISSUE_ID = /^([A-Z][A-Z0-9]{1,9})-\d+$/;

/** Patterns that look like credentials. Each has a stable name for the report. */
export const SECRET_PATTERNS = [
  { name: 'anthropic-or-openai-key', pattern: /\bsk-(?:ant-|live-|proj-)?[A-Za-z0-9_-]{16,}/ },
  { name: 'github-token', pattern: /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/ },
  { name: 'linear-api-key', pattern: /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}/ },
  { name: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'slack-token', pattern: /\bxox[abpors]-[A-Za-z0-9-]{10,}/ },
  { name: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: 'assigned-secret',
    pattern: /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[^\s'"]{8,}/i,
  },
];

/** Phrases that only make sense to someone who was in the conversation. */
export const CONTEXT_PHRASES = [
  /\bper (?:the|our) (?:design|spec|plan|discussion|conversation|chat|call|meeting)\b/i,
  /\bas (?:discussed|agreed|mentioned|decided)\b/i,
  /\bsee above\b/i,
  /\b(?:earlier|above) in (?:this|the) (?:conversation|chat|thread)\b/i,
  /\blike we said\b/i,
];

/** Pointers into documents the reader cannot see: section numbers and decision codes. */
export const POINTER_PATTERNS = [
  { name: 'section sign', pattern: /§\s*\d/ },
  { name: 'section number', pattern: /\b(?:section|sec\.)\s*\d+(?:\.\d+)*\b/i },
  { name: 'decision code', pattern: /\b(?:D|ADR-?)\d{1,3}\b/ },
];

/**
 * A file path with at least one folder and an extension, not part of a URL.
 * `(?<![\w:/.~-])` keeps the match from starting inside a URL or a longer word.
 */
const FILE_PATH = /(?<![\w:/.~-])(?:\.{1,2}\/)?(?:[\w.-]+\/)+[\w.-]*\.[A-Za-z0-9]{1,6}\b/;

/** Splits text into sentences without breaking on "Inc." or "e.g.". */
const SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });

/**
 * @typedef {object} Failure
 * @property {string} code Stable code.
 * @property {string} where The operation index and ref, the ticket, or "plan".
 * @property {string} message One line for people.
 */

/**
 * Tells whether a value is a plain object.
 * @param {unknown} value Any value.
 * @returns {value is Record<string, unknown>} True for a non-null, non-array object.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Removes fenced code blocks.
 * @param {string} text Markdown.
 * @returns {string} Text without fenced blocks.
 */
function stripFences(text) {
  return text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '');
}

/**
 * Removes code fences and inline code.
 * @param {string} text Markdown.
 * @returns {string} Text without code.
 */
function stripCode(text) {
  return stripFences(text).replace(/`[^`\n]*`/g, '');
}

/**
 * Splits a ticket into the part people read and the collapsed agent notes.
 * @param {string} text Ticket Markdown.
 * @returns {{ human: string, notes: string | null, notesLast: boolean, notesClosed: boolean }}
 *   The parts, and whether the notes block is closed and at the end.
 */
function splitAgentNotes(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\+\+\+ *Agent notes *$/.test(line));
  if (start === -1) return { human: text, notes: null, notesLast: true, notesClosed: true };
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^\+\+\+\s*$/.test(line));
  const after = end === -1 ? [] : rest.slice(end + 1);
  return {
    human: lines.slice(0, start).join('\n'),
    notes: (end === -1 ? rest : rest.slice(0, end)).join('\n'),
    notesLast: after.every((line) => line.trim() === ''),
    notesClosed: end !== -1,
  };
}

/**
 * Finds ticket ids such as ENG-123 in text.
 * @param {string} text Text to search.
 * @param {ReadonlySet<string> | null} [teamKeys] The plan's team keys; these always count, even
 *   when they look like a standard.
 * @returns {string[]} Ids found. Standards and model names such as UTF-8 or GPT-4 are left out.
 */
export function findTicketIds(text, teamKeys = null) {
  return [...text.matchAll(/\b([A-Z][A-Z0-9]{1,9})-\d+\b/g)]
    .filter((match) => teamKeys?.has(match[1]) === true || !NOT_TICKET_PREFIXES.has(match[1]))
    .map((match) => match[0]);
}

/**
 * Finds the body of a heading's section, skipping headings inside code fences.
 * @param {string} text Markdown.
 * @param {RegExp} heading Matches the heading line.
 * @returns {string[] | null} The section's lines, code included, or null when there is no heading.
 */
function sectionLines(text, heading) {
  let inFence = false;
  /** @type {string[] | null} */
  let body = null;
  for (const line of text.split('\n')) {
    const fence = /^\s*(?:```|~~~)/.test(line);
    if (!inFence && /^#{1,4}\s/.test(line)) {
      if (body !== null) break;
      if (heading.test(line)) {
        body = [];
        continue;
      }
    }
    if (fence) inFence = !inFence;
    if (body !== null) body.push(line);
  }
  return body;
}

/**
 * Tells whether a "Done when" section is a checklist: at least one `- [ ]` item, and every other
 * line blank, indented under an item, or inside a code fence.
 * @param {string[]} lines The section's lines.
 * @returns {boolean} True for a checklist.
 */
function isChecklist(lines) {
  let items = 0;
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || line.trim() === '' || /^\s{2,}\S/.test(line)) continue;
    if (/^[-*] \[[ xX]\] \S/.test(line)) items += 1;
    else return false;
  }
  return items > 0;
}

/**
 * Reports ticket ids, pointers, conversation words, file paths and secrets in text people read.
 * @param {string} raw Text with code.
 * @param {ReadonlySet<string> | null} teamKeys The plan's team keys.
 * @param {(code: string, message: string) => void} fail Records a failure.
 * @returns {void}
 */
function checkWording(raw, teamKeys, fail) {
  const linkless = raw.replace(LINKS, ' ');
  const withInline = stripFences(linkless);
  const prose = stripCode(linkless);
  for (const id of new Set(findTicketIds(withInline, teamKeys))) {
    fail(
      'ticket-id-in-text',
      `Names ${id} in the text; link it as a relation or parent, not in prose.`,
    );
  }
  for (const { name, pattern } of POINTER_PATTERNS) {
    const found = pattern.exec(prose);
    if (found !== null) {
      fail('pointer-in-text', `"${found[0]}" is a ${name} the reader cannot look up; say it.`);
    }
  }
  for (const phrase of CONTEXT_PHRASES) {
    const found = phrase.exec(prose);
    if (found !== null) {
      fail('needs-the-conversation', `"${found[0]}" only makes sense to someone who was there.`);
    }
  }
  const path = FILE_PATH.exec(withInline);
  if (path !== null) {
    fail('path-in-text', `"${path[0]}" is a file path; put it in the Agent notes block.`);
  }
  for (const { name, pattern } of SECRET_PATTERNS) {
    if (pattern.test(raw)) fail('secret', `Looks like a credential (${name}); remove it.`);
  }
}

/**
 * Checks the text of a comment: no ticket ids, pointers, conversation words, paths or secrets.
 * @param {string} text Comment Markdown.
 * @param {string} [where] Label for the report.
 * @param {ReadonlySet<string> | null} [teamKeys] The plan's team keys.
 * @returns {Failure[]} Failures; empty when the comment passes.
 */
export function checkComment(text, where = 'comment', teamKeys = null) {
  /** @type {Failure[]} */
  const failures = [];
  if (text.trim() === '') {
    return [{ code: 'comment-empty', where, message: 'The comment has no text.' }];
  }
  checkWording(text, teamKeys, (code, message) => {
    failures.push({ code, where, message });
  });
  return failures;
}

/**
 * Checks the text of one ticket.
 * @param {string} text Ticket Markdown.
 * @param {string} [where] Label for the report.
 * @param {ReadonlySet<string> | null} [teamKeys] The plan's team keys.
 * @returns {Failure[]} Failures; empty when the ticket passes.
 */
export function checkTicket(text, where = 'ticket', teamKeys = null) {
  /** @type {Failure[]} */
  const failures = [];
  /**
   * Records one failure.
   * @param {string} code Stable code.
   * @param {string} message One line for people.
   * @returns {void}
   */
  const fail = (code, message) => {
    failures.push({ code, where, message });
  };
  const normalized = text.replace(/\r\n/g, '\n');
  const { human, notes, notesLast, notesClosed } = splitAgentNotes(normalized);
  const prose = stripCode(human);

  const blocks = prose.split(/\n\s*\n/).map((block) => block.trim());
  const opening = blocks.find((block) => block !== '');
  if (opening === undefined || /^(?:#|[-*+]\s|\d+\.\s|>|\|)/.test(opening)) {
    fail('opening-missing', 'Start with 1 to 3 plain sentences: what changes and why.');
  } else {
    const count = [...SENTENCES.segment(opening)].filter((s) => s.segment.trim() !== '').length;
    if (count > 3) {
      fail('opening-too-long', `The opening has ${count} sentences; keep it to 1 to 3.`);
    }
  }

  if (!/^\s*1\.\s+\S/m.test(prose)) {
    fail('steps-missing', 'Add numbered steps ("1. ...").');
  }

  // Read the section from the text with code, so a fenced command counts as part of a check.
  const doneWhen = sectionLines(human, /^#{1,4} *Done when *:? *$/);
  if (doneWhen === null) {
    fail('done-when-missing', 'Add a "## Done when" section with checks someone else can run.');
  } else if (doneWhen.every((line) => line.trim() === '')) {
    fail('done-when-empty', 'The "Done when" section is empty.');
  } else if (!isChecklist(doneWhen)) {
    fail(
      'done-when-not-checklist',
      'Write "Done when" as a checklist: one "- [ ]" line per check.',
    );
  }

  checkWording(human, teamKeys, fail);
  if (/\bblocked by\b/i.test(prose)) {
    fail('blocker-in-text', 'Names a blocker in the text; add it as a blocking relation.');
  }

  if (notes === null) {
    if (/^(?:#{1,4}\s*|\+\+\+\s*)Agent notes\b/im.test(prose)) {
      fail('agent-notes-open', 'Put agent notes in a block that opens with "+++ Agent notes".');
    }
  } else {
    if (!notesClosed)
      fail('agent-notes-unclosed', 'Close the agent notes with "+++" on its own line.');
    if (!notesLast) fail('agent-notes-not-last', 'Put the agent notes block at the end.');
  }
  return failures;
}

/**
 * Reads text from an operation, inline or from a file next to the plan.
 * @param {Record<string, unknown>} op The operation.
 * @param {string} inline Field that holds the text.
 * @param {string} fileField Field that names a file holding the text.
 * @param {string} baseDir Folder that relative files resolve against.
 * @returns {{ text: string | null, problem: string | null }} The text, or why it is missing.
 */
function readText(op, inline, fileField, baseDir) {
  const value = op[inline];
  if (typeof value === 'string') return { text: value, problem: null };
  const file = op[fileField];
  if (typeof file === 'string') {
    try {
      return { text: readFileSync(resolve(baseDir, file), 'utf8'), problem: null };
    } catch {
      return { text: null, problem: `cannot read ${file}` };
    }
  }
  return { text: null, problem: null };
}

/**
 * Lists the refs an operation field names.
 * @param {unknown} value A string or a list of strings.
 * @returns {string[]} The names.
 */
function names(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string');
  return [];
}

/**
 * Returns the team key of an issue id.
 * @param {unknown} value A ref or an issue id.
 * @returns {string | null} The key, or null when the value is not an issue id.
 */
function keyOf(value) {
  if (typeof value !== 'string') return null;
  return ISSUE_ID.exec(value)?.[1] ?? null;
}

/**
 * Collects the team keys a plan uses: its team fields when they look like keys, and the key of
 * every issue id it names.
 * @param {Record<string, unknown>} plan The plan.
 * @param {unknown[]} operations Its operations.
 * @returns {Set<string>} Team keys.
 */
function planTeamKeys(plan, operations) {
  /** @type {Set<string>} */
  const keys = new Set();
  if (typeof plan.team === 'string' && TEAM_KEY.test(plan.team)) keys.add(plan.team);
  for (const op of operations) {
    if (!isRecord(op)) continue;
    if (typeof op.team === 'string' && TEAM_KEY.test(op.team)) keys.add(op.team);
    for (const field of ['issue', 'blockedBy', 'relatedTo', 'parent']) {
      for (const name of names(op[field])) {
        const key = keyOf(name);
        if (key !== null) keys.add(key);
      }
    }
  }
  return keys;
}

/**
 * Checks a write plan.
 * @param {unknown} plan The parsed plan.
 * @param {string} baseDir Folder that relative description files resolve against.
 * @returns {Failure[]} Failures; empty when the plan passes.
 */
export function checkPlan(plan, baseDir) {
  /** @type {Failure[]} */
  const failures = [];
  if (!isRecord(plan) || !Array.isArray(plan.operations)) {
    return [
      { code: 'plan-invalid', where: 'plan', message: 'The plan needs an "operations" list.' },
    ];
  }
  const defaultTeam = typeof plan.team === 'string' ? plan.team : null;
  const teamKeys = planTeamKeys(plan, plan.operations);
  /** @type {Set<string>} */
  const statusesKnown = new Set();
  /** @type {Set<string>} */
  const labelsKnown = new Set();
  /** @type {Map<string, Set<string>>} Refs searched for, with the teams searched. */
  const searched = new Map();
  /** @type {Set<string>} */
  const created = new Set();
  /** @type {Set<string>} Teams whose open needs-review issues were counted. */
  const reviewCounted = new Set();
  /** @type {Map<string, string>} Issues given the needs-review label, with where it happened. */
  const reviewAsked = new Map();
  /** @type {Set<string>} Issues whose status the plan changes or that get a blocker. */
  const moved = new Set();
  /** @type {{ issue: string, kind: unknown, text: string, where: string }[]} */
  const comments = [];
  /** @type {{ title: string, where: string }[]} */
  const titles = [];
  let workspaceChecked = false;
  let workspaceReported = false;

  plan.operations.forEach((op, index) => {
    if (!isRecord(op) || typeof op.op !== 'string' || !OPERATIONS.includes(op.op)) {
      failures.push({
        code: 'op-unknown',
        where: `#${index + 1}`,
        message: `Use one of: ${OPERATIONS.join(', ')}.`,
      });
      return;
    }
    const ref = typeof op.ref === 'string' ? op.ref : typeof op.issue === 'string' ? op.issue : '';
    const where = `#${index + 1} ${op.op}${ref === '' ? '' : ` ${ref}`}`;
    /**
     * Records one failure for this operation.
     * @param {string} code Stable code.
     * @param {string} message One line for people.
     * @returns {void}
     */
    const fail = (code, message) => {
      failures.push({ code, where, message });
    };
    /**
     * Tells whether a name is an issue id or a ref created earlier in the plan.
     * @param {string} name A ref or an issue id.
     * @returns {boolean} True when the issue is known.
     */
    const known = (name) => created.has(name) || keyOf(name) !== null;
    const team = typeof op.team === 'string' ? op.team : (defaultTeam ?? keyOf(op.issue) ?? '');

    if (WRITES.has(op.op) && !workspaceChecked && !workspaceReported) {
      workspaceReported = true;
      fail('workspace-not-checked', 'Confirm which workspace is connected before the first write.');
    }
    if (
      (op.op === 'update-issue' || op.op === 'add-relation' || op.op === 'add-comment') &&
      names(op.issue).length === 0
    ) {
      fail('issue-missing', 'Name the issue this operation changes in "issue".');
    }

    switch (op.op) {
      case 'read-workspace':
        workspaceChecked = true;
        return;
      case 'list-statuses':
        statusesKnown.add(team);
        return;
      case 'list-labels':
        labelsKnown.add(team);
        return;
      case 'list-issues':
        if (op.open === true && names(op.label).some(isNeedsReview)) reviewCounted.add(team);
        return;
      case 'search-issues':
        for (const name of names(op.for)) {
          const teams = searched.get(name) ?? new Set();
          teams.add(team);
          searched.set(name, teams);
        }
        return;
      case 'add-relation':
        for (const name of [...names(op.issue), ...names(op.blockedBy), ...names(op.relatedTo)]) {
          if (!known(name)) {
            fail('relation-unknown', `"${name}" is neither created earlier nor an issue id.`);
          }
        }
        if (names(op.blockedBy).length > 0) names(op.issue).forEach((name) => moved.add(name));
        if (names(op.blockedBy).length === 0 && names(op.relatedTo).length === 0) {
          fail('relation-incomplete', 'Name the other issue in "blockedBy" or "relatedTo".');
        }
        return;
      default:
        break;
    }

    if (op.op === 'create-issue' || op.op === 'update-issue') {
      for (const name of names(op.parent)) {
        if (!known(name)) {
          fail('parent-unknown', `Parent "${name}" is neither created earlier nor an issue id.`);
        }
      }
      if (op.status !== undefined && !statusesKnown.has(team)) {
        fail('status-not-looked-up', `Look up the statuses of team "${team}" before setting one.`);
      }
      const labels = [...names(op.labels), ...names(op.addLabels), ...names(op.removeLabels)];
      if (labels.length > 0 && !labelsKnown.has(team)) {
        fail('labels-not-looked-up', `Look up the labels of team "${team}" before changing one.`);
      }
    }

    if (op.op === 'create-issue' || op.op === 'update-issue') {
      const added = op.op === 'create-issue' ? names(op.labels) : names(op.addLabels);
      if (added.some(isNeedsReview)) {
        const issue = op.op === 'create-issue' ? ref : names(op.issue)[0];
        if (!reviewCounted.has(team)) {
          fail(
            'needs-review-not-counted',
            `Count team "${team}"'s open "${NEEDS_REVIEW_LABEL}" issues first ("list-issues" with "label" and "open": true); the team caps them.`,
          );
        }
        if (issue !== undefined && issue !== '') reviewAsked.set(issue, where);
      }
      if (
        op.op === 'update-issue' &&
        typeof op.status === 'string' &&
        MILESTONE_STATUS.test(op.status)
      ) {
        names(op.issue).forEach((name) => moved.add(name));
      }
    }

    if (op.op === 'update-issue' && op.labels !== undefined) {
      fail('labels-replaced', 'On an update, use "addLabels" and "removeLabels", never "labels".');
    }

    if (op.op === 'create-issue') {
      if (ref === '') fail('ref-missing', 'Give the new issue a "ref" so relations can name it.');
      if (team === '') fail('team-missing', 'Name the team.');
      if (typeof op.title !== 'string' || op.title.trim() === '') {
        fail('title-missing', 'Give the new issue a "title".');
      }
      const teams = searched.get(ref);
      if (teams === undefined) {
        fail('not-searched', 'Search for an existing issue first ("search-issues" with "for").');
      } else if (!teams.has(team)) {
        fail('not-searched', `Search team "${team}", where the issue is created.`);
      }
      if (typeof op.status !== 'string') {
        fail('status-missing', `Set "status": "${NEW_TICKET_STATUS}" on a new ticket.`);
      } else if (op.status !== NEW_TICKET_STATUS) {
        if (typeof op.statusReason !== 'string' || op.statusReason.trim() === '') {
          fail(
            'not-backlog',
            `New tickets go to "${NEW_TICKET_STATUS}" unless the user asked otherwise; then say so in "statusReason".`,
          );
        }
      }
      created.add(ref);
      if (typeof op.title === 'string') titles.push({ title: op.title, where });
      if (names(op.labels).some(isNeedsReview)) {
        const { text } = readText(op, 'description', 'descriptionFile', baseDir);
        const opening = (text ?? '').split('\n').find((line) => line.trim() !== '') ?? '';
        if (!DECISION_WORDS.test(`${String(op.title)}\n${opening}`)) {
          fail(
            'decision-not-stated',
            'A ticket waiting on a decision says so in its title or first line.',
          );
        }
      }
    }

    if (op.op === 'create-issue' || op.op === 'update-issue') {
      const { text, problem } = readText(op, 'description', 'descriptionFile', baseDir);
      if (problem !== null) fail('description-unreadable', problem);
      else if (text !== null) failures.push(...checkTicket(text, where, teamKeys));
      else if (op.op === 'create-issue') {
        fail('description-missing', 'Give the ticket a "description" or "descriptionFile".');
      }
    }

    if (op.op === 'add-comment') {
      const { text, problem } = readText(op, 'body', 'bodyFile', baseDir);
      if (problem !== null) fail('description-unreadable', problem);
      else if (text === null) fail('comment-empty', 'Give the comment a "body" or "bodyFile".');
      else {
        failures.push(...checkComment(text, where, teamKeys));
        if (op.kind !== undefined && !COMMENT_KINDS.has(String(op.kind))) {
          fail('comment-kind-unknown', 'Set "kind" to "update" or "ask", or leave it out.');
        }
        for (const issue of names(op.issue)) comments.push({ issue, kind: op.kind, text, where });
      }
    }
  });
  failures.push(...checkComments(comments, moved, reviewAsked));
  failures.push(...checkSizes(titles));
  return failures;
}

/**
 * Tells whether a label name is the needs-review label, in any case.
 * @param {string} name A label name.
 * @returns {boolean} True for needs-review.
 */
function isNeedsReview(name) {
  return name.trim().toLowerCase() === NEEDS_REVIEW_LABEL;
}

/**
 * Reads the parts of an ask from a comment, leaving out code and links.
 * @param {string} text Comment text.
 * @returns {{ question: boolean, options: boolean, recommendation: boolean }} What it holds: a
 *   sentence ending in "?", two or more list items, and the word "recommend".
 */
function askParts(text) {
  const prose = stripCode(text).replace(LINKS, ' ');
  return {
    question: /\?(?=[\s"'\u201d\u2019)\]*_]|$)/.test(prose),
    options: (prose.match(/^[ \t]*(?:[-*+]|\d+[.)])\s+\S/gm) ?? []).length >= 2,
    recommendation: /\brecommend/i.test(prose),
  };
}

/**
 * Checks milestone updates and asks. A comment is an update when it says "kind": "update", or when
 * the plan moves its issue to a milestone status or adds a blocker to it; an ask when it says
 * "kind": "ask", or when its issue gets the needs-review label and the text holds a question, a
 * list of options or a recommendation.
 * @param {{ issue: string, kind: unknown, text: string, where: string }[]} comments The comments.
 * @param {ReadonlySet<string>} moved Issues the plan moves or blocks.
 * @param {ReadonlyMap<string, string>} reviewAsked Issues given the needs-review label.
 * @returns {Failure[]} Failures.
 */
export function checkComments(comments, moved, reviewAsked) {
  /** @type {Failure[]} */
  const failures = [];
  /** @type {Map<string, number>} */
  const updates = new Map();
  /** @type {Set<string>} */
  const asked = new Set();
  for (const { issue, kind, text, where } of comments) {
    const parts = askParts(text);
    const inferredAsk =
      reviewAsked.has(issue) && (parts.question || parts.options || parts.recommendation);
    if (kind === 'ask' || (kind === undefined && inferredAsk)) {
      /** @type {string[]} */
      const gaps = [];
      if (!parts.question) gaps.push('the question');
      if (!parts.recommendation) gaps.push('a recommendation');
      if (gaps.length > 0) {
        failures.push({
          code: 'ask-incomplete',
          where,
          message: `The ask needs ${gaps.join(' and ')}, with the options.`,
        });
      }
      asked.add(issue);
      continue;
    }
    if (kind !== 'update' && !(kind === undefined && moved.has(issue))) continue;
    const lines = stripFences(text)
      .split('\n')
      .filter((line) => line.trim() !== '').length;
    if (lines > UPDATE_MAX_LINES) {
      failures.push({
        code: 'update-too-long',
        where,
        message: `A milestone update has ${lines} lines; keep it to ${UPDATE_MAX_LINES}: what changed, the link, what is next.`,
      });
    }
    if (!LINK.test(text)) {
      failures.push({
        code: 'update-no-link',
        where,
        message: 'A milestone update links the pull request, review or blocker it reports.',
      });
    }
    const count = (updates.get(issue) ?? 0) + 1;
    updates.set(issue, count);
    if (count === 2) {
      failures.push({
        code: 'update-repeated',
        where,
        message: `More than one update on ${issue} in one plan; post one comment per milestone.`,
      });
    }
  }
  for (const [issue, where] of reviewAsked) {
    if (!asked.has(issue)) {
      failures.push({
        code: 'needs-review-no-ask',
        where,
        message: `Comment on ${issue} with the question, the options and a recommendation.`,
      });
    }
  }
  return failures;
}

/**
 * Finds step tickets among the new tickets: two or more titles marked as steps, titles that differ
 * only by a number, or titles that each name a file.
 * @param {{ title: string, where: string }[]} titles Titles of the new tickets.
 * @returns {Failure[]} Failures.
 */
export function checkSizes(titles) {
  /** @type {Failure[]} */
  const failures = [];
  /**
   * Records one plan-level failure when two or more titles match.
   * @param {string} code Stable code.
   * @param {string[]} found The matching titles.
   * @param {string} message One line for people.
   * @returns {void}
   */
  const report = (code, found, message) => {
    if (found.length < 2) return;
    failures.push({
      code,
      where: 'plan',
      message: `${message} (${found.map((t) => `"${t}"`).join(', ')})`,
    });
  };
  report(
    'step-tickets',
    titles.map(({ title }) => title).filter((title) => STEP_MARKER.test(title)),
    'Titles numbered as steps; make one ticket and put the steps in its checklist',
  );
  /** @type {Map<string, { title: string, numbers: number[] }[]>} */
  const byShape = new Map();
  for (const { title } of titles) {
    if (!/\d/.test(title) || STEP_MARKER.test(title)) continue;
    const lower = title.toLowerCase();
    const shape = lower
      .replace(/#?\b\d+\b/g, '#')
      .replace(/\s+/g, ' ')
      .trim();
    const numbers = [...lower.matchAll(/\b\d+\b/g)].map((match) => Number(match[0]));
    byShape.set(shape, [...(byShape.get(shape) ?? []), { title, numbers }]);
  }
  for (const group of byShape.values()) {
    if (isCounted(group.map(({ numbers }) => numbers))) {
      report(
        'step-tickets',
        group.map(({ title }) => title),
        'Titles that differ only by a step number; make one ticket and put the steps in its checklist',
      );
    }
  }
  report(
    'file-tickets',
    titles.map(({ title }) => title).filter(namesFile),
    'One ticket per file; name the outcome, and list the files in the Agent notes',
  );
  return failures;
}

/**
 * Tells whether titles of the same shape count up like steps: they differ in one number only, and
 * its values run 1, 2, 3 (or 0, 1, 2). Versions, years, status codes and durations do not.
 * @param {number[][]} lists The numbers of each title, in order.
 * @returns {boolean} True for a run of step numbers.
 */
function isCounted(lists) {
  if (lists.length < 2) return false;
  const width = lists[0].length;
  const differing = [];
  for (let i = 0; i < width; i += 1) {
    if (new Set(lists.map((list) => list[i])).size > 1) differing.push(i);
  }
  if (differing.length !== 1) return false;
  const values = [...new Set(lists.map((list) => list[differing[0]]))].sort((a, b) => a - b);
  if (values.length !== lists.length || (values[0] !== 0 && values[0] !== 1)) return false;
  return values.every((value, i) => value === values[0] + i);
}

/**
 * Tells whether a title names a file to edit: a path with a folder, or a file name with a code or
 * config extension that is not a library such as Node.js.
 * @param {string} title A ticket title.
 * @returns {boolean} True when it names a file.
 */
function namesFile(title) {
  if (PATH_IN_TITLE.test(title)) return true;
  return [...title.matchAll(FILE_NAME_IN_TITLE)].some(
    (match) => !LIBRARY_NAMES.has(match[0].toLowerCase()),
  );
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const ticketMode = argv.includes('--ticket');
  /** @type {Set<string>} */
  const teamKeys = new Set();
  /** @type {string[]} */
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--team') {
      const key = argv[i + 1];
      if (key === undefined || !TEAM_KEY.test(key)) {
        process.stderr.write('--team needs a team key such as ENG\n');
        return 2;
      }
      teamKeys.add(key);
      i += 1;
    } else if (arg !== '--json' && arg !== '--ticket') files.push(arg);
  }
  if (files.length !== 1) {
    process.stderr.write(
      'usage: check-plan.mjs <plan.json> | --ticket <ticket.md> [--team <KEY>]... [--json]\n',
    );
    return 2;
  }
  const [file] = files;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    process.stderr.write(
      `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  /** @type {Failure[]} */
  let failures;
  if (ticketMode) {
    failures = checkTicket(text, file, teamKeys);
  } else {
    let plan;
    try {
      plan = JSON.parse(text);
    } catch (error) {
      process.stderr.write(
        `${file} is not JSON: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 2;
    }
    failures = checkPlan(plan, dirname(resolve(file)));
  }
  const ok = failures.length === 0;
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok, file, failures })}\n`);
  } else if (ok) {
    process.stdout.write(`PASS ${file}\n`);
  } else {
    for (const failure of failures) {
      process.stdout.write(`FAIL ${failure.code} (${failure.where}): ${failure.message}\n`);
    }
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
