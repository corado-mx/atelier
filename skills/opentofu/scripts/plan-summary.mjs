#!/usr/bin/env node
// Summarizes a saved OpenTofu plan without printing any attribute value: action counts, every
// delete, forget and replace, protected resources the plan would remove, and the plan file's
// SHA-256 so a person approves exactly that file. It runs `tofu show -json <plan>` itself and keeps
// the output in memory, because that JSON holds sensitive values in clear text.
// Usage: node plan-summary.mjs <plan-file> [--protect <address-or-type>]... [--tofu <bin>] [--json]
//        node plan-summary.mjs --from-json <show-json-file> [--protect ...] [--json]   (tests)
// Exit codes: 0 no protected resource removed, 1 a protected resource is deleted, forgotten or
// replaced, or the plan errored, 2 usage error or the plan cannot be read.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Resource types protected by default: losing one loses the server. */
export const DEFAULT_PROTECTED_TYPES = ['hostinger_vps'];

/**
 * @typedef {object} ResourceChange
 * @property {string} address Resource address.
 * @property {string} type Resource type.
 * @property {string[]} actions Planned actions, as `tofu show -json` lists them.
 * @property {string | undefined} reason The plan's `action_reason`, if any.
 */

/**
 * @typedef {object} Summary
 * @property {boolean} ok True when no protected resource is removed and the plan did not error.
 * @property {string | null} sha256 SHA-256 of the plan file, or null when read from JSON.
 * @property {Record<string, number>} counts Count per kind: create, update, replace, delete, forget, read, no-op.
 * @property {{ address: string, kind: string, reason: string | undefined }[]} removals Every delete, forget and replace.
 * @property {{ address: string, kind: string }[]} protectedHits Removals of protected resources.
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
    changes.push({
      address: String(entry.address ?? ''),
      type: String(entry.type ?? ''),
      actions,
      reason: typeof entry.action_reason === 'string' ? entry.action_reason : undefined,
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
 * @returns {Summary} The summary.
 */
export function summarize(changes, errored, protect, sha256) {
  const guarded = new Set([...DEFAULT_PROTECTED_TYPES, ...protect]);
  /** @type {Record<string, number>} */
  const counts = { create: 0, update: 0, replace: 0, delete: 0, forget: 0, read: 0, 'no-op': 0 };
  /** @type {Summary['removals']} */
  const removals = [];
  /** @type {Summary['protectedHits']} */
  const protectedHits = [];
  for (const change of changes) {
    const kind = kindOf(change.actions);
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (kind !== 'replace' && kind !== 'delete' && kind !== 'forget') continue;
    removals.push({ address: change.address, kind, reason: change.reason });
    if (guarded.has(change.address) || guarded.has(change.type)) {
      protectedHits.push({ address: change.address, kind });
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
  for (const h of summary.protectedHits)
    lines.push(`PROTECTED ${h.kind}: ${h.address} — stop and ask a person`);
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
    else if (arg === '--tofu' && argv[i + 1] !== undefined) tofu = argv[++i] ?? 'tofu';
    else if (arg === '--from-json' && argv[i + 1] !== undefined) fromJson = argv[++i];
    else if (!arg?.startsWith('--') && planFile === undefined) planFile = arg;
    else {
      process.stderr.write(`unknown or incomplete argument: ${arg}\n`);
      return 2;
    }
  }
  if ((planFile === undefined) === (fromJson === undefined)) {
    process.stderr.write(
      'usage: plan-summary.mjs <plan-file> [--protect <address-or-type>]... [--tofu <bin>] [--json]\n' +
        '       plan-summary.mjs --from-json <show-json-file> [--protect ...] [--json]\n',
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
    summary = summarize(changes, errored, protect, sha256);
  } catch (error) {
    process.stderr.write(
      `cannot parse the plan JSON: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(summary, null, 2)}\n` : formatText(summary));
  return summary.ok ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
