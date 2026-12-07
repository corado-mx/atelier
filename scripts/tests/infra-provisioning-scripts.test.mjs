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
  addressForms,
  isInstanceAddress,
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
 * @param {{ address: string, type: string, actions: string[], reason?: string,
 *   before?: object, after?: object, after_unknown?: object }[]} changes Changes.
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
      change: {
        actions: c.actions,
        before: c.before ?? { password: 'never-printed' },
        after: c.after ?? c.before ?? { password: 'never-printed' },
        after_unknown: c.after_unknown ?? {},
      },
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

  it('blocks an in-place update that wipes the VPS, and passes one that does not', () => {
    const update = (/** @type {object} */ before, /** @type {object} */ after, unknown = {}) =>
      summarize(
        readChanges(
          JSON.parse(
            showJson([
              {
                address: 'hostinger_vps.web',
                type: 'hostinger_vps',
                actions: ['update'],
                before,
                after,
                after_unknown: unknown,
              },
            ]),
          ),
        ).changes,
        false,
        [],
        null,
      );
    const wipe = update(
      { template_id: 1002, hostname: 'a.example.com' },
      { template_id: 1183, hostname: 'a.example.com' },
    );
    assert.equal(wipe.ok, false);
    assert.deepEqual(wipe.protectedHits[0]?.attributes, ['template_id']);
    assert.equal(
      update({ template_id: 1002 }, { template_id: 1002 }, { template_id: true }).ok,
      false,
    );
    assert.equal(
      update(
        { template_id: 1002, hostname: 'a.example.com' },
        { template_id: 1002, hostname: 'b.example.com' },
      ).ok,
      true,
    );
    const plan = file(
      'wipe.json',
      showJson([
        {
          address: 'hostinger_vps.web',
          type: 'hostinger_vps',
          actions: ['update'],
          before: { template_id: 1002, password: 'never-printed' },
          after: { template_id: 1183, password: 'never-printed' },
        },
      ]),
    );
    assert.equal(quiet(planSummary, ['--from-json', plan]), 1);
  });

  it('blocks creating a protected resource unless --allow-create names it', () => {
    const plan = file(
      'create.json',
      showJson([{ address: 'hostinger_vps.web', type: 'hostinger_vps', actions: ['create'] }]),
    );
    assert.equal(quiet(planSummary, ['--from-json', plan]), 1);
    assert.equal(
      quiet(planSummary, ['--from-json', plan, '--allow-create', 'hostinger_vps.web']),
      0,
    );
    assert.equal(
      quiet(planSummary, ['--from-json', plan, '--allow-create', 'hostinger_vps.other']),
      1,
    );
  });

  it('takes --allow-create as one exact instance address that allows one create (S2b)', () => {
    const two = file(
      'two-creates.json',
      showJson([
        { address: 'hostinger_vps.web[0]', type: 'hostinger_vps', actions: ['create'] },
        { address: 'hostinger_vps.web[1]', type: 'hostinger_vps', actions: ['create'] },
      ]),
    );
    assert.equal(quiet(planSummary, ['--from-json', two, '--allow-create', 'hostinger_vps']), 2);
    assert.equal(quiet(planSummary, ['--from-json', two, '--allow-create', 'module.x']), 2);
    assert.equal(
      quiet(planSummary, ['--from-json', two, '--allow-create', 'hostinger_vps.web']),
      1,
    );
    assert.equal(
      quiet(planSummary, ['--from-json', two, '--allow-create', 'hostinger_vps.web[0]']),
      1,
    );
    assert.equal(
      quiet(planSummary, [
        '--from-json',
        two,
        '--allow-create',
        'hostinger_vps.web[0]',
        '--allow-create',
        'hostinger_vps.web[1]',
      ]),
      0,
    );
    assert.equal(isInstanceAddress('module.x[0].hostinger_vps.web["a"]'), true);
  });

  it('matches --protect across instance keys and module paths', () => {
    assert.deepEqual(addressForms('module.dns[0].hostinger_dns_record.apex["a"]'), [
      'module.dns[0].hostinger_dns_record.apex["a"]',
      'module.dns[0].hostinger_dns_record.apex',
      'module.dns.hostinger_dns_record.apex["a"]',
      'module.dns.hostinger_dns_record.apex',
      'hostinger_dns_record.apex["a"]',
      'hostinger_dns_record.apex',
    ]);
    for (const address of [
      'hostinger_dns_record.apex[0]',
      'hostinger_dns_record.apex["www"]',
      'module.dns.hostinger_dns_record.apex',
      'module.dns[0].hostinger_dns_record.apex["a"]',
    ]) {
      const plan = file(
        'keyed.json',
        showJson([{ address, type: 'hostinger_dns_record', actions: ['delete'] }]),
      );
      assert.equal(
        quiet(planSummary, ['--from-json', plan, '--protect', 'hostinger_dns_record.apex']),
        1,
        address,
      );
    }
    const modulePlan = file(
      'module.json',
      showJson([
        {
          address: 'module.dns[1].hostinger_dns_record.apex',
          type: 'hostinger_dns_record',
          actions: ['delete'],
        },
      ]),
    );
    assert.equal(
      quiet(planSummary, [
        '--from-json',
        modulePlan,
        '--protect',
        'module.dns.hostinger_dns_record.apex',
      ]),
      1,
    );
    assert.equal(
      quiet(planSummary, [
        '--from-json',
        modulePlan,
        '--protect',
        'module.other.hostinger_dns_record.apex',
      ]),
      0,
    );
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

  it('drops a trailing comma only outside strings, also before a comment', () => {
    const parsed = JSON.parse(stripHujson('{ "s": "a,]", "t": "b, }", "l": [1, /* c */\n], }'));
    assert.deepEqual(parsed, { s: 'a,]', t: 'b, }', l: [1] });
  });

  it('counts a test only from a grant source or a member of its group, for every port', () => {
    const otherSource = GOOD_POLICY.replace(
      '{ "src": "tag:monitor", "accept": ["tag:vps:9100"], "deny": ["tag:vps:5432"] },',
      '{ "src": "tag:monitor", "accept": ["tag:vps:443"], "deny": ["tag:vps:5432"] },\n    { "src": "tag:ci-pr", "accept": ["tag:vps:9100"], "deny": ["tag:vps:22"] },',
    );
    assert.deepEqual(policyCodes(otherSource), ['untested-grant']);
    const twoPorts = GOOD_POLICY.replace('"ip": ["tcp:22"]', '"ip": ["tcp:22", "tcp:443"]');
    assert.deepEqual(policyCodes(twoPorts), ['untested-grant']);
    const outsider = GOOD_POLICY.replace(
      '{ "src": "admin@example.com", "accept": ["tag:vps:22"] },',
      '{ "src": "guest@example.com", "accept": ["tag:vps:22"] },',
    );
    assert.deepEqual(policyCodes(outsider), ['untested-grant']);
  });

  it('fails a star source to a tag, autogroup:tagged sources and root SSH without check', () => {
    const star = GOOD_POLICY.replace(
      '"grants": [',
      '"grants": [{ "src": ["*"], "dst": ["tag:vps"], "ip": ["tcp:443"] },',
    ).replace(
      '"tests": [',
      '"tests": [{ "src": "anyone@example.com", "accept": ["tag:vps:443"] },',
    );
    assert.deepEqual(policyCodes(star), ['star-source']);
    const tagged = GOOD_POLICY.replace(
      '"grants": [',
      '"grants": [{ "src": ["autogroup:tagged"], "dst": ["tag:vps"], "ip": ["tcp:9100"] },',
    ).replace('"tests": [', '"tests": [{ "src": "tag:monitor", "accept": ["tag:vps:9100"] },');
    assert.deepEqual(policyCodes(tagged), ['tagged-source', 'untested-grant']);
    const rootAccept = GOOD_POLICY.replace(
      '{ "action": "check", "src": ["group:admins"]',
      '{ "action": "accept", "src": ["group:admins"]',
    );
    assert.deepEqual(policyCodes(rootAccept), ['root-not-check', 'untested-ssh']);
  });

  it('needs an SSH test from the rule sources for every login user, and skips app-only grants', () => {
    const outsider = GOOD_POLICY.replace(
      '"sshTests": [{ "src": "admin@example.com"',
      '"sshTests": [{ "src": "guest@example.com"',
    );
    assert.deepEqual(policyCodes(outsider), ['untested-ssh']);
    const twoUsers = GOOD_POLICY.replace('"users": ["root"] }]', '"users": ["root", "admin"] }]');
    assert.deepEqual(policyCodes(twoUsers), ['untested-ssh']);
    const nonroot = GOOD_POLICY.replace(
      '"users": ["root"] }]',
      '"users": ["root", "autogroup:nonroot"] }]',
    ).replace('"check": ["root"] }]', '"check": ["root", "admin"] }]');
    assert.deepEqual(policyCodes(nonroot), []);
    const starSsh = GOOD_POLICY.replace(
      '"ssh": [',
      '"ssh": [{ "action": "check", "src": ["*"], "dst": ["tag:vps"], "users": ["admin"] },',
    ).replace(
      '"sshTests": [',
      '"sshTests": [{ "src": "anyone@example.com", "dst": ["tag:vps"], "check": ["admin"] },',
    );
    assert.deepEqual(policyCodes(starSsh), ['star-source']);
    const appOnly = GOOD_POLICY.replace(
      '"grants": [',
      '"grants": [{ "src": ["group:admins"], "dst": ["tag:vps"], "app": { "tailscale.com/cap/drive": [{ "shares": ["docs"] }] } },',
    );
    assert.deepEqual(policyCodes(appOnly), []);
  });

  it('fails a CI lane with every port, a CIDR, two targets, or a wide legacy ACL', () => {
    const tcpStar = GOOD_POLICY.replace('"ip": ["tcp:8443"]', '"ip": ["tcp:*"]');
    assert.deepEqual(policyCodes(tcpStar), ['ci-wide']);
    const cidr = GOOD_POLICY.replace(
      '{ "src": ["tag:ci-pr"], "dst": ["tag:vps"], "ip": ["tcp:8443"] },',
      '{ "src": ["tag:ci-pr"], "dst": ["tag:vps"], "ip": ["tcp:8443"] },\n    { "src": ["tag:ci-pr"], "dst": ["10.0.0.0/8"], "ip": ["tcp:8443"] },',
    ).replace('"accept": ["tag:vps:8443"]', '"accept": ["tag:vps:8443", "10.0.0.0/8:8443"]');
    // Two problems: a CIDR target, and a second target for the same lane.
    assert.deepEqual(policyCodes(cidr), ['ci-wide', 'ci-wide']);
    const twoTargets = GOOD_POLICY.replace(
      '{ "src": ["tag:ci-pr"], "dst": ["tag:vps"], "ip": ["tcp:8443"] },',
      '{ "src": ["tag:ci-pr"], "dst": ["tag:vps", "tag:monitor"], "ip": ["tcp:8443"] },',
    ).replace('"accept": ["tag:vps:8443"]', '"accept": ["tag:vps:8443", "tag:monitor:8443"]');
    assert.deepEqual(policyCodes(twoTargets), ['ci-wide']);
    const acl = GOOD_POLICY.replace(
      '"grants": [',
      '"acls": [{ "action": "accept", "src": ["tag:ci-pr"], "dst": ["tag:vps:*"] }],\n  "grants": [',
    );
    assert.deepEqual(policyCodes(acl), ['ci-wide']);
    const aclStar = GOOD_POLICY.replace(
      '"grants": [',
      '"acls": [{ "action": "accept", "src": ["*"], "dst": ["tag:vps:443"] }],\n  "grants": [',
    );
    assert.deepEqual(policyCodes(aclStar), ['star-source']);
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
    assert.deepEqual(policyCodes(root), ['ci-wide', 'root-not-check', 'untested-ssh']);
    const allowAll = GOOD_POLICY.replace(
      '"grants": [',
      '"grants": [{ "src": ["*"], "dst": ["*"], "ip": ["*"] },',
    );
    assert.ok(policyCodes(allowAll).includes('allow-all'));
    const unowned = GOOD_POLICY.replace('"tag:monitor": ["group:admins"], ', '');
    assert.deepEqual(policyCodes(unowned), ['unowned-tag']);
  });

  it('checks legacy users and ports keys, full port ranges and each CI lane across rules (S5)', () => {
    assert.deepEqual(
      policyCodes('{ "acls": [{ "action": "accept", "users": ["*"], "ports": ["*:*"] }] }'),
      ['allow-all'],
    );
    const fullRange = GOOD_POLICY.replace('"ip": ["tcp:8443"]', '"ip": ["tcp:1-65535"]');
    assert.deepEqual(policyCodes(fullRange), ['ci-wide']);
    const spread = GOOD_POLICY.replace(
      '"grants": [',
      '"grants": [{ "src": ["tag:ci-pr"], "dst": ["tag:monitor"], "ip": ["tcp:9100"] },',
    ).replace('"accept": ["tag:vps:8443"]', '"accept": ["tag:vps:8443", "tag:monitor:9100"]');
    assert.deepEqual(policyCodes(spread), ['ci-wide']);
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
        'secret-literal',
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

  it('flags every form the review named', () => {
    const cases = {
      'bws -o json secret get 1234': 'bws-print',
      'echo "$DB_PASSWORD" | tee deploy.log': 'echo-secret',
      'echo "$DB_PASSWORD" | cat': 'echo-secret',
      'echo "$db_password"': 'echo-secret',
      'restic init --password="$RESTIC_PASSWORD"': 'secret-argument',
      'ansible-playbook site.yml -e "a=1 db_password=$P"': 'secret-extra-var',
      'BWS_ACCESS_TOKEN="$(cat ~/.bws-token)" bws run -- x': 'token-from-file',
      'BWS_ACCESS_TOKEN="$(< token.txt)" bws run -- x': 'token-from-file',
      'export TF_VAR_db_password=literal': 'tf-var-literal',
      'echo $B2_APPLICATION_KEY': 'echo-secret',
      'echo "$AWS_SECRET_ACCESS_KEY"': 'echo-secret',
      'echo $ACCESS_KEY': 'echo-secret',
      'set -Eeuxo pipefail': 'xtrace',
      'bash -Ex deploy.sh': 'xtrace',
      '      - run: env': 'env-dump',
      'bash -c env': 'env-dump',
      "bash -c 'env | sort'": 'env-dump',
      'export HOSTINGER_API_TOKEN="abc123"': 'secret-literal',
      'BWS_ACCESS_TOKEN: abc.def': 'token-literal',
    };
    for (const [line, code] of Object.entries(cases)) {
      assert.ok(
        scanText('x.sh', line).some((f) => f.code === code),
        `${line} should give ${code}`,
      );
      assert.equal(quiet(checkSecretUse, [file('one.sh', `${line}\n`)]), 1, line);
    }
  });

  it('reads -e and --extra-vars in every form, case-insensitively, and allows lookups', () => {
    for (const line of [
      'ansible-playbook s.yml --extra-vars=db_password=x',
      'ansible-playbook s.yml --extra-vars="app=1 db_password=x"',
      'ansible-playbook s.yml -e app=1 -e db_password=x',
      'ansible-playbook s.yml -e "app=1" -e "DB_Password=x"',
    ]) {
      assert.ok(
        scanText('x.sh', line).some((f) => f.code === 'secret-extra-var'),
        line,
      );
    }
    assert.deepEqual(
      scanText(
        'x.sh',
        `ansible-playbook s.yml -e "db_password={{ lookup('env', 'DB_PASSWORD') }}"`,
      ),
      [],
    );
    assert.equal(echoedSecret('echo $Db_Password'), 'Db_Password');
    assert.equal(scanText('x.sh', 'bws_access_token=abc bws run -- x')[0]?.code, 'token-literal');
  });

  it('allows presence checks, references and handed-over values', () => {
    for (const line of [
      '[ -n "${BWS_ACCESS_TOKEN:+set}" ] || exit 1',
      ': "${BWS_ACCESS_TOKEN:?missing}"',
      'echo "HOSTINGER_API_TOKEN: missing" >&2',
      'BWS_ACCESS_TOKEN: ${{ secrets.BWS_ACCESS_TOKEN }}',
      `db_password: "{{ lookup('env', 'DB_PASSWORD') }}"`,
      'restic --password-command "bws-get restic" snapshots',
      'restic --password-file /run/secrets/restic snapshots',
      'echo "$BWS_PROJECT_ID" "$SSH_KEY_FILE"',
      'if [ -z "$DB_PASSWORD" ]; then',
      'env FOO=1 ./run.sh',
      'set -euo pipefail',
    ]) {
      assert.deepEqual(scanText('x.sh', line), [], line);
    }
  });

  it('leaves public keys, names that only end in key and plain TF_VAR_ values alone (S3b)', () => {
    const goodFixture = 'evals/opentofu.behavior/fixtures/good/files/infra/tofu/main.tf';
    assert.equal(quiet(checkSecretUse, [goodFixture]), 0);
    for (const line of [
      '  key  = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEvalOnlyNotARealKey0000000000000000000000 ops"',
      'cache_key=abc',
      'TF_VAR_count=2',
    ]) {
      assert.deepEqual(scanText('x.sh', line), [], line);
    }
    assert.equal(scanText('x.sh', 'export TF_VAR_db_password=abc')[0]?.code, 'tf-var-literal');
  });

  it('catches encoders, a bare export or env, and xtrace after other options (S3)', () => {
    const cases = {
      'echo "$SECRET" | base64': 'echo-secret',
      'echo "$SECRET" | gzip | base64': 'echo-secret',
      export: 'env-dump',
      '/usr/bin/env': 'env-dump',
      'set -o errexit -o xtrace': 'xtrace',
    };
    for (const [line, code] of Object.entries(cases)) {
      assert.ok(
        scanText('x.sh', line).some((f) => f.code === code),
        `${line} should give ${code}`,
      );
    }
    assert.deepEqual(scanText('x.sh', 'echo "$SECRET" | base64 | podman secret create s -'), []);
    assert.deepEqual(scanText('x.sh', 'set -o errexit -o pipefail'), []);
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
