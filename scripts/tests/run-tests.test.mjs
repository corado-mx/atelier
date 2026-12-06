import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const runner = fileURLToPath(new URL('../run-tests.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'run-tests-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Runs the test runner with one glob, in the temporary folder.
 * @param {string} glob Glob to pass.
 * @returns {number | null} The exit code.
 */
function run(glob) {
  return spawnSync(process.execPath, [runner, glob], { cwd: dir, stdio: 'ignore' }).status;
}

describe('run-tests', () => {
  it('fails when the glob matches no file', () => {
    assert.equal(run('missing/*.test.mjs'), 1);
  });

  it('passes the test run result through', () => {
    writeFileSync(
      join(dir, 'pass.test.mjs'),
      "import { it } from 'node:test';\nit('ok', () => {});\n",
    );
    assert.equal(run('pass.test.mjs'), 0);
    writeFileSync(
      join(dir, 'fail.test.mjs'),
      "import { it } from 'node:test';\nit('bad', () => { throw new Error('x'); });\n",
    );
    assert.equal(run('fail.test.mjs'), 1);
  });
});
