#!/usr/bin/env node
// Prints the version to write for a package: the newest stable release that is at least the
// minimum age old, not deprecated, and not above the registry's `latest` tag. For `node`, the
// newest LTS release. With --check, says whether a given version is that one.
// Usage: node latest-version.mjs <package|node> [--check <version>] [--min-age-days <n>]
//        [--registry <url>] [--json]
// Exit codes: 0 found (and, with --check, the version is the one to use), 1 the checked version
// is not the one to use or nothing qualifies, 2 usage error or the registry could not be read.

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Default minimum release age, matching Renovate's and pnpm's 3 days. */
export const MIN_AGE_DAYS = 3;

/** Plain release versions; anything with a pre-release or build tag is not stable. */
const STABLE = /^v?(\d+)\.(\d+)\.(\d+)$/;

/**
 * @typedef {object} Candidate
 * @property {string} version Version without a leading "v".
 * @property {string} published ISO date it was published.
 * @property {string | null} deprecated Deprecation message, or null.
 * @property {boolean} lts For Node, whether the release is on an LTS line; true for packages.
 */

/**
 * @typedef {object} Verdict
 * @property {boolean} ok True when a version qualifies and, with a checked version, it matches.
 * @property {string} code ok, not-latest, too-new, pre-release, deprecated, not-lts,
 *   unknown-version or none-qualifies.
 * @property {string | null} use The version to write, or null when none qualifies.
 * @property {string} message One line for people.
 */

/** Milliseconds a registry or release-index request may take. */
export const FETCH_TIMEOUT_MS = 15_000;

/**
 * Reads a publish date. A bare date (Node's release index) counts from the end of that day in
 * UTC, so a release is never treated as older than it is.
 * @param {string} date ISO date or date-time.
 * @returns {number} Milliseconds since the epoch, or NaN.
 */
export function publishedAt(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T23:59:59.999Z`) : Date.parse(date);
}

/**
 * Compares two stable versions.
 * @param {string} a Version.
 * @param {string} b Version.
 * @returns {number} Negative when a is lower, positive when higher, 0 when equal.
 */
export function compareVersions(a, b) {
  const pa = (STABLE.exec(a) ?? []).slice(1).map(Number);
  const pb = (STABLE.exec(b) ?? []).slice(1).map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Turns an npm registry document into candidates.
 * @param {{ time?: Record<string, string>, versions?: Record<string, { deprecated?: string }>, 'dist-tags'?: Record<string, string> }} doc
 *   The registry document.
 * @returns {{ candidates: Candidate[], ceiling: string | null }} Candidates, and the `latest` tag.
 */
export function fromRegistry(doc) {
  const time = doc.time ?? {};
  const versions = doc.versions ?? {};
  const candidates = Object.keys(versions).map((version) => ({
    version,
    published: time[version] ?? '',
    deprecated: versions[version]?.deprecated ?? null,
    lts: true,
  }));
  return { candidates, ceiling: doc['dist-tags']?.latest ?? null };
}

/**
 * Turns Node's release index into candidates.
 * @param {Array<{ version: string, date: string, lts: string | false }>} index nodejs.org's
 *   dist/index.json.
 * @returns {{ candidates: Candidate[], ceiling: string | null }} Candidates; Node has no ceiling.
 */
export function fromNodeIndex(index) {
  const candidates = index.map((release) => ({
    version: release.version.replace(/^v/, ''),
    published: release.date,
    deprecated: null,
    lts: release.lts !== false,
  }));
  return { candidates, ceiling: null };
}

/**
 * Picks the version to write and, when asked, judges a given one.
 * @param {{ candidates: Candidate[], ceiling: string | null, now: Date, minAgeDays: number, check: string | null }} input
 *   Candidates, the `latest` tag, the current time, the minimum age and an optional version.
 * @returns {Verdict} The verdict.
 */
export function pickVersion({ candidates, ceiling, now, minAgeDays, check }) {
  const cutoff = now.getTime() - minAgeDays * 86_400_000;
  /**
   * Reports whether a candidate is old enough.
   * @param {Candidate} c Candidate.
   * @returns {boolean} True when published before the cutoff.
   */
  const oldEnough = (c) => c.published !== '' && publishedAt(c.published) <= cutoff;
  const usable = candidates
    .filter((c) => STABLE.test(c.version) && c.deprecated === null && c.lts && oldEnough(c))
    .filter(
      (c) => ceiling === null || !STABLE.test(ceiling) || compareVersions(c.version, ceiling) <= 0,
    )
    .sort((a, b) => compareVersions(b.version, a.version));
  const use = usable[0]?.version ?? null;
  if (check === null) {
    return use === null
      ? { ok: false, code: 'none-qualifies', use, message: 'no stable release qualifies' }
      : { ok: true, code: 'ok', use, message: `use ${use}` };
  }
  const wanted = check.replace(/^v/, '');
  const found = candidates.find((c) => c.version === wanted);
  /**
   * Builds a failing verdict.
   * @param {string} code Stable code.
   * @param {string} why Reason.
   * @returns {Verdict} The verdict.
   */
  const refuse = (code, why) => ({
    ok: false,
    code,
    use,
    message: `${wanted}: ${why}${use === null ? '' : `; use ${use}`}`,
  });
  if (found === undefined) return refuse('unknown-version', 'not published');
  if (!STABLE.test(wanted)) return refuse('pre-release', 'a pre-release, never used');
  if (found.deprecated !== null) return refuse('deprecated', `deprecated: ${found.deprecated}`);
  if (!found.lts) return refuse('not-lts', 'not on an LTS line');
  if (!oldEnough(found)) return refuse('too-new', `published under ${minAgeDays} days ago`);
  if (wanted !== use) return refuse('not-latest', 'not the newest qualifying release');
  return { ok: true, code: 'ok', use, message: `${wanted} is the version to use` };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @param {{ fetchJson?: (url: string) => Promise<unknown>, now?: Date }} [io] Network and clock;
 *   tests pass fakes.
 * @returns {Promise<number>} Exit code.
 */
export async function main(argv, io = {}) {
  const fetchJson =
    io.fetchJson ??
    (async (url) => {
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      return response.json();
    });
  /** @type {{ values: Record<string, string | boolean | undefined>, positionals: string[] }} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        check: { type: 'string' },
        'min-age-days': { type: 'string' },
        registry: { type: 'string' },
        json: { type: 'boolean' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    parsed = { values: {}, positionals: [] };
  }
  const name = parsed.positionals[0];
  const minAgeText = parsed.values['min-age-days'] ?? String(MIN_AGE_DAYS);
  const minAge = /^\d+(?:\.\d+)?$/.test(String(minAgeText)) ? Number(minAgeText) : Number.NaN;
  if (parsed.positionals.length !== 1 || name === undefined || !(minAge >= 0)) {
    process.stderr.write(
      'usage: latest-version.mjs <package|node> [--check <version>] [--min-age-days <n>] [--registry <url>] [--json]\n',
    );
    return 2;
  }
  const registry = String(parsed.values.registry ?? 'https://registry.npmjs.org').replace(
    /\/$/,
    '',
  );
  /** @type {{ candidates: Candidate[], ceiling: string | null }} */
  let source;
  try {
    source =
      name === 'node'
        ? fromNodeIndex(
            /** @type {Array<{ version: string, date: string, lts: string | false }>} */ (
              await fetchJson('https://nodejs.org/dist/index.json')
            ),
          )
        : fromRegistry(
            /** @type {Parameters<typeof fromRegistry>[0]} */ (
              await fetchJson(`${registry}/${name.replace('/', '%2F')}`)
            ),
          );
  } catch (error) {
    process.stderr.write(
      `cannot read the registry: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  const check = typeof parsed.values.check === 'string' ? parsed.values.check : null;
  const verdict = pickVersion({ ...source, now: io.now ?? new Date(), minAgeDays: minAge, check });
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify({ package: name, ...verdict }, null, 2)}\n`);
  } else {
    (verdict.ok ? process.stdout : process.stderr).write(`${name}: ${verdict.message}\n`);
  }
  return verdict.ok ? 0 : 1;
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
  process.exitCode = await main(process.argv.slice(2));
}
