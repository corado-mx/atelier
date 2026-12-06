#!/usr/bin/env node
// Checks a Linear write plan before anything is sent: lookups come before the writes that need
// them, new tickets go to Backlog, blockers are relations, and every ticket text reads well for
// someone who never saw the conversation.
// Usage: node check-plan.mjs <plan.json> [--json]
//        node check-plan.mjs --ticket <ticket.md> [--json]
// Exit codes: 0 pass, 1 the plan or ticket fails a check, 2 usage error or unreadable file.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Operation names a plan may use. */
export const OPERATIONS = [
  'list-teams',
  'list-statuses',
  'list-labels',
  'search-issues',
  'read-issue',
  'create-issue',
  'update-issue',
  'add-relation',
  'add-comment',
];

/** The status every new ticket starts in. */
export const NEW_TICKET_STATUS = 'Backlog';

/** Prefixes that look like ticket ids but name standards or encodings (UTF-8, SHA-256). */
const NOT_TICKET_PREFIXES = new Set([
  'AES',
  'CVE',
  'ES',
  'HTTP',
  'IEC',
  'ISO',
  'MD',
  'RFC',
  'SHA',
  'SSL',
  'TLS',
  'UTF',
]);

/** Phrases that only make sense to someone who was in the conversation. */
export const CONTEXT_PHRASES = [
  /\bper (?:the|our) (?:design|spec|plan|discussion|conversation|chat|call|meeting)\b/i,
  /\bas (?:discussed|agreed|mentioned|decided)\b/i,
  /\bsee above\b/i,
  /\b(?:earlier|above) in (?:this|the) (?:conversation|chat|thread)\b/i,
  /\blike we said\b/i,
];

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
 * Removes code fences and inline code, which may hold ids and paths on purpose.
 * @param {string} text Markdown.
 * @returns {string} Text without code.
 */
function stripCode(text) {
  return text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
}

/**
 * Splits a ticket into the part people read and the collapsed agent notes.
 * @param {string} text Ticket Markdown.
 * @returns {{ human: string, notes: string | null, notesLast: boolean, notesClosed: boolean }}
 *   The parts, and whether the notes block is closed and at the end.
 */
function splitAgentNotes(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\+\+\+\s*Agent notes\s*$/i.test(line));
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
 * @param {string} text Text without code.
 * @returns {string[]} Ids found, standards such as UTF-8 left out.
 */
export function findTicketIds(text) {
  return [...text.matchAll(/\b([A-Z][A-Z0-9]{1,9})-\d+\b/g)]
    .filter((match) => !NOT_TICKET_PREFIXES.has(match[1]))
    .map((match) => match[0]);
}

/**
 * Checks the text of one ticket.
 * @param {string} text Ticket Markdown.
 * @param {string} [where] Label for the report.
 * @returns {Failure[]} Failures; empty when the ticket passes.
 */
export function checkTicket(text, where = 'ticket') {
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
  const { human, notes, notesLast, notesClosed } = splitAgentNotes(text.replace(/\r\n/g, '\n'));
  const prose = stripCode(human);

  const blocks = prose.split(/\n\s*\n/).map((block) => block.trim());
  const opening = blocks.find((block) => block !== '');
  if (opening === undefined || /^(?:#|[-*+]\s|\d+\.\s|>|\|)/.test(opening)) {
    fail('opening-missing', 'Start with 1 to 3 plain sentences: what changes and why.');
  } else {
    const sentences = opening.split(/[.!?](?:\s+|$)/).filter((part) => part.trim() !== '');
    if (sentences.length > 3) {
      fail('opening-too-long', `The opening has ${sentences.length} sentences; keep it to 1 to 3.`);
    }
  }

  if (!/^\s*1\.\s+\S/m.test(prose)) {
    fail('steps-missing', 'Add numbered steps ("1. ...").');
  }

  const doneWhen = /^#{1,4}\s*Done when\s*:?\s*$/im.exec(prose);
  if (doneWhen === null) {
    fail('done-when-missing', 'Add a "## Done when" section with checks someone else can run.');
  } else {
    const rest = prose.slice(doneWhen.index + doneWhen[0].length);
    const next = /^#{1,4}\s/m.exec(rest);
    const body = (next === null ? rest : rest.slice(0, next.index)).trim();
    if (body === '') fail('done-when-empty', 'The "Done when" section is empty.');
  }

  for (const id of new Set(findTicketIds(prose))) {
    fail(
      'ticket-id-in-text',
      `Names ${id} in the text; link it as a relation or parent, not in prose.`,
    );
  }
  if (/^\s*(?:#{1,4}\s*|[-*]\s*)?(?:\*\*)?blocked by\b/im.test(prose)) {
    fail('blocker-in-text', 'Lists blockers in the text; add them as blocking relations.');
  }
  for (const phrase of CONTEXT_PHRASES) {
    const found = phrase.exec(prose);
    if (found !== null) {
      fail('needs-the-conversation', `"${found[0]}" only makes sense to someone who was there.`);
    }
  }

  if (notes === null) {
    if (/^#{1,4}\s*Agent notes\b/im.test(prose)) {
      fail('agent-notes-open', 'Put agent notes in a collapsed "+++ Agent notes" block.');
    }
  } else {
    if (!notesClosed)
      fail('agent-notes-unclosed', 'Close the agent notes with "+++" on its own line.');
    if (!notesLast) fail('agent-notes-not-last', 'Put the agent notes block at the end.');
  }
  return failures;
}

/**
 * Reads a ticket's description from an operation, inline or from a file next to the plan.
 * @param {Record<string, unknown>} op The operation.
 * @param {string} baseDir Folder that relative description files resolve against.
 * @returns {{ text: string | null, problem: string | null }} The text, or why it is missing.
 */
function readDescription(op, baseDir) {
  if (typeof op.description === 'string') return { text: op.description, problem: null };
  if (typeof op.descriptionFile === 'string') {
    try {
      return { text: readFileSync(resolve(baseDir, op.descriptionFile), 'utf8'), problem: null };
    } catch {
      return { text: null, problem: `cannot read ${op.descriptionFile}` };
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
  /** @type {Set<string>} */
  const statusesKnown = new Set();
  /** @type {Set<string>} */
  const labelsKnown = new Set();
  /** @type {Set<string>} */
  const searched = new Set();
  /** @type {Set<string>} */
  const created = new Set();
  let searchedAny = false;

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
    const team = typeof op.team === 'string' ? op.team : (defaultTeam ?? '');

    switch (op.op) {
      case 'list-statuses':
        statusesKnown.add(team);
        return;
      case 'list-labels':
        labelsKnown.add(team);
        return;
      case 'search-issues':
        searchedAny = true;
        for (const name of names(op.for)) searched.add(name);
        return;
      case 'add-relation':
        for (const name of [...names(op.issue), ...names(op.blockedBy), ...names(op.relatedTo)]) {
          if (!created.has(name) && findTicketIds(name).length === 0) {
            fail('relation-unknown', `"${name}" is neither created earlier nor an issue id.`);
          }
        }
        if (names(op.blockedBy).length === 0 && names(op.relatedTo).length === 0) {
          fail('relation-incomplete', 'Name the other issue in "blockedBy" or "relatedTo".');
        }
        return;
      default:
        break;
    }

    if (op.op === 'create-issue' || op.op === 'update-issue') {
      if (op.status !== undefined && !statusesKnown.has(team)) {
        fail('status-not-looked-up', `Look up the statuses of team "${team}" before setting one.`);
      }
      const labels = [...names(op.labels), ...names(op.addLabels)];
      if (labels.length > 0 && !labelsKnown.has(team)) {
        fail('labels-not-looked-up', `Look up the labels of team "${team}" before applying one.`);
      }
    }

    if (op.op === 'create-issue') {
      if (ref === '') fail('ref-missing', 'Give the new issue a "ref" so relations can name it.');
      if (team === '') fail('team-missing', 'Name the team.');
      if (!searchedAny || (ref !== '' && !searched.has(ref))) {
        fail('not-searched', 'Search for an existing issue first ("search-issues" with "for").');
      }
      if (typeof op.status !== 'string') {
        fail('status-missing', `Set "status": "${NEW_TICKET_STATUS}" on a new ticket.`);
      } else if (
        op.status.toLowerCase() !== NEW_TICKET_STATUS.toLowerCase() &&
        typeof op.statusReason !== 'string'
      ) {
        fail(
          'not-backlog',
          `New tickets go to ${NEW_TICKET_STATUS} unless the user asked otherwise.`,
        );
      }
      created.add(ref);
    }

    if (op.op === 'create-issue' || op.op === 'update-issue' || op.op === 'add-comment') {
      const { text, problem } = readDescription(op, baseDir);
      if (problem !== null) fail('description-unreadable', problem);
      else if (text !== null && op.op !== 'add-comment') failures.push(...checkTicket(text, where));
      else if (text === null && op.op === 'create-issue') {
        fail('description-missing', 'Give the ticket a "description" or "descriptionFile".');
      }
    }
  });
  return failures;
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  const json = argv.includes('--json');
  const ticketMode = argv.includes('--ticket');
  const files = argv.filter((arg) => arg !== '--json' && arg !== '--ticket');
  if (files.length !== 1) {
    process.stderr.write('usage: check-plan.mjs <plan.json> | --ticket <ticket.md> [--json]\n');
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
    failures = checkTicket(text, file);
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

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
