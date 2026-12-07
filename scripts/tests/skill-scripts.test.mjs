import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { checkBrief } from '../../skills/handoff/scripts/check-brief.mjs';
import { findRolesFile, resolveRole } from '../../skills/model-routing/scripts/roles.mjs';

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

describe('resolveRole: review independence and lookups', () => {
  it('refuses a security reviewer that equals the writer, ignoring case and spaces', () => {
    const same = structuredClone(validRoles);
    same.roles['security-reviewer'].model = ' MODEL-A ';
    const verdict = resolveRole({ role: 'reviewer', file: rolesFile(same), available: null });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, 'security-reviewer-same-as-writer');
  });

  it('refuses a reviewer that equals the writer in a different case', () => {
    const same = structuredClone(validRoles);
    same.roles.reviewer.model = 'Model-A';
    assert.equal(
      resolveRole({ role: 'writer', file: rolesFile(same), available: null }).code,
      'reviewer-same-as-writer',
    );
  });

  it('matches available models ignoring case', () => {
    const verdict = resolveRole({
      role: 'reviewer',
      file: rolesFile(validRoles),
      available: ['MODEL-B'],
    });
    assert.equal(verdict.code, 'ok');
  });

  it('rejects inherited object keys as role names', () => {
    const file = rolesFile(validRoles);
    for (const role of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const verdict = resolveRole({ role, file, available: null });
      assert.equal(verdict.ok, false, role);
      assert.equal(verdict.code, 'role-missing', role);
    }
  });

  it('rejects an extra role with no model or an unknown host', () => {
    const extra = structuredClone(validRoles);
    extra.roles.tester = { host: 'claude-code' };
    extra.roles.designer = { model: 'model-d', host: 'elsewhere' };
    const file = rolesFile(extra);
    for (const role of ['tester', 'designer']) {
      const verdict = resolveRole({ role, file, available: null });
      assert.equal(verdict.ok, false, role);
      assert.equal(verdict.code, 'roles-file-invalid', role);
      assert.doesNotMatch(verdict.message, /undefined/);
    }
  });
});

describe('model-routing stays provider-neutral', () => {
  it('resolves a role that runs on Codex', () => {
    const codex = structuredClone(validRoles);
    codex.roles.reviewer.host = 'codex';
    const verdict = resolveRole({ role: 'reviewer', file: rolesFile(codex), available: null });
    assert.equal(verdict.code, 'ok');
    assert.equal(verdict.host, 'codex');
  });

  it('ships an example that names no real model', () => {
    const example = readFileSync(
      new URL('../../skills/model-routing/references/atelier.roles.example.json', import.meta.url),
      'utf8',
    );
    for (const role of Object.values(JSON.parse(example).roles)) {
      assert.match(role.model, /^<.+>$/, role.model);
      assert.doesNotMatch(role.model, /claude|gemini|gpt|opus|sonnet|haiku|fable|neon/i);
    }
  });
});

describe('findRolesFile', () => {
  it('finds the file in a parent folder inside the repository', () => {
    const repo = mkdtempSync(join(dir, 'repo-'));
    mkdirSync(join(repo, '.git'));
    mkdirSync(join(repo, 'packages', 'web'), { recursive: true });
    writeFileSync(join(repo, 'atelier.roles.json'), '{}');
    assert.equal(findRolesFile(join(repo, 'packages', 'web')), join(repo, 'atelier.roles.json'));
  });

  it('never looks above the repository root', () => {
    const outer = mkdtempSync(join(dir, 'outer-'));
    writeFileSync(join(outer, 'atelier.roles.json'), '{}');
    const repo = join(outer, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(join(repo, 'src'));
    assert.equal(findRolesFile(join(repo, 'src')), null);
  });

  it('searches only the start folder outside a repository', () => {
    const outer = mkdtempSync(join(dir, 'norepo-'));
    writeFileSync(join(outer, 'atelier.roles.json'), '{}');
    mkdirSync(join(outer, 'child'));
    assert.equal(findRolesFile(join(outer, 'child')), null);
    assert.equal(findRolesFile(outer), join(outer, 'atelier.roles.json'));
  });
});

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
