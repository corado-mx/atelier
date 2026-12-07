#!/usr/bin/env node
// Summarizes a saved OpenTofu plan without printing any attribute value: action counts, every
// delete, forget and replace, protected resources the plan would remove, wipe or create, and the
// plan file's SHA-256 so a person approves exactly that file. It runs `tofu show -json <plan>`
// itself and keeps the output in memory, because that JSON holds sensitive values in clear text.
// A protected resource is hit when it is deleted, forgotten or replaced; when an in-place update
// changes an attribute that wipes or replaces it (for `hostinger_vps`: `template_id` reinstalls
// the OS; `plan`, `data_center_id` and `password` force a new server); and when it is created,
// unless `--allow-create <address>` names it (the first provisioning, after a person says yes).
// `--protect` matches a type, an address, an address without its instance key (`addr` matches
// `addr[0]` and `addr["x"]`) and an address inside any module (`module.x.addr`).
// `--allow-create` takes one full instance address exactly as the plan prints it
// (`hostinger_vps.web`, `hostinger_vps.web[0]`, `module.x.hostinger_vps.web`) and allows that one
// create only; a type or any other partial form is a usage error, so no flag allows several servers.
// Usage: node plan-summary.mjs <plan-file> [--protect <address-or-type>]...
//          [--allow-create <address>]... [--tofu <bin>] [--json]
//        node plan-summary.mjs --from-json <show-json-file> [same options]   (tests)
// Exit codes: 0 no protected resource hit, 1 a protected resource is hit or the plan errored,
// 2 usage error or the plan cannot be read.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Resource types protected by default: losing one loses the server. */
export const DEFAULT_PROTECTED_TYPES = ['hostinger_vps'];

/**
 * Attributes whose change in an in-place update wipes or replaces a resource, by type. Provider
 * 0.1.23: `template_id` reinstalls the OS; the others are ForceNew.
 * @type {Record<string, string[]>}
 */
export const WIPING_ATTRIBUTES = {
  hostinger_vps: ['template_id', 'plan', 'data_center_id', 'password'],
};

/**
 * @typedef {object} ResourceChange
 * @property {string} address Resource address.
 * @property {string} type Resource type.
 * @property {string[]} actions Planned actions, as `tofu show -json` lists them.
 * @property {string | undefined} reason The plan's `action_reason`, if any.
 * @property {string[]} wipes Names of wiping attributes this change alters (never their values).
 */

/**
 * @typedef {object} Summary
 * @property {boolean} ok True when no protected resource is removed and the plan did not error.
 * @property {string | null} sha256 SHA-256 of the plan file, or null when read from JSON.
 * @property {Record<string, number>} counts Count per kind: create, update, replace, delete, forget, read, no-op.
 * @property {{ address: string, kind: string, reason: string | undefined }[]} removals Every delete, forget and replace.
 * @property {{ address: string, kind: string, attributes?: string[] }[]} protectedHits Protected
 *   resources deleted, forgotten, replaced, wiped by an update, or created without permission.
 * @property {boolean} errored The plan's own `errored` flag.
 */

/**
 * Names the kind of change a list of actions makes.
 * @param {string[]} actions Planned actions.
 * @returns {string} create, update, replace, delete, forget, read or no-op.
 */
export function kindOf(actions) {
  const set = new Set(actions);
  if (set.has('create') && (set.has('delete') || set.has('forget'))) return 'replace';
  if (set.has('delete')) return 'delete';
  if (set.has('forget')) return 'forget';
  if (set.has('create')) return 'create';
  if (set.has('update')) return 'update';
  if (set.has('read')) return 'read';
  return 'no-op';
}

/**
 * Returns the forms an address matches under: itself, without its instance key, without its
 * module path, and without both.
 * @param {string} address A resource address such as `module.app.hostinger_vps.web["a"]`.
 * @returns {string[]} The forms.
 */
export function addressForms(address) {
  const bare = address.replace(/\[[^\]]*\]$/, '');
  const noModuleKeys = address.replace(/(module\.[^.[]+)\[[^\]]*\]/g, '$1');
  const local = address.replace(/^(?:module\.[^.[]+(?:\[[^\]]*\])?\.)+/, '');
  const unkey = (/** @type {string} */ a) => a.replace(/\[[^\]]*\]$/, '');
  return [...new Set([address, bare, noModuleKeys, unkey(noModuleKeys), local, unkey(local)])];
}

/**
 * Tells whether a value is a full resource instance address: an optional module path, a type and
 * a name, and an optional instance key. A type alone, a wildcard or a module alone is not.
 * @param {string} value The value.
 * @returns {boolean} True for an instance address.
 */
export function isInstanceAddress(value) {
  return /^(?:module\.[A-Za-z_][\w-]*(?:\[[^\]]+\])?\.)*(?!module\.)[a-z][a-z0-9_]*\.[A-Za-z_][\w-]*(?:\[[^\]]+\])?$/.test(
    value,
  );
}

/**
 * Tells whether a change matches any entry of a list of types and addresses.
 * @param {{ address: string, type: string }} change The change.
 * @param {Set<string>} list Types and addresses.
 * @returns {boolean} True on a match.
 */
function matches(change, list) {
  return list.has(change.type) || addressForms(change.address).some((form) => list.has(form));
}

/**
 * Names the wiping attributes whose value differs between before and after, or is unknown after.
 * Compares in memory and returns names only.
 * @param {string} type Resource type.
 * @param {Record<string, unknown>} change The plan's `change` object.
 * @returns {string[]} Attribute names.
 */
export function wipingChanges(type, change) {
  const names = WIPING_ATTRIBUTES[type] ?? [];
  const before = /** @type {Record<string, unknown>} */ (change.before ?? {});
  const after = /** @type {Record<string, unknown>} */ (change.after ?? {});
  const unknown = /** @type {Record<string, unknown>} */ (change.after_unknown ?? {});
  return names.filter(
    (name) =>
      unknown[name] === true || JSON.stringify(before[name]) !== JSON.stringify(after[name]),
  );
}

/**
 * Reads the resource changes out of parsed `tofu show -json` output.
 * @param {unknown} plan Parsed JSON.
 * @returns {{ changes: ResourceChange[], errored: boolean }} The changes and the errored flag.
 */
export function readChanges(plan) {
  if (typeof plan !== 'object' || plan === null) throw new Error('plan JSON is not an object');
  const record = /** @type {Record<string, unknown>} */ (plan);
  const raw = Array.isArray(record.resource_changes) ? record.resource_changes : [];
  /** @type {ResourceChange[]} */
  const changes = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const entry = /** @type {Record<string, unknown>} */ (item);
    const change = /** @type {Record<string, unknown>} */ (entry.change ?? {});
    const actions = Array.isArray(change.actions) ? change.actions.map(String) : [];
    const type = String(entry.type ?? '');
    changes.push({
      address: String(entry.address ?? ''),
      type,
      actions,
      reason: typeof entry.action_reason === 'string' ? entry.action_reason : undefined,
      wipes: actions.includes('update') ? wipingChanges(type, change) : [],
    });
  }
  return { changes, errored: record.errored === true };
}

/**
 * Builds the summary.
 * @param {ResourceChange[]} changes Resource changes.
 * @param {boolean} errored The plan's errored flag.
 * @param {string[]} protect Protected addresses or types, on top of the defaults.
 * @param {string | null} sha256 The plan file's hash.
 * @param {string[]} [allowCreate] Protected addresses a person allowed to be created.
 * @returns {Summary} The summary.
 */
export function summarize(changes, errored, protect, sha256, allowCreate = []) {
  const guarded = new Set([...DEFAULT_PROTECTED_TYPES, ...protect]);
  const creatable = new Set(allowCreate);
  /** @type {Set<string>} */
  const usedCreates = new Set();
  /** @type {Record<string, number>} */
  const counts = { create: 0, update: 0, replace: 0, delete: 0, forget: 0, read: 0, 'no-op': 0 };
  /** @type {Summary['removals']} */
  const removals = [];
  /** @type {Summary['protectedHits']} */
  const protectedHits = [];
  for (const change of changes) {
    const kind = kindOf(change.actions);
    counts[kind] = (counts[kind] ?? 0) + 1;
    const isProtected = matches(change, guarded);
    if (kind === 'replace' || kind === 'delete' || kind === 'forget') {
      removals.push({ address: change.address, kind, reason: change.reason });
      if (isProtected) protectedHits.push({ address: change.address, kind });
    } else if (kind === 'update' && isProtected && change.wipes.length > 0) {
      protectedHits.push({
        address: change.address,
        kind: 'wiping update',
        attributes: change.wipes,
      });
    } else if (kind === 'create' && isProtected) {
      // Exact instance address only: one flag, one create.
      if (creatable.has(change.address) && !usedCreates.has(change.address)) {
        usedCreates.add(change.address);
      } else {
        protectedHits.push({ address: change.address, kind: 'create' });
      }
    }
  }
  return {
    ok: protectedHits.length === 0 && !errored,
    sha256,
    counts,
    removals,
    protectedHits,
    errored,
  };
}

/**
 * Formats the summary for people.
 * @param {Summary} summary The summary.
 * @returns {string} Text.
 */
export function formatText(summary) {
  const lines = [];
  lines.push(`plan sha256: ${summary.sha256 ?? '(read from JSON)'}`);
  lines.push(
    Object.entries(summary.counts)
      .filter(([, n]) => n > 0)
      .map(([kind, n]) => `${kind} ${n}`)
      .join(', ') || 'no changes',
  );
  for (const r of summary.removals)
    lines.push(`${r.kind}: ${r.address}${r.reason ? ` (${r.reason})` : ''}`);
  for (const h of summary.protectedHits) {
    const attrs = h.attributes ? ` (changes ${h.attributes.join(', ')})` : '';
    lines.push(`PROTECTED ${h.kind}: ${h.address}${attrs} — stop and ask a person`);
  }
  if (summary.errored) lines.push('the plan errored: fix it and plan again');
  lines.push(summary.ok ? 'verdict: ok to show for approval' : 'verdict: blocked');
  return `${lines.join('\n')}\n`;
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  /** @type {string[]} */
  const protect = [];
  /** @type {string[]} */
  const allowCreate = [];
  let json = false;
  let tofu = 'tofu';
  /** @type {string | undefined} */
  let fromJson;
  /** @type {string | undefined} */
  let planFile;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') json = true;
    else if (arg === '--protect' && argv[i + 1] !== undefined) protect.push(argv[++i] ?? '');
    else if (arg === '--allow-create' && argv[i + 1] !== undefined) {
      const address = argv[++i] ?? '';
      if (!isInstanceAddress(address)) {
        process.stderr.write(
          `--allow-create needs one full resource instance address as the plan prints it, not ${JSON.stringify(address)}\n`,
        );
        return 2;
      }
      allowCreate.push(address);
    } else if (arg === '--tofu' && argv[i + 1] !== undefined) tofu = argv[++i] ?? 'tofu';
    else if (arg === '--from-json' && argv[i + 1] !== undefined) fromJson = argv[++i];
    else if (!arg?.startsWith('--') && planFile === undefined) planFile = arg;
    else {
      process.stderr.write(`unknown or incomplete argument: ${arg}\n`);
      return 2;
    }
  }
  if ((planFile === undefined) === (fromJson === undefined)) {
    process.stderr.write(
      'usage: plan-summary.mjs <plan-file> [--protect <address-or-type>]... ' +
        '[--allow-create <address>]... [--tofu <bin>] [--json]\n' +
        '       plan-summary.mjs --from-json <show-json-file> [same options]\n',
    );
    return 2;
  }

  /** @type {string} */
  let text;
  /** @type {string | null} */
  let sha256 = null;
  try {
    if (fromJson !== undefined) {
      text = readFileSync(fromJson, 'utf8');
    } else {
      const file = /** @type {string} */ (planFile);
      sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
      const run = spawnSync(tofu, ['show', '-json', '-no-color', file], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      });
      if (run.status !== 0) {
        // Never echo stdout: it may hold values. stderr carries OpenTofu's own error text.
        process.stderr.write(
          `tofu show failed (exit ${run.status ?? 'none'}): ${run.stderr ?? ''}\n`,
        );
        return 2;
      }
      text = run.stdout;
    }
  } catch (error) {
    process.stderr.write(
      `cannot read the plan: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }

  /** @type {Summary} */
  let summary;
  try {
    const { changes, errored } = readChanges(JSON.parse(text));
    summary = summarize(changes, errored, protect, sha256, allowCreate);
  } catch (error) {
    process.stderr.write(
      `cannot parse the plan JSON: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(summary, null, 2)}\n` : formatText(summary));
  return summary.ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink such as a package manager's bin link (Node resolves symlinks in `import.meta.url` but not
 * in `process.argv[1]`).
 * @returns {boolean} True when run as a command, false when imported.
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
