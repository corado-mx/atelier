import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  echoedSecret,
  main as checkSecretUse,
  scanText,
} from '../../skills/bws-secrets/scripts/check-secret-use.mjs';
import {
  kindOf,
  main as planSummary,
  readChanges,
  summarize,
} from '../../skills/opentofu/scripts/plan-summary.mjs';
import {
  checkPolicy,
  main as checkPolicyMain,
  stripHujson,
} from '../../skills/tailscale-policy/scripts/check-policy.mjs';

const dir = mkdtempSync(join(tmpdir(), 'infra-provisioning-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Writes a file into the temp folder and returns its path.
 * @param {string} name File name.
 * @param {string} text Contents.
 * @returns {string} Path.
 */
function file(name, text) {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

/**
 * Runs a main function with stdout and stderr silenced, and returns its exit code.
 * @param {(argv: string[]) => number} run The main function.
 * @param {string[]} argv Arguments.
 * @returns {number} Exit code.
 */
function quiet(run, argv) {
  const out = process.stdout.write;
  const err = process.stderr.write;
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  try {
    return run(argv);
  } finally {
    process.stdout.write = out;
    process.stderr.write = err;
  }
}

/**
 * Builds `tofu show -json` output with the given resource changes.
 * @param {{ address: string, type: string, actions: string[], reason?: string }[]} changes Changes.
 * @param {boolean} [errored] The errored flag.
 * @returns {string} JSON text.
 */
function showJson(changes, errored = false) {
  return JSON.stringify({
    format_version: '1.2',
    errored,
    resource_changes: changes.map((c) => ({
      address: c.address,
      type: c.type,
      mode: 'managed',
      change: { actions: c.actions, before: { password: 'never-printed' } },
      action_reason: c.reason,
    })),
  });
}

describe('opentofu plan-summary', () => {
  it('names each kind of change, forget and replace included', () => {
    assert.equal(kindOf(['forget', 'create']), 'replace');
    assert.equal(kindOf(['delete', 'create']), 'replace');
    assert.equal(kindOf(['create', 'delete']), 'replace');
    assert.equal(kindOf(['forget']), 'forget');
    assert.equal(kindOf(['delete']), 'delete');
    assert.equal(kindOf(['update']), 'update');
    assert.equal(kindOf(['no-op']), 'no-op');
  });

  it('blocks a replaced, forgotten or deleted VPS and passes an added DNS record', () => {
    for (const actions of [['forget', 'create'], ['forget'], ['delete']]) {
      const { changes, errored } = readChanges(
        JSON.parse(showJson([{ address: 'hostinger_vps.web', type: 'hostinger_vps', actions }])),
      );
      const summary = summarize(changes, errored, [], null);
      assert.equal(summary.ok, false, actions.join(','));
      assert.equal(summary.protectedHits[0]?.address, 'hostinger_vps.web');
    }
    const { changes } = readChanges(
      JSON.parse(
        showJson([
          {
            address: 'hostinger_dns_record.www',
            type: 'hostinger_dns_record',
            actions: ['create'],
          },
          { address: 'hostinger_vps.web', type: 'hostinger_vps', actions: ['update'] },
        ]),
      ),
    );
    const summary = summarize(changes, false, [], null);
    assert.equal(summary.ok, true);
    assert.equal(summary.counts.create, 1);
    assert.equal(summary.counts.update, 1);
  });

  it('protects extra addresses with --protect and fails an errored plan', () => {
    const plan = file(
      'record-delete.json',
      showJson([
        { address: 'hostinger_dns_record.apex', type: 'hostinger_dns_record', actions: ['delete'] },
      ]),
    );
    assert.equal(quiet(planSummary, ['--from-json', plan]), 0);
    assert.equal(
      quiet(planSummary, ['--from-json', plan, '--protect', 'hostinger_dns_record.apex']),
      1,
    );
    assert.equal(quiet(planSummary, ['--from-json', file('errored.json', showJson([], true))]), 1);
  });

  it('never prints attribute values', () => {
    const plan = file(
      'values.json',
      showJson([{ address: 'hostinger_vps.web', type: 'hostinger_vps', actions: ['forget'] }]),
    );
    /** @type {string[]} */
    const printed = [];
    const out = process.stdout.write;
    process.stdout.write = (chunk) => {
      printed.push(String(chunk));
      return true;
    };
    try {
      planSummary(['--from-json', plan, '--json']);
      planSummary(['--from-json', plan]);
    } finally {
      process.stdout.write = out;
    }
    assert.doesNotMatch(printed.join(''), /never-printed/);
  });

  it('reports usage errors and unreadable plans with exit 2', () => {
    assert.equal(quiet(planSummary, []), 2);
    assert.equal(quiet(planSummary, ['a', '--from-json', 'b']), 2);
    assert.equal(quiet(planSummary, ['--from-json', join(dir, 'missing.json')]), 2);
    assert.equal(quiet(planSummary, ['--from-json', file('bad.json', '{not json')]), 2);
    assert.equal(
      quiet(planSummary, [join(dir, 'missing.tfplan'), '--tofu', 'tofu-not-installed']),
      2,
    );
  });
});

/** A policy that passes every check. */
const GOOD_POLICY = `{
  // comments and trailing commas are HuJSON
  "groups": { "group:admins": ["admin@example.com"] },
  "tagOwners": { "tag:vps": ["group:admins"], "tag:ci-pr": ["group:admins"], "tag:monitor": ["group:admins"], },
  "grants": [
    { "src": ["tag:ci-pr"], "dst": ["tag:vps"], "ip": ["tcp:8443"] },
    { "src": ["tag:monitor"], "dst": ["tag:vps"], "ip": ["tcp:9100"] },
    { "src": ["group:admins"], "dst": ["tag:vps"], "ip": ["tcp:22"] },
  ],
  "ssh": [{ "action": "check", "src": ["group:admins"], "dst": ["tag:vps"], "users": ["root"] }],
  "tests": [
    { "src": "tag:ci-pr", "accept": ["tag:vps:8443"], "deny": ["tag:vps:22"] },
    { "src": "tag:monitor", "accept": ["tag:vps:9100"], "deny": ["tag:vps:5432"] },
    { "src": "admin@example.com", "accept": ["tag:vps:22"] },
  ],
  "sshTests": [{ "src": "admin@example.com", "dst": ["tag:vps"], "check": ["root"] }],
}`;

/**
 * Parses HuJSON text and returns the failure codes of the policy check, sorted.
 * @param {string} text HuJSON.
 * @returns {string[]} Codes.
 */
function policyCodes(text) {
  return checkPolicy(JSON.parse(stripHujson(text)))
    .failures.map((f) => f.code)
    .sort();
}

describe('tailscale-policy check-policy', () => {
  it('strips comments and trailing commas but keeps // inside strings', () => {
    const parsed = JSON.parse(
      stripHujson('{ "u": "https://x//y", /* c */ "a": [1, 2,], // end\n }'),
    );
    assert.deepEqual(parsed, { u: 'https://x//y', a: [1, 2] });
  });

  it('passes a tested policy and warns about legacy acls', () => {
    assert.deepEqual(policyCodes(GOOD_POLICY), []);
    const legacy = GOOD_POLICY.replace(
      '"grants": [',
      '"acls": [{ "action": "accept", "src": ["group:admins"], "dst": ["tag:vps:443"] }],\n  "grants": [',
    );
    const result = checkPolicy(JSON.parse(stripHujson(legacy)));
    assert.equal(result.ok, true);
    assert.equal(result.warnings[0]?.code, 'legacy-acls');
  });

  it('fails an untested grant, a tag with no deny test and an untested ssh rule', () => {
    const untested = GOOD_POLICY.replace(
      '{ "src": "tag:monitor", "accept": ["tag:vps:9100"], "deny": ["tag:vps:5432"] },',
      '',
    ).replace(
      '"sshTests": [{ "src": "admin@example.com", "dst": ["tag:vps"], "check": ["root"] }],',
      '',
    );
    assert.deepEqual(policyCodes(untested), ['no-deny-test', 'untested-grant', 'untested-ssh']);
    const wrongPort = GOOD_POLICY.replace('"tag:vps:8443"]', '"tag:vps:443"]');
    assert.deepEqual(policyCodes(wrongPort), ['untested-grant']);
  });

  it('fails an unowned tag, a wide CI lane, CI root SSH and allow-all', () => {
    const wide = GOOD_POLICY.replace(
      '"dst": ["tag:vps"], "ip": ["tcp:8443"]',
      '"dst": ["tag:vps"], "ip": ["*"]',
    );
    assert.deepEqual(policyCodes(wide), ['ci-wide']);
    const root = GOOD_POLICY.replace(
      '"ssh": [',
      '"ssh": [{ "action": "accept", "src": ["tag:ci-pr"], "dst": ["tag:vps"], "users": ["root"] },',
    );
    assert.deepEqual(policyCodes(root), ['ci-wide']);
    const allowAll = GOOD_POLICY.replace(
      '"grants": [',
      '"grants": [{ "src": ["*"], "dst": ["*"], "ip": ["*"] },',
    );
    assert.ok(policyCodes(allowAll).includes('allow-all'));
    const unowned = GOOD_POLICY.replace('"tag:monitor": ["group:admins"], ', '');
    assert.deepEqual(policyCodes(unowned), ['unowned-tag']);
  });

  it('exits 0, 1 and 2 from the command line', () => {
    assert.equal(quiet(checkPolicyMain, [file('good.hujson', GOOD_POLICY)]), 0);
    assert.equal(
      quiet(checkPolicyMain, [
        file('bad.hujson', GOOD_POLICY.replace(/"tests": \[[\s\S]*?\],\n/, '')),
      ]),
      1,
    );
    assert.equal(quiet(checkPolicyMain, [file('broken.hujson', '{ "grants": [ }')]), 2);
    assert.equal(quiet(checkPolicyMain, []), 2);
  });
});

describe('bws-secrets check-secret-use', () => {
  it('flags printing, tracing and command-line secrets', () => {
    const script = [
      '#!/usr/bin/env bash',
      'set -euxo pipefail',
      'TOKEN=$(bws secret get 3f2a | jq -r .value)',
      'bws run -t "$T" -- ./deploy.sh',
      'export BWS_ACCESS_TOKEN=example-not-a-token',
      'bws run -- env',
      'printenv HOSTINGER_API_TOKEN',
      'echo "token is $HOSTINGER_API_TOKEN"',
      'ansible-playbook site.yml -e db_password=example',
      'bws secret create DB_PASSWORD example 1234',
    ].join('\n');
    const codes = scanText('deploy.sh', script)
      .map((f) => f.code)
      .sort();
    assert.deepEqual(
      codes,
      [
        'bws-print',
        'bws-write',
        'echo-secret',
        'env-dump',
        'env-dump',
        'secret-extra-var',
        'token-argument',
        'token-literal',
        'xtrace',
      ].sort(),
    );
  });

  it('allows injection, presence checks, pipes and prose', () => {
    const script = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      '# never run bws secret get here',
      '[ -n "${HOSTINGER_API_TOKEN:+set}" ] || { echo "HOSTINGER_API_TOKEN: missing" >&2; exit 1; }',
      'echo "DB_PASSWORD: ${DB_PASSWORD:+set}"',
      'BWS_ACCESS_TOKEN="$(secret-tool lookup service bws account ci)" bws run -- tofu plan -out=tfplan',
      'bws run -- \'printf %s "$DB_PASSWORD" | podman secret create --replace db_password -\'',
      'echo "deploying $APP_NAME"',
    ].join('\n');
    assert.deepEqual(scanText('deploy.sh', script), []);
    const doc = 'Never use `bws secret get`.\n\n```sh\nbws run -- tofu plan\n```\n';
    assert.deepEqual(scanText('RUNBOOK.md', doc), []);
    assert.equal(scanText('RUNBOOK.md', '```sh\nbws secret list\n```\n')[0]?.code, 'bws-print');
  });

  it('reads echo and printf arguments segment by segment', () => {
    assert.equal(echoedSecret('echo ok && echo $RESTIC_PASSWORD'), 'RESTIC_PASSWORD');
    assert.equal(echoedSecret('printf "%s" "${TF_ENCRYPTION}"'), 'TF_ENCRYPTION');
    assert.equal(echoedSecret('printf %s "$DB_PASSWORD" | podman secret create db -'), null);
    assert.equal(echoedSecret('echo "${API_TOKEN+set}"'), null);
  });

  it('exits 0, 1 and 2 from the command line', () => {
    assert.equal(quiet(checkSecretUse, [file('ok.sh', 'bws run -- ./x\n')]), 0);
    assert.equal(quiet(checkSecretUse, [file('bad.sh', 'bws secret list\n')]), 1);
    assert.equal(quiet(checkSecretUse, []), 2);
    assert.equal(quiet(checkSecretUse, [join(dir, 'missing.sh')]), 2);
  });
});
