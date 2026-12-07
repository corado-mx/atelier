// Runs the release workflow's "Pack every package" script against a scratch `packages/` folder,
// with a fake pnpm, to prove a private package is never packed (a private package has no version,
// so `pnpm pack` would fail and stop the release).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, it } from 'node:test';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'release-workflow-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Reads the `run: |` block of one step of the release workflow.
 * @param {string} name The step name.
 * @returns {string} The script, with the block's indentation removed.
 */
function stepScript(name) {
  const lines = readFileSync(join(repoRoot, '.github/workflows/release.yml'), 'utf8').split('\n');
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  assert.ok(start !== -1, `no step named ${name}`);
  const runAt = lines.findIndex((line, i) => i > start && line.trim() === 'run: |');
  const indent = (lines[runAt + 1] ?? '').search(/\S/);
  const body = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() !== '' && line.search(/\S/) < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

it('packs public packages and skips private ones', () => {
  const work = join(dir, 'repo');
  for (const [name, manifest] of [
    ['public', { name: '@x/public', version: '1.0.0' }],
    ['private', { name: '@x/private', private: true }],
  ]) {
    mkdirSync(join(work, 'packages', name), { recursive: true });
    writeFileSync(join(work, 'packages', name, 'package.json'), JSON.stringify(manifest));
  }
  writeFileSync(join(work, 'package.json'), '{}');
  const bin = join(dir, 'bin');
  const log = join(dir, 'pnpm.log');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\necho "$PWD $*" >> "${log}"\n`);
  chmodSync(join(bin, 'pnpm'), 0o755);
  writeFileSync(log, '');
  const run = spawnSync('bash', ['-c', stepScript('Pack every package')], {
    cwd: work,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      RUNNER_TEMP: join(dir, 'runner'),
    },
  });
  assert.equal(run.status, 0, run.stderr);
  const calls = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 1, calls.join('\n'));
  assert.match(calls[0] ?? '', /packages\/public pack --pack-destination/);
  assert.match(run.stdout, /skipping private package packages\/private\//);
});
