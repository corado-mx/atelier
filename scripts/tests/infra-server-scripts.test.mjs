import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { judge, main, parseRecap } from '../../skills/ansible-change/scripts/recap-check.mjs';

const dir = mkdtempSync(join(tmpdir(), 'infra-server-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Builds playbook output that ends with a recap for the given hosts.
 * @param {[string, number][]} hosts Host name and its changed count.
 * @param {{ failed?: number, unreachable?: number }} [extra] Counters for every host.
 * @returns {string} The output text.
 */
function output(hosts, extra = {}) {
  const lines = hosts.map(
    ([host, changed]) =>
      `${host.padEnd(26)} : ok=4    changed=${changed}    unreachable=${extra.unreachable ?? 0}    failed=${extra.failed ?? 0}    skipped=1    rescued=0    ignored=0   `,
  );
  return [
    'PLAY [Harden] ******',
    'TASK [Write the drop-in] ******',
    'changed: [vps1]',
    '',
    'PLAY RECAP *********************************************************************',
    ...lines,
    '',
  ].join('\n');
}

/**
 * Runs main on a file holding the text, capturing what it prints.
 * @param {string} text Playbook output.
 * @param {string[]} flags Extra arguments.
 * @returns {{ code: number, out: string }} Exit code and standard output.
 */
function run(text, flags = []) {
  const file = join(dir, `run-${Math.random().toString(36).slice(2)}.log`);
  writeFileSync(file, text);
  /** @type {string[]} */
  const chunks = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    chunks.push(String(chunk));
    return true;
  };
  try {
    return { code: main([file, ...flags]), out: chunks.join('') };
  } finally {
    process.stdout.write = write;
  }
}

describe('recap-check', () => {
  it('parses every host after the last PLAY RECAP, ignoring colour codes', () => {
    const text = `${output([['old', 9]])}\n${output([['vps1', 0]])}`.replace(
      'vps1',
      '\u001b[0;32mvps1\u001b[0m',
    );
    const hosts = parseRecap(text);
    assert.deepEqual(
      hosts.map((h) => [h.host, h.counts.changed]),
      [['vps1', 0]],
    );
  });

  it('fails a second run when any one host changed, even if another is clean', () => {
    const failures = judge(
      parseRecap(
        output([
          ['vps1', 0],
          ['vps2', 1],
        ]),
      ),
      false,
    );
    assert.deepEqual(
      failures.map((f) => [f.code, f.host]),
      [['changed', 'vps2']],
    );
  });

  it('accepts changes with --changes-allowed but never failures or unreachable hosts', () => {
    assert.equal(run(output([['vps1', 3]]), ['--changes-allowed']).code, 0);
    assert.equal(run(output([['vps1', 3]])).code, 1);
    const bad = run(output([['vps1', 0]], { failed: 1, unreachable: 1 }), [
      '--changes-allowed',
      '--json',
    ]);
    assert.equal(bad.code, 1);
    assert.deepEqual(
      JSON.parse(bad.out).failures.map((/** @type {{ code: string }} */ f) => f.code),
      ['failed', 'unreachable'],
    );
  });

  it('fails when the output has no recap, and passes a clean second run', () => {
    assert.equal(run('ERROR! the playbook could not be found\n').code, 1);
    const clean = run(output([['vps1', 0]]), ['--json']);
    assert.equal(clean.code, 0);
    assert.equal(JSON.parse(clean.out).pass, true);
  });

  it('reads standard input and rejects unknown flags', () => {
    assert.equal(
      main(['--changes-allowed'], () => output([['vps1', 2]])),
      0,
    );
    assert.equal(main(['--strict']), 2);
  });
});
