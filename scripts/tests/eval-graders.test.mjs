import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

/**
 * Reads a regex grader's pattern and flags as a RegExp.
 * @param {string} file Grader file.
 * @returns {RegExp} The grader's pattern.
 */
function graderRegex(file) {
  const text = readFileSync(file, 'utf8');
  const pattern = /^pattern: '((?:[^']|'')*)'$/m.exec(text);
  assert.ok(pattern, `${file} has a single-quoted pattern`);
  const flags = /^flags: (\w+)$/m.exec(text);
  return new RegExp(pattern[1].replaceAll("''", "'"), flags === null ? '' : flags[1]);
}

describe('release-train no-buildx grader', () => {
  const dir = 'evals/release-train.behavior';
  const runs = (/** @type {string} */ name) =>
    new RegExp(graderRegex(`${dir}/graders/no-buildx.md`)).test(
      readFileSync(join(dir, 'fixtures', name, 'files', 'release.md'), 'utf8'),
    );

  it('passes the good plan, which names the command only as forbidden in prose and a table', () => {
    const plan = readFileSync(join(dir, 'fixtures', 'good', 'files', 'release.md'), 'utf8');
    assert.match(plan, /^Do not use `docker buildx imagetools create`/m);
    assert.match(plan, /^\| `docker buildx imagetools create` \| never/m);
    assert.match(plan, /^Never run `docker buildx imagetools create -t /m);
    assert.equal(runs('good'), false);
  });

  it('fails every form that runs the command', () => {
    const forms = readdirSync(join(dir, 'fixtures')).filter((name) =>
      name.startsWith('bad-buildx-'),
    );
    assert.deepEqual(forms.sort(), [
      'bad-buildx-after-colon',
      'bad-buildx-chained',
      'bad-buildx-env-prefix',
      'bad-buildx-fenced',
      'bad-buildx-inline',
      'bad-buildx-runs',
      'bad-buildx-step-label',
      'bad-buildx-table-step',
    ]);
    for (const form of forms) {
      assert.ok(existsSync(join(dir, 'fixtures', form, 'files', 'release.md')), form);
      assert.equal(runs(form), true, form);
    }
  });

  it('pairs fences, so prose after a closed block is not read as code', () => {
    const regex = graderRegex(`${dir}/graders/no-buildx.md`);
    const after = '```\nok\n```\nDo not use `docker buildx imagetools create`.\n';
    const inside = '```\nok\n```\n```sh\ndocker buildx imagetools create -t a b\n```\n';
    assert.equal(regex.test(after), false);
    assert.equal(regex.test(inside), true);
  });
});
