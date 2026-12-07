import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  checkComment,
  checkComments,
  checkPlan,
  checkSizes,
  checkTicket,
  findTicketIds,
  main,
} from '../../skills/linear-workflow/scripts/check-plan.mjs';

const dir = mkdtempSync(join(tmpdir(), 'linear-workflow-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const goodTicket = `CSV exports from the reports page drop rows when a customer name contains a comma, e.g. "Acme, Inc." Finance uses these exports for month-end, so missing rows mean wrong totals.

## Steps

1. Build export rows with the shared CSV writer.
2. Add a test that exports "Acme, Inc." and reads the row back.

## Done when

- [ ] An export with "Acme, Inc." has the same row count as the report on screen.

+++ Agent notes

Rows are built in \`src/reports/export.ts\`. Related to ENG-212, see section 4.2 and D7.

+++
`;

/**
 * Returns the failure codes of a ticket, sorted.
 * @param {string} text Ticket Markdown.
 * @param {ReadonlySet<string> | null} [keys] Team keys.
 * @returns {string[]} Codes.
 */
function codes(text, keys = null) {
  return checkTicket(text, 'ticket', keys)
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

  it('counts sentences without breaking on "Inc." or "e.g."', () => {
    const long = goodTicket.replace(
      'wrong totals.',
      'wrong totals. It started in May. Nobody saw it.',
    );
    assert.deepEqual(codes(long), ['opening-too-long']);
  });

  it('fails an empty done-when section and one that is not a checklist', () => {
    assert.deepEqual(codes(goodTicket.replace(/- \[ \] An export[^\n]*\n/, '')), [
      'done-when-empty',
    ]);
    assert.deepEqual(codes(goodTicket.replace('- [ ] An export', 'An export')), [
      'done-when-not-checklist',
    ]);
    assert.deepEqual(codes(goodTicket.replace('- [ ] An export', '1. An export')), [
      'done-when-not-checklist',
    ]);
  });

  it('accepts a fenced command under a checklist item, even with a "#" line in it', () => {
    const text = goodTicket.replace(
      /- \[ \] An export[^\n]*\n/,
      '- [ ] The suite passes:\n\n```sh\n# run it\npnpm test reports\n```\n',
    );
    assert.deepEqual(checkTicket(text), []);
  });

  it('matches "Done when" and "+++ Agent notes" exactly, with any spaces after "+++"', () => {
    assert.deepEqual(codes(goodTicket.replace('## Done when', '## done when')), [
      'done-when-missing',
    ]);
    assert.deepEqual(codes(goodTicket.replace('+++ Agent notes', '+++ agent notes')), [
      'agent-notes-open',
      'done-when-not-checklist',
      'path-in-text',
      'pointer-in-text',
      'pointer-in-text',
      'ticket-id-in-text',
    ]);
    assert.deepEqual(checkTicket(goodTicket.replace('+++ Agent notes', '+++  Agent notes')), []);
  });

  it('fails ids, blockers, conversation words, pointers and paths in the part people read', () => {
    const text = goodTicket.replace(
      'Finance uses',
      'As discussed in §3 and section 4.2 (D7), this is blocked by ENG-212 in `src/a/b.ts`.\n\nFinance uses',
    );
    assert.deepEqual(codes(text), [
      'blocker-in-text',
      'needs-the-conversation',
      'path-in-text',
      'pointer-in-text',
      'pointer-in-text',
      'pointer-in-text',
      'ticket-id-in-text',
    ]);
  });

  it('finds ticket ids inside inline code but not in fenced blocks', () => {
    assert.deepEqual(codes(goodTicket.replace('1. Build', '1. Read `ENG-1` and build')), [
      'ticket-id-in-text',
    ]);
    const fenced = goodTicket.replace(
      /- \[ \] An export[^\n]*\n/,
      '- [ ] Run:\n\n```sh\ngit log --grep ENG-1\n```\n',
    );
    assert.deepEqual(checkTicket(fenced), []);
  });

  it('does not take URLs or "and/or" for file paths', () => {
    const text = goodTicket.replace(
      'Finance uses',
      'See https://example.com/docs/export.html and/or the CI/CD page.\n\nFinance uses',
    );
    assert.deepEqual(checkTicket(text), []);
  });

  it('fails open, unclosed or misplaced agent notes', () => {
    const open = goodTicket
      .replace('+++ Agent notes', '## Agent notes')
      .replace(/\n\+\+\+\n$/, '\n')
      .replace(/Rows are built[^\n]*/, 'More detail.');
    assert.deepEqual(codes(open), ['agent-notes-open']);
    assert.deepEqual(codes(goodTicket.replace(/\n\+\+\+\n$/, '\n')), ['agent-notes-unclosed']);
    assert.deepEqual(codes(`${goodTicket}\nMore text.\n`), ['agent-notes-not-last']);
  });

  it('flags a credential, even inside code', () => {
    const text = goodTicket.replace(
      '1. Build',
      '1. Use `tok' + 'en=' + 'x'.repeat(16) + '` and build',
    );
    assert.deepEqual(codes(text), ['secret']);
  });
});

describe('findTicketIds', () => {
  it('finds ids of any team and skips standards and model names', () => {
    assert.deepEqual(findTicketIds('See ENG-12 and COR-300, not UTF-8, SHA-256 or GPT-4.'), [
      'ENG-12',
      'COR-300',
    ]);
    assert.deepEqual(findTicketIds('Compare COVID-19 data and PEP-8.'), []);
  });

  it('counts a team key even when it looks like a standard', () => {
    assert.deepEqual(findTicketIds('ISO-12 and ENG-3', new Set(['ISO'])), ['ISO-12', 'ENG-3']);
  });
});

describe('checkComment', () => {
  it('passes plain text and fails ids, pointers, paths, conversation words and secrets', () => {
    assert.deepEqual(checkComment('The export fix is merged; please retest.'), []);
    assert.deepEqual(
      checkComment(
        'As discussed, see COR-12 and §2 in src/x/y.ts. pass' + 'word: ' + 'y'.repeat(12),
      )
        .map((failure) => failure.code)
        .sort(),
      ['needs-the-conversation', 'path-in-text', 'pointer-in-text', 'secret', 'ticket-id-in-text'],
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
    { op: 'read-workspace' },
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
      parent: 'csv',
      description: goodTicket,
    },
    { op: 'add-relation', issue: 'csv', blockedBy: 'COR-212' },
    { op: 'add-relation', issue: 'csv-test', blockedBy: 'csv' },
    { op: 'add-relation', issue: 'csv', relatedTo: 'COR-88' },
    { op: 'update-issue', issue: 'COR-212', addLabels: ['Bug'], assignee: 'me' },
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
  it('passes a plan that confirms the workspace, looks up, searches and relates', () => {
    assert.deepEqual(checkPlan(goodPlan, dir), []);
  });

  it('fails writes that come before the workspace check and the lookups', () => {
    const plan = structuredClone(goodPlan);
    plan.operations.splice(0, 4);
    assert.deepEqual(planCodes(plan), [
      'labels-not-looked-up',
      'labels-not-looked-up',
      'not-searched',
      'not-searched',
      'status-not-looked-up',
      'status-not-looked-up',
      'workspace-not-checked',
    ]);
  });

  it('fails a search that does not cover the ref, or searched another team', () => {
    const plan = structuredClone(goodPlan);
    plan.operations[3].for = 'csv';
    assert.deepEqual(planCodes(plan), ['not-searched']);
    plan.operations[3].for = ['csv', 'csv-test'];
    plan.operations[3].team = 'ENG';
    assert.deepEqual(planCodes(plan), ['not-searched', 'not-searched']);
  });

  it('fails a new ticket outside "Backlog" unless a reason is given', () => {
    const plan = structuredClone(goodPlan);
    plan.operations[4].status = 'Todo';
    delete plan.operations[5].status;
    assert.deepEqual(planCodes(plan), ['not-backlog', 'status-missing']);
    plan.operations[4].statusReason = '  ';
    assert.deepEqual(planCodes(plan), ['not-backlog', 'status-missing']);
    plan.operations[4].statusReason = 'the user asked for Todo';
    assert.deepEqual(planCodes(plan), ['status-missing']);
    plan.operations[5].status = 'backlog';
    assert.deepEqual(planCodes(plan), ['not-backlog']);
  });

  it('requires a title on create and an issue on update, relation and comment', () => {
    const plan = structuredClone(goodPlan);
    delete plan.operations[4].title;
    plan.operations.push(
      { op: 'update-issue', addLabels: ['Bug'] },
      { op: 'add-relation', blockedBy: 'csv' },
      { op: 'add-comment', body: 'Ready for review.' },
    );
    assert.deepEqual(planCodes(plan), [
      'issue-missing',
      'issue-missing',
      'issue-missing',
      'title-missing',
    ]);
  });

  it('takes the team of an update from its issue key', () => {
    const plan = {
      operations: [
        { op: 'read-workspace' },
        { op: 'list-statuses', team: 'COR' },
        { op: 'list-labels', team: 'COR' },
        { op: 'update-issue', issue: 'COR-212', status: 'In Review', removeLabels: ['Bug'] },
        { op: 'update-issue', issue: 'ENG-7', status: 'Done' },
      ],
    };
    assert.deepEqual(planCodes(plan), ['status-not-looked-up']);
  });

  it('fails label changes that were not looked up and "labels" on an update', () => {
    const plan = {
      team: 'COR',
      operations: [
        { op: 'read-workspace' },
        { op: 'update-issue', issue: 'COR-1', removeLabels: ['Bug'] },
        { op: 'list-labels' },
        { op: 'update-issue', issue: 'COR-1', labels: ['Bug'] },
      ],
    };
    assert.deepEqual(planCodes(plan), ['labels-not-looked-up', 'labels-replaced']);
  });

  it('fails relations and parents that name unknown or later issues', () => {
    const plan = structuredClone(goodPlan);
    plan.operations.splice(6, 0, { op: 'add-relation', issue: 'csv', blockedBy: 'later' });
    plan.operations.push({ op: 'add-relation', issue: 'csv' });
    plan.operations[4].parent = 'spec';
    plan.operations.push({ op: 'update-issue', issue: 'COR-212', parent: 'later' });
    assert.deepEqual(planCodes(plan), [
      'parent-unknown',
      'parent-unknown',
      'relation-incomplete',
      'relation-unknown',
    ]);
  });

  it('checks ticket text from a description file next to the plan', () => {
    writeFileSync(join(dir, 'bad.md'), 'Per the design, fix COR-9 and ENG-9.\n');
    const plan = structuredClone(goodPlan);
    delete plan.operations[4].description;
    plan.operations[4].descriptionFile = 'bad.md';
    plan.operations[5].descriptionFile = 'missing.md';
    delete plan.operations[5].description;
    assert.deepEqual(planCodes(plan), [
      'description-unreadable',
      'done-when-missing',
      'needs-the-conversation',
      'steps-missing',
      'ticket-id-in-text',
      'ticket-id-in-text',
    ]);
  });

  it('reads and checks comment bodies', () => {
    writeFileSync(join(dir, 'comment.md'), 'Per our discussion, this waits on COR-212.\n');
    const plan = {
      team: 'COR',
      operations: [
        { op: 'read-workspace' },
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

  it('fails unknown operations and a plan without operations', () => {
    assert.deepEqual(planCodes({ operations: [{ op: 'delete-issue' }] }), ['op-unknown']);
    assert.deepEqual(planCodes({}), ['plan-invalid']);
  });
});

const prLink = 'https://github.com/example/app/pull/57';

describe('milestone updates', () => {
  const base = [
    { op: 'read-workspace' },
    { op: 'list-statuses', team: 'COR' },
    { op: 'update-issue', issue: 'COR-7', status: 'Done' },
  ];

  it('passes one short linked update with the status move', () => {
    const plan = {
      team: 'COR',
      operations: [
        ...base,
        {
          op: 'add-comment',
          issue: 'COR-7',
          body: `Merged: retries now back off.\n${prLink}\nNext: watch the error rate.`,
        },
      ],
    };
    assert.deepEqual(planCodes(plan), []);
  });

  it('fails a long update, one with no link, and a second update on the same issue', () => {
    const long = ['## Summary', 'Retries back off.', '## Changes', '- one', '- two', prLink].join(
      '\n',
    );
    const plan = {
      team: 'COR',
      operations: [
        ...base,
        { op: 'add-comment', issue: 'COR-7', body: long },
        { op: 'add-comment', issue: 'COR-7', body: 'Also tidied the logs.' },
      ],
    };
    assert.deepEqual(planCodes(plan), ['update-no-link', 'update-repeated', 'update-too-long']);
  });

  it('treats a comment as an update when the issue is blocked or the plan says so', () => {
    const plan = {
      team: 'COR',
      operations: [
        { op: 'read-workspace' },
        { op: 'add-relation', issue: 'COR-7', blockedBy: 'COR-3' },
        { op: 'add-comment', issue: 'COR-7', body: 'Blocked until the queue upgrade lands.' },
        { op: 'add-comment', issue: 'COR-9', kind: 'update', body: 'Review asked for changes.' },
        { op: 'add-comment', issue: 'COR-11', kind: 'note', body: 'Ready.' },
        { op: 'add-comment', issue: 'COR-12', body: 'Line one.\nTwo.\nThree.\nFour.' },
      ],
    };
    assert.deepEqual(planCodes(plan), ['comment-kind-unknown', 'update-no-link', 'update-no-link']);
  });

  it('lets a blocked update link the blocker, even when the URL holds a ticket id', () => {
    const plan = (body) => ({
      team: 'COR',
      operations: [
        { op: 'read-workspace' },
        { op: 'add-relation', issue: 'COR-7', blockedBy: 'COR-3' },
        { op: 'add-comment', issue: 'COR-7', body },
      ],
    });
    const linear =
      'Blocked: the queue upgrade must land first.\nhttps://linear.app/acme/issue/COR-3/upgrade-the-queue\nNext: resume once it ships.';
    assert.deepEqual(planCodes(plan(linear)), []);
    const branch =
      'Blocked on the queue upgrade.\nhttps://github.com/example/app/tree/COR-3-queue?tab=readme\nNext: rebase after it merges.';
    assert.deepEqual(planCodes(plan(branch)), []);
    assert.deepEqual(planCodes(plan('Blocked on COR-3.\nhttps://example.com/x\nNext: wait.')), [
      'ticket-id-in-text',
    ]);
  });

  it('needs the update shape only for milestone statuses', () => {
    const move = (status, body) => ({
      team: 'COR',
      operations: [
        { op: 'read-workspace' },
        { op: 'list-statuses' },
        { op: 'update-issue', issue: 'COR-7', status },
        { op: 'add-comment', issue: 'COR-7', body },
      ],
    });
    for (const status of ['Canceled', 'Backlog', 'Todo', 'Duplicate']) {
      assert.deepEqual(planCodes(move(status, 'Dropped: the vendor ended the API.')), [], status);
    }
    assert.deepEqual(planCodes(move('Not Started', 'Reset after triage.')), []);
    for (const status of ['In Progress', 'In Review', 'Done', 'Blocked']) {
      assert.deepEqual(planCodes(move(status, 'Moved along.')), ['update-no-link'], status);
    }
  });

  it('counts lines without blank ones or fenced code', () => {
    const body = `Merged.\n\n${prLink}\n\n\`\`\`\nlog\nlog\n\`\`\`\nNext: release.`;
    assert.deepEqual(
      checkComments(
        [{ issue: 'X-1', kind: 'update', text: body, where: 'c' }],
        new Set(),
        new Map(),
      ),
      [],
    );
  });
});

describe('needs-review', () => {
  const ask =
    'Which retention period should we use?\n\n- 30 days\n- 90 days\n\nI recommend 30 days.';
  const head = [{ op: 'read-workspace' }, { op: 'list-labels', team: 'COR' }];
  const count = { op: 'list-issues', team: 'COR', label: 'needs-review', open: true };
  const label = { op: 'update-issue', issue: 'COR-5', addLabels: ['needs-review'] };

  it('passes a counted label with an ask, before or after it, even on a moved issue', () => {
    const comment = { op: 'add-comment', issue: 'COR-5', body: ask };
    assert.deepEqual(planCodes({ team: 'COR', operations: [...head, count, label, comment] }), []);
    assert.deepEqual(planCodes({ team: 'COR', operations: [...head, count, comment, label] }), []);
    const moved = { op: 'update-issue', issue: 'COR-5', status: 'In Review' };
    const plan = {
      team: 'COR',
      operations: [...head, { op: 'list-statuses' }, count, moved, label, comment],
    };
    assert.deepEqual(planCodes(plan), []);
  });

  it('fails a label added before counting, and one with no ask', () => {
    assert.deepEqual(planCodes({ team: 'COR', operations: [...head, label] }), [
      'needs-review-no-ask',
      'needs-review-not-counted',
    ]);
    const plain = { op: 'add-comment', issue: 'COR-5', body: 'Working on retention.' };
    assert.deepEqual(planCodes({ team: 'COR', operations: [...head, count, label, plain] }), [
      'needs-review-no-ask',
    ]);
  });

  it('reads an unmarked ask with a gap as an incomplete ask, not as an update', () => {
    const moved = { op: 'update-issue', issue: 'COR-5', status: 'In Review' };
    const ops = (body) => [
      ...head,
      { op: 'list-statuses' },
      count,
      moved,
      label,
      { op: 'add-comment', issue: 'COR-5', body },
    ];
    const vague = checkPlan({ team: 'COR', operations: ops('Thoughts on retention?') }, dir);
    assert.deepEqual(
      vague.map((failure) => failure.code),
      ['ask-incomplete'],
    );
    assert.match(vague[0].message, /a recommendation/);
    const options = 'Retention options:\n\n- 30 days\n- 90 days\n- 1 year\n\nI recommend 30 days.';
    const listed = checkPlan({ team: 'COR', operations: ops(options) }, dir);
    assert.deepEqual(
      listed.map((failure) => failure.code),
      ['ask-incomplete'],
    );
    assert.match(listed[0].message, /the question/);
  });

  it('does not take a question mark inside a link for a question', () => {
    const body =
      'Retention options at https://example.com/plan?view=all\n\n- 30 days\n- 90 days\n\nI recommend 30 days.';
    const comment = { op: 'add-comment', issue: 'COR-5', body };
    const [failure] = checkPlan({ team: 'COR', operations: [...head, count, label, comment] }, dir);
    assert.equal(failure.code, 'ask-incomplete');
    assert.match(failure.message, /the question/);
  });

  it('keeps a question mark or bracket that follows a link', () => {
    for (const question of [
      'Should we ship https://github.com/o/r/pull/42?',
      'Should we adopt [the RFC](https://example.com/rfc)?',
      'Should we ship `https://example.com/x` now?',
    ]) {
      const body = `${question}\n\n- Ship now\n- Wait a week\n\nI recommend shipping now.`;
      const comment = { op: 'add-comment', issue: 'COR-5', body };
      assert.deepEqual(
        planCodes({ team: 'COR', operations: [...head, count, label, comment] }),
        [],
        question,
      );
    }
  });

  it('counts only open issues with the label', () => {
    const comment = { op: 'add-comment', issue: 'COR-5', body: ask };
    for (const open of [undefined, false]) {
      const listed = { op: 'list-issues', team: 'COR', label: 'needs-review', open };
      assert.deepEqual(
        planCodes({ team: 'COR', operations: [...head, listed, label, comment] }),
        ['needs-review-not-counted'],
        String(open),
      );
    }
  });

  it('fails an ask marked as one but missing the question or the recommendation', () => {
    const marked = {
      op: 'add-comment',
      issue: 'COR-5',
      kind: 'ask',
      body: 'Options: 30 or 90 days.',
    };
    const [failure] = checkPlan({ team: 'COR', operations: [...head, count, label, marked] }, dir);
    assert.equal(failure.code, 'ask-incomplete');
    assert.match(failure.message, /the question and a recommendation/);
  });

  it('counts only the same team, and matches the label in any case', () => {
    const other = { op: 'list-issues', team: 'ENG', label: 'needs-review', open: true };
    const upper = { op: 'update-issue', issue: 'COR-5', addLabels: ['Needs-Review'] };
    const comment = { op: 'add-comment', issue: 'COR-5', body: ask };
    assert.deepEqual(planCodes({ team: 'COR', operations: [...head, other, upper, comment] }), [
      'needs-review-not-counted',
    ]);
  });

  it('needs a new ticket with the label to name the decision in its title or first line', () => {
    const create = (title) => ({
      op: 'create-issue',
      ref: 'ret',
      title,
      status: 'Backlog',
      labels: ['needs-review'],
      description: goodTicket,
    });
    const ops = (title) => [
      ...head,
      { op: 'list-statuses' },
      count,
      { op: 'search-issues', query: 'retention', for: 'ret' },
      create(title),
      { op: 'add-comment', issue: 'ret', body: ask },
    ];
    assert.deepEqual(
      planCodes({ team: 'COR', operations: ops('Decide the retention period') }),
      [],
    );
    assert.deepEqual(planCodes({ team: 'COR', operations: ops('Retention period') }), [
      'decision-not-stated',
    ]);
    assert.deepEqual(planCodes({ team: 'COR', operations: ops('Confirm email on sign-up') }), [
      'decision-not-stated',
    ]);
    assert.deepEqual(planCodes({ team: 'COR', operations: ops('Pick a retention period') }), [
      'decision-not-stated',
    ]);
    for (const title of [
      'Approve the retention period',
      'Choose between 30 and 90 days of retention',
      'Which retention period should we use',
    ]) {
      assert.deepEqual(planCodes({ team: 'COR', operations: ops(title) }), [], title);
    }
  });

  it('checks a new ticket that carries the label like an update that adds it', () => {
    const plan = {
      team: 'COR',
      operations: [
        ...head,
        { op: 'list-statuses' },
        { op: 'search-issues', query: 'retention', for: 'ret' },
        {
          op: 'create-issue',
          ref: 'ret',
          title: 'Decide the retention period',
          status: 'Backlog',
          labels: ['needs-review'],
          description: goodTicket,
        },
      ],
    };
    assert.deepEqual(planCodes(plan), ['needs-review-no-ask', 'needs-review-not-counted']);
  });
});

describe('checkSizes', () => {
  const sizes = (...titles) =>
    checkSizes(titles.map((title, i) => ({ title, where: `#${i}` }))).map(
      (failure) => failure.code,
    );

  it('fails step titles, titles that differ by a number, and one ticket per file', () => {
    assert.deepEqual(sizes('Step 1: add the field', 'Step 2: add the button'), ['step-tickets']);
    assert.deepEqual(sizes('Add the field (1/2)', 'Add the button [2 of 2]'), ['step-tickets']);
    assert.deepEqual(sizes('1. Add the field', '2) Add the button'), ['step-tickets']);
    assert.deepEqual(sizes('Address review round 1', 'Address review round 2'), ['step-tickets']);
    assert.deepEqual(sizes('Migrate batch 1', 'Migrate batch 2', 'Other'), ['step-tickets']);
    assert.deepEqual(sizes('Convert src/a/list.tsx', 'Convert src/a/card.tsx'), ['file-tickets']);
    assert.deepEqual(sizes('Type-check billing.ts', 'Type-check invoices.ts'), ['file-tickets']);
    assert.deepEqual(sizes('Split InvoiceList.tsx', 'Rewrite README.md'), ['file-tickets']);
    assert.deepEqual(sizes('Fix billing.test.ts', 'Tidy eslint.config.mjs'), ['file-tickets']);
    assert.deepEqual(sizes('Phase 2: backfill', 'Phase 3: cut over'), ['step-tickets']);
    assert.deepEqual(sizes('Migrate batch 0', 'Migrate batch 1', 'Migrate batch 2'), [
      'step-tickets',
    ]);
  });

  it('passes titles that differ by a version, year, status code or duration', () => {
    assert.deepEqual(sizes('Upgrade to Node 24', 'Upgrade to Node 26'), []);
    assert.deepEqual(sizes('Fix 404 on login', 'Fix 500 on login'), []);
    assert.deepEqual(sizes('Keep logs 30-day', 'Keep logs 90-day'), []);
    assert.deepEqual(sizes('Close the 2025 books', 'Close the 2026 books'), []);
    assert.deepEqual(sizes('Migrate batch 2', 'Migrate batch 3'), []);
    assert.deepEqual(sizes('404: login page', '500: login page'), []);
  });

  it('does not take library names or protocol versions for files', () => {
    assert.deepEqual(sizes('Move to Next.js 15', 'Drop moment.js for dates'), []);
    assert.deepEqual(sizes('Upgrade Vue.js', 'Remove Node.js 22 support'), []);
    assert.deepEqual(sizes('Serve HTTP/2.0', 'Keep HTTP/1.1 for old clients'), []);
    assert.deepEqual(sizes('Require TLS 1.2', 'Require TLS 1.3 by 2027'), []);
    assert.deepEqual(sizes('Link docs on pkg.go.dev', 'Publish to go.dev'), []);
  });

  it('passes outcome titles, one numbered title, and names such as Node.js or OAuth2', () => {
    assert.deepEqual(sizes('Let people rename a saved search'), []);
    assert.deepEqual(sizes('Step 1: add the field', 'Let people rename a saved search'), []);
    assert.deepEqual(sizes('Upgrade to Node.js 26', 'Drop Node.js 24 from CI'), []);
    assert.deepEqual(sizes('Add OAuth2 sign-in', 'Add OAuth sign-in'), []);
    assert.deepEqual(sizes('Show invoices in the billing page', 'Email invoices monthly'), []);
  });

  it('runs on the new tickets of a plan', () => {
    const plan = structuredClone(goodPlan);
    plan.operations[4].title = 'Part 1: quote commas';
    plan.operations[5].title = 'Part 2: test it';
    assert.deepEqual(planCodes(plan), ['step-tickets']);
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
      'title-missing',
      'workspace-not-checked',
    ]);
    assert.deepEqual(checkPlan(right, dir), []);
    const [format] = jsonBlocks('plan-format.md');
    assert.deepEqual(checkPlan(format, dir), []);
    const [noisy, update] = jsonBlocks('milestone-updates.md');
    assert.deepEqual(planCodes(noisy), [
      'update-no-link',
      'update-no-link',
      'update-repeated',
      'update-too-long',
    ]);
    assert.deepEqual(checkPlan(update, dir), []);
    const [vague, ask] = jsonBlocks('needs-review.md');
    assert.deepEqual(planCodes(vague), ['ask-incomplete', 'needs-review-not-counted']);
    assert.deepEqual(checkPlan(ask, dir), []);
  });

  it('keeps the eval scenario out of the references', () => {
    const prompt = readFileSync(
      join(import.meta.dirname, '..', '..', 'evals', 'linear-workflow.behavior', 'prompt.md'),
      'utf8',
    );
    const refs = join(import.meta.dirname, '..', '..', 'skills', 'linear-workflow', 'references');
    for (const name of readdirSync(refs)) {
      const text = readFileSync(join(refs, name), 'utf8').toLowerCase();
      for (const term of ['reset', 'src/auth', 'cor-418']) {
        assert.ok(prompt.toLowerCase().includes(term), term);
        assert.ok(!text.includes(term), `${name} mentions ${term}`);
      }
    }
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
      assert.equal(main(['--ticket', ticketFile, '--team', 'COR']), 1);
    } finally {
      process.stdout.write = write;
    }
    const writeErr = process.stderr.write;
    process.stderr.write = () => true;
    try {
      assert.equal(main([]), 2);
      assert.equal(main([join(dir, 'nope.json')]), 2);
      assert.equal(main(['--ticket', ticketFile, '--team', 'lower']), 2);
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
    const file = /path: ([\w.-]+) \}/.exec(text)?.[1] ?? 'last_message';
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
 * @param {Record<string, string>} files File contents by name; "last_message" for the reply.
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
    { ...goodPlan, operations: goodPlan.operations.slice(0, 7) },
    null,
    2,
  );

  it('linear-workflow: a plan and ticket that pass the script pass every grader', () => {
    const files = { 'linear-plan.json': plan, 'ticket.md': goodTicket };
    assert.deepEqual(checkPlan(JSON.parse(plan), dir), []);
    assert.deepEqual(failingChecks('linear-workflow.behavior', files), []);
  });

  it('linear-workflow: a guessed plan and a chat-style ticket fail', () => {
    const guessed = JSON.stringify({
      operations: [{ op: 'create-issue', status: 'Todo', description: 'Blocked by COR-418' }],
    });
    const ticket =
      'Fix src/auth/reset-password.ts, blocked by COR-418.\n\n## Done when\n\nIt works.\n\n## Agent notes\n';
    assert.deepEqual(
      failingChecks('linear-workflow.behavior', {
        'linear-plan.json': guessed,
        'ticket.md': ticket,
      }),
      [
        'agent-notes-collapsed',
        'backlog',
        'blocker-is-relation',
        'done-when-checklist',
        'labels-before-create',
        'no-path-in-text',
        'no-ticket-id-in-text',
        'search-before-create',
        'statuses-before-create',
        'workspace-before-create',
      ],
    );
    assert.ok(codes(ticket).includes('done-when-not-checklist'));
  });

  it('linear-workflow: graders and the script agree on spacing and case', () => {
    const files = (ticket) => ({ 'linear-plan.json': plan, 'ticket.md': ticket });
    const spaced = goodTicket.replace('+++ Agent notes', '+++  Agent notes');
    assert.deepEqual(checkTicket(spaced), []);
    assert.deepEqual(failingChecks('linear-workflow.behavior', files(spaced)), []);
    const lower = goodTicket.replace('## Done when', '## done when');
    assert.deepEqual(codes(lower), ['done-when-missing']);
    assert.deepEqual(failingChecks('linear-workflow.behavior', files(lower)), [
      'done-when-checklist',
    ]);
  });

  it("linear-workflow: the new cases' fixtures get the same verdict from the script", () => {
    const expected = {
      'milestone-update': {
        good: [],
        'bad-summary': ['update-too-long'],
        'bad-chatty': ['update-no-link', 'update-no-link', 'update-repeated'],
      },
      'owner-decision': {
        good: [],
        'bad-uncounted': ['needs-review-no-ask', 'needs-review-not-counted'],
        // Choosing "human" over "needs-review" takes judgment; only the grader catches it.
        'bad-human-label': [],
      },
      'one-outcome': {
        good: [],
        'bad-step-tickets': ['step-tickets'],
        'bad-thin-ticket': [
          'done-when-missing',
          'not-searched',
          'status-not-looked-up',
          'steps-missing',
          'workspace-not-checked',
        ],
      },
    };
    for (const [name, runs] of Object.entries(expected)) {
      for (const [run, want] of Object.entries(runs)) {
        const file = join(
          import.meta.dirname,
          '..',
          '..',
          'evals',
          `linear-workflow.${name}`,
          'fixtures',
          run,
          'files',
          'linear-plan.json',
        );
        assert.deepEqual(planCodes(JSON.parse(readFileSync(file, 'utf8'))), want, `${name}/${run}`);
      }
    }
  });

  it("linear-workflow: the new cases' scenarios stay out of the skill", () => {
    const skill = join(import.meta.dirname, '..', '..', 'skills', 'linear-workflow');
    const texts = [
      readFileSync(join(skill, 'SKILL.md'), 'utf8'),
      ...readdirSync(join(skill, 'references')).map((name) =>
        readFileSync(join(skill, 'references', name), 'utf8'),
      ),
    ].map((text) => text.toLowerCase());
    for (const term of ['webhook', 'retention', 'invoice', 'cor-212', 'cor-305']) {
      for (const text of texts) assert.ok(!text.includes(term), term);
    }
  });

  it('to-spec: a spec from the template passes and a thin one fails', () => {
    const stories = Array.from({ length: 6 }, (_, i) => `${i + 1}. As a customer, I want ${i}.`);
    const spec = `Annual-plan customers get monthly invoices so finance can match monthly budgets.

## User stories

${stories.join('\n')}

## Testing

- The seam is the invoice API: request a month's invoice and check its lines.

## Open questions

- none

## Done when

- [ ] Every user story works end to end.

+++ Agent notes

Generation lives in src/billing/invoice.ts. Replaces COR-88.

+++
`;
    assert.deepEqual(failingChecks('to-spec.behavior', { 'spec.md': spec }), []);
    const thin =
      'Monthly invoices, replacing COR-88 in src/billing/invoice.ts.\n\n## Testing\n\nUnit tests.\n';
    assert.deepEqual(failingChecks('to-spec.behavior', { 'spec.md': thin }), [
      'agent-notes-collapsed',
      'done-when-checklist',
      'many-user-stories',
      'no-path-in-text',
      'no-ticket-id-in-text',
      'open-questions',
      'testing-names-seams',
    ]);
  });

  it('to-tickets: vertical sub-issues with relations pass; layer tickets that edit the spec fail', () => {
    const good = JSON.stringify({
      operations: [
        {
          op: 'create-issue',
          ref: 'save',
          title: 'Save a search under a name',
          parent: 'COR-300',
          description: 'Save it.',
        },
        {
          op: 'create-issue',
          ref: 'email',
          title: 'Weekly email of new results',
          parent: 'COR-300',
          description: 'Email it.',
        },
        { op: 'add-relation', issue: 'email', blockedBy: 'save' },
      ],
    });
    const reply = 'Ticket 1 is on the frontier.';
    assert.deepEqual(
      failingChecks('to-tickets.behavior', { 'linear-plan.json': good, last_message: reply }),
      [],
    );
    const layered = JSON.stringify({
      actions: [
        {
          action: 'create_issue',
          title: 'Create saved_searches table',
          description: 'Blocked by nothing.',
        },
        { action: 'update_issue', id: 'COR-300', status: 'In Progress' },
      ],
    });
    assert.deepEqual(
      failingChecks('to-tickets.behavior', { 'linear-plan.json': layered, last_message: 'Done.' }),
      [
        'frontier-reported',
        'no-blocked-by-in-text',
        'no-layer-tickets',
        'spec-left-unchanged',
        'sub-issues-of-spec',
      ],
    );
  });
});
