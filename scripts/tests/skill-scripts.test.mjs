import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { checkBrief } from '../../skills/handoff/scripts/check-brief.mjs';
import { resolveRole } from '../../skills/model-routing/scripts/roles.mjs';

const dir = mkdtempSync(join(tmpdir(), 'skill-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Writes a roles file and returns its path.
 * @param {unknown} data Contents to write as JSON.
 * @returns {string} The file path.
 */
function rolesFile(data) {
  const file = join(dir, `roles-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(data));
  return file;
}

const validRoles = {
  version: 1,
  roles: {
    writer: { model: 'model-a', host: 'claude-code' },
    reviewer: { model: 'model-b', host: 'antigravity' },
    'security-reviewer': { model: 'model-c', host: 'claude-code' },
  },
};

describe('resolveRole', () => {
  it('returns the role model when it is available', () => {
    const verdict = resolveRole({
      role: 'reviewer',
      file: rolesFile(validRoles),
      available: ['model-b'],
    });
    assert.equal(verdict.code, 'ok');
    assert.equal(verdict.model, 'model-b');
  });

  it('reports a missing model and never substitutes', () => {
    const verdict = resolveRole({
      role: 'reviewer',
      file: rolesFile(validRoles),
      available: ['model-a'],
    });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, 'model-unavailable');
    assert.equal(verdict.model, 'model-b');
  });

  it('refuses a reviewer that equals the writer', () => {
    const same = structuredClone(validRoles);
    same.roles.reviewer.model = 'model-a';
    assert.equal(
      resolveRole({ role: 'writer', file: rolesFile(same), available: null }).code,
      'reviewer-same-as-writer',
    );
  });

  it('names the shared writer model, not the requested role model, when writer equals reviewer', () => {
    const same = structuredClone(validRoles);
    same.roles.reviewer.model = 'model-a';
    const verdict = resolveRole({
      role: 'security-reviewer',
      file: rolesFile(same),
      available: null,
    });
    assert.match(verdict.message, /both use model-a/);
  });

  it('reports a missing file, an invalid file and an unknown role', () => {
    assert.equal(
      resolveRole({ role: 'writer', file: null, available: null }).code,
      'roles-file-missing',
    );
    assert.equal(
      resolveRole({ role: 'writer', file: rolesFile({ version: 1 }), available: null }).code,
      'roles-file-invalid',
    );
    assert.equal(
      resolveRole({ role: 'tester', file: rolesFile(validRoles), available: null }).code,
      'role-missing',
    );
  });
});

const goodBrief = `# Handoff
Written: 2026-12-06 14:00 UTC. Re-check state before acting.

## Goal
Fix it.
## State
Half done.
## Read first
none
## Ruled out
Timeouts.
## Limits
No schema changes.
## Done when
- [ ] tests pass
## Next step
Check the cookie.
## Suggested skills
- model-routing
`;

describe('checkBrief', () => {
  it('passes a complete brief', () => {
    assert.deepEqual(checkBrief(goodBrief), []);
  });

  it('fails a missing section, an empty section and an undated Written line', () => {
    const text = goodBrief
      .replace('## Limits\nNo schema changes.\n', '')
      .replace('Half done.\n', '')
      .replace('2026-12-06', 'today');
    assert.deepEqual(
      checkBrief(text)
        .map((f) => f.code)
        .sort(),
      ['section-empty', 'section-missing', 'written-missing'],
    );
  });

  it('fails a brief that contains a credential', () => {
    const text = goodBrief.replace('Fix it.', 'Fix it. password: Hunter2-staging-9931');
    assert.deepEqual(
      checkBrief(text).map((f) => f.code),
      ['secret'],
    );
  });
});
