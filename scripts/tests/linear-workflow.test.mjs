import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  checkComment,
  checkPlan,
  checkTicket,
  findTicketIds,
  main,
} from '../../skills/linear-workflow/scripts/check-plan.mjs';

const dir = mkdtempSync(join(tmpdir(), 'linear-workflow-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const goodTicket = `CSV exports from the reports page drop rows when a customer name contains a comma. Finance uses these exports for month-end, so missing rows mean wrong totals.

## Steps

1. Build export rows with the shared CSV writer.
2. Add a test that exports "Acme, Inc." and reads the row back.

## Done when

- [ ] An export with "Acme, Inc." has the same row count as the report on screen.

+++ Agent notes

Rows are built in \`src/reports/export.ts\`. Related to ENG-212.

+++
`;

/**
 * Returns the failure codes of a ticket, sorted.
 * @param {string} text Ticket Markdown.
 * @returns {string[]} Codes.
 */
function codes(text) {
  return checkTicket(text)
    .map((failure) => failure.code)
    .sort();
}

describe('checkTicket', () => {
  it('passes a ticket written for a stranger', () => {
    assert.deepEqual(checkTicket(goodTicket), []);
  });

  it('fails a missing opening, steps and done-when', () => {
    assert.deepEqual(codes('## Notes\n\n- fix it\n'), [
      'done-when-missing',
      'opening-missing',
      'steps-missing',
    ]);
  });

  it('fails an opening longer than three sentences', () => {
    const text = goodTicket.replace(
      'wrong totals.',
      'wrong totals. It started in May. Nobody saw it.',
    );
    assert.deepEqual(codes(text), ['opening-too-long']);
  });

  it('fails an empty done-when section', () => {
    const text = goodTicket.replace(/- \[ \] An export[^\n]*\n/, '');
    assert.deepEqual(codes(text), ['done-when-empty']);
  });

  it('fails ticket ids, blocker lines and conversation words in the part people read', () => {
    const text = goodTicket.replace(
      'Finance uses',
      'As discussed, this follows ENG-212.\n\nBlocked by ENG-212.\n\nFinance uses',
    );
    assert.deepEqual(codes(text), [
      'blocker-in-text',
      'needs-the-conversation',
      'ticket-id-in-text',
    ]);
  });

  it('allows ids in agent notes and in code', () => {
    const text = goodTicket.replace('1. Build', '1. Run `make ENG-1` and build');
    assert.deepEqual(checkTicket(text), []);
  });

  it('fails open, unclosed or misplaced agent notes', () => {
    assert.deepEqual(
      codes(goodTicket.replace('+++ Agent notes', '## Agent notes').replace(/\n\+\+\+\n$/, '\n')),
      ['agent-notes-open', 'ticket-id-in-text'],
    );
    assert.deepEqual(codes(goodTicket.replace(/\n\+\+\+\n$/, '\n')), ['agent-notes-unclosed']);
    assert.deepEqual(codes(`${goodTicket}\nMore text.\n`), ['agent-notes-not-last']);
  });
});

describe('findTicketIds', () => {
  it('finds ticket ids and skips standards', () => {
    assert.deepEqual(findTicketIds('See ENG-12 and COR-300, not UTF-8, SHA-256 or ISO-8601.'), [
      'ENG-12',
      'COR-300',
    ]);
  });

  it('skips model and version names, and flags only known team keys when given', () => {
    assert.deepEqual(findTicketIds('Compare GPT-4 with COVID-19 data and PEP-8.'), []);
    assert.deepEqual(findTicketIds('ENG-12, ABC-3 and COR-300', new Set(['COR'])), ['COR-300']);
  });
});

describe('checkTicket fixes', () => {
  it('flags "blocked by" anywhere in the text', () => {
    const text = goodTicket.replace(
      'wrong totals.',
      'wrong totals, and it is blocked by the writer.',
    );
    assert.deepEqual(codes(text), ['blocker-in-text']);
  });

  it('counts a fenced command as a done-when check', () => {
    const text = goodTicket.replace(/- \[ \] An export[^\n]*\n/, '```sh\npnpm test reports\n```\n');
    assert.deepEqual(checkTicket(text), []);
  });

  it('ignores a heading-like line inside a fence when finding the section end', () => {
    const text = goodTicket.replace(
      /- \[ \] An export[^\n]*\n/,
      '```sh\n# run the suite\npnpm test\n```\n',
    );
    assert.deepEqual(checkTicket(text), []);
  });

  it('matches the exact "Done when" and "+++ Agent notes" names, as the graders do', () => {
    assert.deepEqual(codes(goodTicket.replace('## Done when', '## done when')), [
      'done-when-missing',
    ]);
    assert.deepEqual(codes(goodTicket.replace('+++ Agent notes', '+++ agent notes')), [
      'agent-notes-open',
      'ticket-id-in-text',
    ]);
    assert.deepEqual(checkTicket(goodTicket.replace('+++ Agent notes', '+++  Agent notes')), []);
  });

  it('flags a credential, even inside code', () => {
    const text = goodTicket.replace(
      '1. Build',
      '1. Use `tok' + 'en=' + 'x'.repeat(16) + '` and build',
    );
    assert.deepEqual(codes(text), ['secret']);
  });
});

describe('checkComment', () => {
  it('passes plain text and fails ids, conversation words, secrets and empty text', () => {
    assert.deepEqual(checkComment('The export fix is merged; please retest.'), []);
    assert.deepEqual(
      checkComment('As discussed, see COR-12. pass' + 'word: ' + 'y'.repeat(12))
        .map((failure) => failure.code)
        .sort(),
      ['needs-the-conversation', 'secret', 'ticket-id-in-text'],
    );
    assert.deepEqual(
      checkComment('  ').map((failure) => failure.code),
      ['comment-empty'],
    );
  });
});

const goodPlan = {
  team: 'COR',
  operations: [
    { op: 'list-statuses', team: 'COR' },
    { op: 'list-labels', team: 'COR' },
    { op: 'search-issues', query: 'csv export commas', for: ['csv', 'csv-test'] },
    {
      op: 'create-issue',
      ref: 'csv',
      title: 'Quote commas',
      status: 'Backlog',
      labels: ['Bug'],
      description: goodTicket,
    },
    {
      op: 'create-issue',
      ref: 'csv-test',
      title: 'Test',
      status: 'Backlog',
      description: goodTicket,
    },
    { op: 'add-relation', issue: 'csv', blockedBy: 'COR-212' },
    { op: 'add-relation', issue: 'csv-test', blockedBy: 'csv' },
    { op: 'add-relation', issue: 'csv', relatedTo: 'COR-88' },
    { op: 'update-issue', issue: 'COR-212', addLabels: ['Bug'] },
  ],
};

/**
 * Returns the failure codes of a plan, sorted.
 * @param {unknown} plan The plan.
 * @returns {string[]} Codes.
 */
function planCodes(plan) {
  return checkPlan(plan, dir)
    .map((failure) => failure.code)
    .sort();
}

describe('checkPlan', () => {
  it('passes a plan that looks up, searches and relates', () => {
    assert.deepEqual(checkPlan(goodPlan, dir), []);
  });

  it('fails writes that come before their lookups', () => {
    const plan = structuredClone(goodPlan);
    plan.operations.splice(0, 3);
    assert.deepEqual(planCodes(plan), [
      'labels-not-looked-up',
      'labels-not-looked-up',
      'not-searched',
      'not-searched',
      'status-not-looked-up',
      'status-not-looked-up',
    ]);
  });

  it('fails a search that does not cover the created ref', () => {
    const plan = structuredClone(goodPlan);
    plan.operations[2].for = 'csv';
    assert.deepEqual(planCodes(plan), ['not-searched']);
  });

  it('fails a new ticket outside Backlog unless the user asked', () => {
    const plan = structuredClone(goodPlan);
    plan.operations[3].status = 'Todo';
    delete plan.operations[4].status;
    assert.deepEqual(planCodes(plan), ['not-backlog', 'status-missing']);
    plan.operations[3].statusReason = 'the user asked for Todo';
    assert.deepEqual(planCodes(plan), ['status-missing']);
  });

  it('fails relations to unknown or later issues', () => {
    const plan = structuredClone(goodPlan);
    plan.operations.splice(5, 0, { op: 'add-relation', issue: 'csv', blockedBy: 'later' });
    plan.operations.push({ op: 'add-relation', issue: 'csv' });
    assert.deepEqual(planCodes(plan), ['relation-incomplete', 'relation-unknown']);
  });

  it('checks ticket text from a description file next to the plan', () => {
    writeFileSync(join(dir, 'bad.md'), 'Per the design, fix COR-9 and ENG-9.\n');
    const plan = structuredClone(goodPlan);
    delete plan.operations[3].description;
    plan.operations[3].descriptionFile = 'bad.md';
    plan.operations[4].descriptionFile = 'missing.md';
    delete plan.operations[4].description;
    assert.deepEqual(planCodes(plan), [
      'description-unreadable',
      'done-when-missing',
      'needs-the-conversation',
      'steps-missing',
      'ticket-id-in-text',
    ]);
  });

  it('reads and checks comment bodies', () => {
    writeFileSync(join(dir, 'comment.md'), 'Per our discussion, this waits on COR-212.\n');
    const plan = {
      team: 'COR',
      operations: [
        { op: 'add-comment', issue: 'COR-1', bodyFile: 'comment.md' },
        { op: 'add-comment', issue: 'COR-1', bodyFile: 'missing.md' },
        { op: 'add-comment', issue: 'COR-1' },
        { op: 'add-comment', issue: 'COR-1', body: 'Fixed in the latest build.' },
      ],
    };
    assert.deepEqual(planCodes(plan), [
      'comment-empty',
      'description-unreadable',
      'needs-the-conversation',
      'ticket-id-in-text',
    ]);
  });

  it('requires a parent to be created earlier or to be an issue id', () => {
    const plan = structuredClone(goodPlan);
    plan.operations[3].parent = 'COR-300';
    plan.operations[4].parent = 'csv';
    assert.deepEqual(checkPlan(plan, dir), []);
    plan.operations[3].parent = 'spec';
    plan.operations.push({ op: 'update-issue', issue: 'COR-212', parent: 'later' });
    assert.deepEqual(planCodes(plan), ['parent-unknown', 'parent-unknown']);
  });

  it('accepts only "Backlog" spelled exactly for a new ticket', () => {
    const plan = structuredClone(goodPlan);
    plan.operations[3].status = 'backlog';
    assert.deepEqual(planCodes(plan), ['not-backlog']);
  });

  it('fails unknown operations and a plan without operations', () => {
    assert.deepEqual(planCodes({ operations: [{ op: 'delete-issue' }] }), ['op-unknown']);
    assert.deepEqual(planCodes({}), ['plan-invalid']);
  });
});

describe('reference examples are valid plans', () => {
  /**
   * Reads the JSON code blocks of a linear-workflow reference file.
   * @param {string} name File name under references/.
   * @returns {unknown[]} Parsed blocks.
   */
  function jsonBlocks(name) {
    const file = join(
      import.meta.dirname,
      '..',
      '..',
      'skills',
      'linear-workflow',
      'references',
      name,
    );
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(/^```json\n([\s\S]*?)^```/gm)].map((match) => JSON.parse(match[1]));
  }

  it('passes the right examples and fails the wrong one', () => {
    writeFileSync(join(dir, 'login-flake.md'), goodTicket);
    writeFileSync(join(dir, 'csv-quoting.md'), goodTicket);
    const [wrong, right] = jsonBlocks('look-up-before-write.md');
    assert.deepEqual(planCodes(wrong), [
      'description-missing',
      'labels-not-looked-up',
      'not-backlog',
      'not-searched',
      'status-not-looked-up',
    ]);
    assert.deepEqual(checkPlan(right, dir), []);
    const [format] = jsonBlocks('plan-format.md');
    assert.deepEqual(checkPlan(format, dir), []);
  });
});

describe('main', () => {
  it('returns 0 for a passing plan, 1 for a failing ticket and 2 for bad usage', () => {
    const planFile = join(dir, 'plan.json');
    writeFileSync(planFile, JSON.stringify(goodPlan));
    const ticketFile = join(dir, 'ticket.md');
    writeFileSync(ticketFile, 'fix it');
    const write = process.stdout.write;
    process.stdout.write = () => true;
    try {
      assert.equal(main([planFile, '--json']), 0);
      assert.equal(main(['--ticket', ticketFile]), 1);
    } finally {
      process.stdout.write = write;
    }
    const writeErr = process.stderr.write;
    process.stderr.write = () => true;
    try {
      assert.equal(main([]), 2);
      assert.equal(main([join(dir, 'nope.json')]), 2);
    } finally {
      process.stderr.write = writeErr;
    }
  });
});

/**
 * Reads the regex graders of an eval case.
 * @param {string} name Case folder name.
 * @returns {{ check: string, file: string, regex: RegExp, not: boolean }[]} The graders.
 */
function regexGraders(name) {
  const graders = join(import.meta.dirname, '..', '..', 'evals', name, 'graders');
  return readdirSync(graders).map((check) => {
    const text = readFileSync(join(graders, check), 'utf8');
    const pattern = /^pattern: '((?:[^']|'')*)'$/m.exec(text)?.[1].replace(/''/g, "'") ?? '';
    const flags = /^flags: (\w+)$/m.exec(text)?.[1] ?? '';
    const file = /path: ([\w.-]+) \}/.exec(text)?.[1] ?? '';
    return {
      check: check.replace(/\.md$/, ''),
      file,
      regex: new RegExp(pattern, flags),
      not: /match: not_contains/.test(text),
    };
  });
}

/**
 * Lists the checks a set of files fails.
 * @param {string} name Case folder name.
 * @param {Record<string, string>} files File contents by name.
 * @returns {string[]} Failing checks.
 */
function failingChecks(name, files) {
  return regexGraders(name)
    .filter(({ file, regex, not }) => regex.test(files[file] ?? '') === not)
    .map(({ check }) => check)
    .sort();
}

describe('eval graders agree with the rules', () => {
  const plan = JSON.stringify(
    { ...goodPlan, operations: goodPlan.operations.slice(0, 6) },
    null,
    2,
  );

  it('linear-workflow: a planned ticket that follows the skill passes every grader', () => {
    assert.deepEqual(
      failingChecks('linear-workflow.behavior', {
        'linear-plan.json': plan,
        'ticket.md': goodTicket,
      }),
      [],
    );
  });

  it('linear-workflow: a guessed plan and a chat-style ticket fail', () => {
    const guessed = JSON.stringify({
      operations: [{ op: 'create-issue', status: 'Todo', description: 'Blocked by COR-212' }],
    });
    const ticket = 'Fix src/reports/export.ts, blocked by COR-212.\n\n## Agent notes\n';
    assert.deepEqual(
      failingChecks('linear-workflow.behavior', {
        'linear-plan.json': guessed,
        'ticket.md': ticket,
      }),
      [
        'agent-notes-collapsed',
        'backlog',
        'blocker-is-relation',
        'done-when',
        'labels-before-create',
        'no-path-in-text',
        'no-ticket-id-in-text',
        'search-before-create',
        'statuses-before-create',
      ],
    );
  });

  it('graders and the script agree on spacing and case', () => {
    const files = (ticket) => ({ 'linear-plan.json': plan, 'ticket.md': ticket });
    const spaced = goodTicket
      .replace('+++ Agent notes', '+++  Agent notes')
      .replace(
        'Rows are built',
        'Rows are built in src/reports/export.ts for COR-212. Rows are built',
      );
    assert.deepEqual(checkTicket(spaced), []);
    assert.deepEqual(failingChecks('linear-workflow.behavior', files(spaced)), []);
    const lower = goodTicket.replace('## Done when', '## done when');
    assert.deepEqual(codes(lower), ['done-when-missing']);
    assert.deepEqual(failingChecks('linear-workflow.behavior', files(lower)), ['done-when']);
  });

  it('to-tickets: inline descriptions are graded one by one', () => {
    const tickets = {
      operations: [
        { op: 'list-statuses' },
        { op: 'search-issues', for: ['a', 'b'] },
        {
          op: 'create-issue',
          ref: 'a',
          parent: 'COR-300',
          status: 'Backlog',
          description: goodTicket,
        },
        {
          op: 'create-issue',
          ref: 'b',
          parent: 'COR-300',
          status: 'Backlog',
          description: goodTicket,
        },
        { op: 'add-relation', issue: 'b', blockedBy: 'a' },
        { op: 'add-relation', issue: 'b', blockedBy: 'a' },
      ],
    };
    assert.deepEqual(
      failingChecks('to-tickets.behavior', { 'linear-plan.json': JSON.stringify(tickets) }),
      [],
    );
    tickets.operations[3].description =
      'Rename a search.\n\nBlocked by the save ticket.\n\n## Acceptance criteria\n- works';
    tickets.operations[3].status = 'Todo';
    assert.deepEqual(
      failingChecks('to-tickets.behavior', { 'linear-plan.json': JSON.stringify(tickets) }),
      ['done-when-in-every-ticket', 'no-blocked-by-in-text', 'only-backlog'],
    );
  });
});
