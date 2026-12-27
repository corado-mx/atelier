#!/usr/bin/env node
// @ts-check
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PROJECT_SLUG = 'consultorio-demo';
const PROJECT_PLATFORM = 'rust';
const DSN_KEY_NAME = 'clinic-app';
const BWS_PROJECT_NAME = 'dev-test';
const BWS_SECRET_KEY = 'CLINIC_SENTRY_DSN';

/** Server-side Sentry project scrubbing settings applied immediately after project creation. */
export const SERVER_SIDE_SCRUB_SETTINGS = {
  dataScrubber: true,
  dataScrubberDefaults: true,
  scrubIPAddresses: true,
  sensitiveFields: ['name', 'phone', 'email', 'note', 'consent', 'curp', 'diagnosis'],
};

/**
 * Validates that a Sentry base URL uses `https:` and targets a `sentry.io` host.
 * @param {string} rawUrl Candidate Sentry API URL.
 * @returns {string} Normalized URL without trailing slashes.
 */
export function assertSentryBaseUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Sentry URL must use https: (received "${parsed.protocol}").`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'sentry.io' && !host.endsWith('.sentry.io')) {
    throw new Error(`Sentry URL host must be sentry.io or *.sentry.io (received "${host}").`);
  }
  return parsed.origin;
}

/**
 * Asserts that a Sentry-token script only runs outside CI or on `workflow_dispatch`.
 * Refuses `pull_request`, `pull_request_target`, `push`, `schedule`, and every other CI event.
 * @param {NodeJS.ProcessEnv} env Environment variables map.
 */
export function assertAllowedCiContext(env) {
  const eventName = env['GITHUB_EVENT_NAME']?.trim() ?? '';
  const inCi =
    env['CI'] === 'true' ||
    env['CI'] === '1' ||
    env['GITHUB_ACTIONS'] === 'true' ||
    eventName.length > 0;
  if (inCi && eventName !== 'workflow_dispatch') {
    throw new Error(
      `Refusing to run Sentry token script in CI event "${eventName || 'unset'}"; only workflow_dispatch or local non-CI runs are allowed.`,
    );
  }
}

/**
 * Validates environment requirements for `setup-sentry.mjs`:
 * - Runs only outside CI or on `workflow_dispatch` (refuses `pull_request_target` and all other CI events).
 * - Requires `SENTRY_AUTH_TOKEN`, explicit `SENTRY_ORG`, and explicit `SENTRY_TEAM` (no fallback).
 * - Requires an `https://` `sentry.io` base URL.
 * @param {NodeJS.ProcessEnv} env Environment variables map.
 * @returns {{ token: string, rootUrl: string, orgSlug: string, teamSlug: string }} Validated config.
 */
export function resolveSetupConfig(env) {
  assertAllowedCiContext(env);
  const token = env['SENTRY_AUTH_TOKEN']?.trim();
  if (!token) {
    throw new Error(
      'SENTRY_AUTH_TOKEN is required. Run via: bws run -- platform/telemetry/scripts/setup-sentry.mjs',
    );
  }
  const orgSlug = env['SENTRY_ORG']?.trim();
  if (!orgSlug) {
    throw new Error(
      'SENTRY_ORG is required (for example SENTRY_ORG=corado-mx); implicit orgs[0] fallback is disabled.',
    );
  }
  const teamSlug = env['SENTRY_TEAM']?.trim();
  if (!teamSlug) {
    throw new Error(
      'SENTRY_TEAM is required (for example SENTRY_TEAM=corado-mx); implicit teams[0] fallback is disabled.',
    );
  }
  const rootUrl = assertSentryBaseUrl(env['SENTRY_URL'] ?? 'https://sentry.io');
  return { token, rootUrl, orgSlug, teamSlug };
}

/**
 * Loads key=value pairs from a dotenv-style file without mutating process.env.
 * @param {string} filePath Path to the env file.
 * @returns {Record<string, string>} Parsed environment variables.
 */
function parseEnvFile(filePath) {
  /** @type {Record<string, string>} */
  const vars = {};
  if (!existsSync(filePath)) {
    return vars;
  }
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const stripped = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eqIndex = stripped.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = stripped.slice(0, eqIndex).trim();
    let value = stripped.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    vars[key] = value;
  }
  return vars;
}

/**
 * Builds the environment object used to invoke `bws` subcommands.
 * `bws run` intentionally strips `BWS_ACCESS_TOKEN`, so we reload it only for the child call.
 * @returns {NodeJS.ProcessEnv} Environment with `BWS_ACCESS_TOKEN` populated when available.
 */
function buildBwsEnv() {
  if (process.env['BWS_ACCESS_TOKEN']) {
    return { ...process.env };
  }
  const envPath =
    process.env['BWS_ENV_FILE'] ??
    join(homedir(), '.local', 'share', 'corado-mx', 'pending-secrets', 'bws.env');
  const fileVars = parseEnvFile(envPath);
  if (!fileVars['BWS_ACCESS_TOKEN']) {
    throw new Error(
      `BWS_ACCESS_TOKEN is not set and could not be loaded from ${envPath}. Source bws.env first.`,
    );
  }
  return { ...process.env, ...fileVars };
}

/**
 * Error raised when a Sentry REST API call responds with a non-2xx HTTP status.
 */
class SentryHttpError extends Error {
  /**
   * @param {number} status HTTP status code.
   * @param {string} message Error detail.
   */
  constructor(status, message) {
    super(message);
    this.name = 'SentryHttpError';
    this.status = status;
  }
}

/**
 * Calls the Sentry REST API and returns the parsed JSON body.
 * @param {string} baseUrl Validated https `sentry.io` base URL.
 * @param {string} path Endpoint path starting with `/api/0/`.
 * @param {string} token Sentry bearer token.
 * @param {{ method?: string, body?: unknown }} [options] Optional method and JSON payload.
 * @returns {Promise<unknown>} Parsed JSON response.
 */
async function sentryRequest(baseUrl, path, token, options = {}) {
  const safeBase = assertSentryBaseUrl(baseUrl);
  const method = options.method ?? 'GET';
  /** @type {Record<string, string>} */
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  /** @type {RequestInit} */
  const init = { method, headers };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(`${safeBase}${path}`, init);
  if (!response.ok) {
    const detail = await response.text();
    throw new SentryHttpError(
      response.status,
      `Sentry ${method} ${path} failed (${response.status}): ${detail}`,
    );
  }
  return response.json();
}

/**
 * Fetches the token's granted scopes from Sentry's root API endpoint for error diagnostics.
 * @param {string} rootUrl Sentry API base URL.
 * @param {string} token Sentry bearer token.
 * @returns {Promise<string[]>} List of scopes granted to the token.
 */
async function readTokenScopes(rootUrl, token) {
  try {
    const info = /** @type {{ auth?: { scopes?: string[] } }} */ (
      await sentryRequest(rootUrl, '/api/0/', token)
    );
    return info.auth?.scopes ?? [];
  } catch {
    return [];
  }
}

/**
 * Runs a `bws` command and returns its parsed JSON output without logging secret values.
 * @param {string[]} args Arguments passed to `bws`.
 * @param {NodeJS.ProcessEnv} env Environment containing `BWS_ACCESS_TOKEN`.
 * @returns {unknown} Parsed JSON response from `bws`.
 */
function runBwsJson(args, env) {
  const stdout = execFileSync('bws', [...args, '-o', 'json'], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(stdout);
}

/**
 * Ensures the `consultorio-demo` Sentry project exists with server-side PII scrubbing enabled,
 * ensures its DSN key exists, and stores `CLINIC_SENTRY_DSN` in Bitwarden `dev-test`.
 */
async function main() {
  const { token, rootUrl, orgSlug, teamSlug } = resolveSetupConfig(process.env);

  const orgs =
    /** @type {Array<{ slug: string, links?: { organizationUrl?: string, regionUrl?: string } }>} */ (
      await sentryRequest(rootUrl, '/api/0/organizations/', token)
    );
  const org = orgs.find((item) => item.slug === orgSlug);
  if (!org) {
    throw new Error(`Sentry organization "${orgSlug}" not found for SENTRY_AUTH_TOKEN.`);
  }

  const regionUrl = assertSentryBaseUrl(org.links?.regionUrl ?? rootUrl);
  const orgUrl = assertSentryBaseUrl(org.links?.organizationUrl ?? rootUrl);

  const teams = /** @type {Array<{ slug: string }>} */ (
    await sentryRequest(regionUrl, `/api/0/organizations/${org.slug}/teams/`, token)
  );
  const team = teams.find((item) => item.slug === teamSlug);
  if (!team) {
    throw new Error(`Sentry team "${teamSlug}" not found in organization "${org.slug}".`);
  }

  const projects =
    /** @type {Array<{ id: string, slug: string, name: string, platform: string | null }>} */ (
      await sentryRequest(regionUrl, `/api/0/organizations/${org.slug}/projects/`, token)
    );
  let project = projects.find((item) => item.slug === PROJECT_SLUG);
  let projectAction = 'existing';

  if (!project) {
    try {
      project = /** @type {{ id: string, slug: string, name: string, platform: string | null }} */ (
        await sentryRequest(regionUrl, `/api/0/teams/${org.slug}/${team.slug}/projects/`, token, {
          method: 'POST',
          body: {
            name: PROJECT_SLUG,
            slug: PROJECT_SLUG,
            platform: PROJECT_PLATFORM,
          },
        })
      );
    } catch (error) {
      if (error instanceof SentryHttpError && error.status === 403) {
        const scopes = await readTokenScopes(rootUrl, token);
        throw new Error(
          `Cannot create Sentry project "${PROJECT_SLUG}" in "${org.slug}/${team.slug}": HTTP 403. ` +
            `Current SENTRY_AUTH_TOKEN scopes: [${scopes.join(', ')}]. ` +
            `Grant "project:write" (or "project:admin") to SENTRY_AUTH_TOKEN and re-run.`,
          { cause: error },
        );
      }
      throw error;
    }
    projectAction = 'created';
  }

  // Enforce server-side PII scrubbing on the Sentry project.
  await sentryRequest(regionUrl, `/api/0/projects/${org.slug}/${project.slug}/`, token, {
    method: 'PUT',
    body: SERVER_SIDE_SCRUB_SETTINGS,
  });

  const keys = /** @type {Array<{ id: string, name: string, dsn: { public: string } }>} */ (
    await sentryRequest(regionUrl, `/api/0/projects/${org.slug}/${project.slug}/keys/`, token)
  );
  let dsnKey = keys.find((item) => item.name === DSN_KEY_NAME);
  let keyAction = 'existing';

  if (!dsnKey) {
    dsnKey = /** @type {{ id: string, name: string, dsn: { public: string } }} */ (
      await sentryRequest(regionUrl, `/api/0/projects/${org.slug}/${project.slug}/keys/`, token, {
        method: 'POST',
        body: { name: DSN_KEY_NAME },
      })
    );
    keyAction = 'created';
  }

  const dsnValue = dsnKey.dsn.public;
  if (!dsnValue) {
    throw new Error('Sentry key response did not include dsn.public.');
  }

  const bwsEnv = buildBwsEnv();
  const bwsProjects = /** @type {Array<{ id: string, name: string }>} */ (
    runBwsJson(['project', 'list'], bwsEnv)
  );
  const devTestProject = bwsProjects.find((item) => item.name === BWS_PROJECT_NAME);
  if (!devTestProject) {
    throw new Error(`Bitwarden project "${BWS_PROJECT_NAME}" not found.`);
  }

  const existingSecrets = /** @type {Array<{ id: string, key: string }>} */ (
    runBwsJson(['secret', 'list', devTestProject.id], bwsEnv)
  );
  const existingSecret = existingSecrets.find((item) => item.key === BWS_SECRET_KEY);

  /** @type {string} */
  let secretId;
  let secretAction = 'created';
  if (existingSecret) {
    const edited = /** @type {{ id: string }} */ (
      runBwsJson(['secret', 'edit', '--value', dsnValue, existingSecret.id], bwsEnv)
    );
    secretId = edited.id;
    secretAction = 'updated';
  } else {
    const created = /** @type {{ id: string }} */ (
      runBwsJson(
        [
          'secret',
          'create',
          '--note',
          `Sentry DSN for ${org.slug}/${project.slug} (COR-143)`,
          BWS_SECRET_KEY,
          dsnValue,
          devTestProject.id,
        ],
        bwsEnv,
      )
    );
    secretId = created.id;
  }

  const summary = {
    organization: org.slug,
    team: team.slug,
    regionUrl,
    projectSlug: project.slug,
    projectId: project.id,
    projectPlatform: project.platform,
    projectAction,
    projectUrl: `${orgUrl}/projects/${project.slug}/`,
    serverSideScrubbing: SERVER_SIDE_SCRUB_SETTINGS,
    dsnKeyId: dsnKey.id,
    dsnKeyName: dsnKey.name,
    dsnKeyAction: keyAction,
    bitwardenProject: devTestProject.name,
    bitwardenSecretKey: BWS_SECRET_KEY,
    bitwardenSecretId: secretId,
    bitwardenSecretAction: secretAction,
  };
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
