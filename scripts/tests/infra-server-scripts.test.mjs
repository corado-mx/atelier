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
 * @param {{ failed?: number, unreachable?: number, ignored?: number, ok?: number, skipped?: number }} [extra]
 *   Counters for every host.
 * @returns {string} The output text.
 */
function output(hosts, extra = {}) {
  const lines = hosts.map(
    ([host, changed]) =>
      `${host.padEnd(26)} : ok=${extra.ok ?? 4}    changed=${changed}    unreachable=${extra.unreachable ?? 0}    failed=${extra.failed ?? 0}    skipped=${extra.skipped ?? 1}    rescued=0    ignored=${extra.ignored ?? 0}   `,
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
    const { hosts } = parseRecap(text);
    assert.deepEqual(
      hosts.map((h) => [h.host, h.counts.changed]),
      [['vps1', 0]],
    );
  });

  it('fails a second run when any one host changed, even if another is clean', () => {
    const { failures } = judge(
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

  it('fails an ignored error and an unreadable line after the recap', () => {
    const ignored = run(output([['vps1', 0]], { ignored: 1 }), ['--json']);
    assert.equal(ignored.code, 1);
    assert.deepEqual(
      JSON.parse(ignored.out).failures.map((/** @type {{ code: string }} */ f) => f.code),
      ['ignored'],
    );
    const garbled = run(`${output([['vps1', 0]])}vps2 : ok=3 changed=?\n`, ['--json']);
    assert.equal(garbled.code, 1);
    assert.deepEqual(
      JSON.parse(garbled.out).failures.map((/** @type {{ code: string }} */ f) => f.code),
      ['unparsed'],
    );
  });

  it('warns, without failing, when a host only gathered facts', () => {
    const facts = run(output([['vps1', 0]], { ok: 1, skipped: 3 }), ['--json']);
    assert.equal(facts.code, 0);
    const report = JSON.parse(facts.out);
    assert.deepEqual(
      report.warnings.map((/** @type {{ code: string }} */ w) => w.code),
      ['facts-only'],
    );
    // A --tags typo: no task matched, so nothing was skipped either.
    const typo = run(output([['vps1', 0]], { ok: 1, skipped: 0 }), ['--json']);
    assert.equal(typo.code, 0);
    assert.equal(typo.out.includes('facts-only'), true);
    // A real run with tasks that ran does not warn.
    assert.equal(
      run(output([['vps1', 0]], { ok: 5 }), ['--json']).out.includes('facts-only'),
      false,
    );
  });

  it('fails a recap header with no host line', () => {
    assert.equal(run('PLAY RECAP ****\n\n').code, 1);
  });

  it('rejects a recap-like line missing a required counter, or any `word : k=v` line', () => {
    for (const line of ['vps2 : ok=3 changed=0 unreachable=0', 'note : a=1']) {
      const result = run(`${output([['vps1', 0]])}${line}\n`, ['--json']);
      assert.equal(result.code, 1, line);
      assert.deepEqual(
        JSON.parse(result.out).failures.map((/** @type {{ code: string }} */ f) => f.code),
        ['unparsed'],
      );
    }
  });

  it('stops reading the recap at the first blank line', () => {
    const text = `${output([['vps1', 0]])}\nPlaybook run took 0 days, 0 hours\nnote : a=1\n`;
    const result = run(text, ['--json']);
    assert.equal(result.code, 0);
    assert.equal(JSON.parse(result.out).hosts.length, 1);
    assert.equal(run('PLAY RECAP ****\n\nvps1 : ok=1 changed=0 unreachable=0 failed=0\n').code, 1);
  });
});
