// @ts-check
// Verifies `.github/scripts/check-gate.mjs` only allows `skipped` for path-filtered clinic jobs
// (and `changes` plus its dependents on `schedule`), failing whenever any other job is skipped.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const gateScript = join(root, '.github/scripts/check-gate.mjs');

/** @type {import('node:http').Server} */
let server;
/** @type {string} */
let apiUrl = '';
/** @type {Array<{ id: number, name: string, status: string }>} */
let apiJobs = [];

/**
 * Runs `.github/scripts/check-gate.mjs` against the local mock GitHub API.
 * @param {string} eventName The GitHub event name (`pull_request`, `schedule`, etc.).
 * @param {Record<string, { result: string, outputs?: Record<string, string> }>} needs The `needs` payload.
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>} Exit code and captured output.
 */
async function runGate(eventName, needs) {
  apiJobs = Object.entries(needs)
    .filter(([, info]) => info.result !== 'skipped')
    .map(([name], index) => ({ id: index + 1, name, status: 'completed' }));
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [gateScript], {
      cwd: root,
      env: {
        ...process.env,
        EVENT_NAME: eventName,
        NEEDS_JSON: JSON.stringify(needs),
        GITHUB_API_URL: apiUrl,
        GITHUB_REPOSITORY: 'corado-mx/atelier',
        GITHUB_RUN_ID: '1',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_TOKEN: 'synthetic-test-token',
        GITHUB_WORKFLOW_REF: 'corado-mx/atelier/.github/workflows/ci.yml@refs/heads/main',
      },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = /** @type {{ code?: number, stdout?: string, stderr?: string }} */ (error);
    return {
      code: typeof failed.code === 'number' ? failed.code : 1,
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? '',
    };
  }
}

/**
 * Builds the baseline passing non-clinic jobs.
 * @returns {Record<string, { result: string }>} Map of required non-clinic job results.
 */
function baseJobs() {
  return {
    install: { result: 'success' },
    format: { result: 'success' },
    lint: { result: 'success' },
    typecheck: { result: 'success' },
    unused: { result: 'success' },
    imports: { result: 'success' },
    test: { result: 'success' },
    audit: { result: 'success' },
    workflows: { result: 'success' },
    gitleaks: { result: 'success' },
    skills: { result: 'success' },
    guard: { result: 'success' },
    atelier: { result: 'success' },
  };
}

before(async () => {
  server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url?.includes('/jobs?')) {
      res.end(JSON.stringify({ jobs: apiJobs }));
      return;
    }
    if (req.url?.includes('/annotations?')) {
      res.end(JSON.stringify([]));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ message: 'not found' }));
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(undefined));
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  apiUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve(undefined)));
  });
});

test('passes when only path-filtered clinic jobs are skipped on pull_request', async () => {
  const res = await runGate('pull_request', {
    ...baseJobs(),
    changes: { result: 'success', outputs: { 'clinic-rust': 'false', 'clinic-web': 'false' } },
    'clinic-rust': { result: 'skipped' },
    'clinic-web': { result: 'skipped' },
  });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /All \d+ jobs passed/);
});

test('fails when a non-clinic job is skipped on pull_request', async () => {
  const res = await runGate('pull_request', {
    ...baseJobs(),
    lint: { result: 'skipped' },
    changes: { result: 'success', outputs: { 'clinic-rust': 'false', 'clinic-web': 'false' } },
    'clinic-rust': { result: 'skipped' },
    'clinic-web': { result: 'skipped' },
  });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Required job check failed: lint: skipped \(expected success\)/);
});

test('fails when a non-clinic job is skipped even if changes emits false for it', async () => {
  const res = await runGate('pull_request', {
    ...baseJobs(),
    lint: { result: 'skipped' },
    changes: {
      result: 'success',
      outputs: { lint: 'false', 'clinic-rust': 'false', 'clinic-web': 'false' },
    },
    'clinic-rust': { result: 'skipped' },
    'clinic-web': { result: 'skipped' },
  });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Required job check failed: lint: skipped \(expected success\)/);
});

test('fails when a path-filtered clinic job is skipped while changes marked it true', async () => {
  const res = await runGate('pull_request', {
    ...baseJobs(),
    changes: { result: 'success', outputs: { 'clinic-rust': 'true', 'clinic-web': 'true' } },
    'clinic-rust': { result: 'skipped' },
    'clinic-web': { result: 'success' },
  });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Required job check failed: clinic-rust: skipped \(expected success\)/);
});

test('passes on schedule when changes and path-filtered clinic jobs are skipped', async () => {
  const res = await runGate('schedule', {
    ...baseJobs(),
    changes: { result: 'skipped', outputs: {} },
    'clinic-rust': { result: 'skipped' },
    'clinic-web': { result: 'skipped' },
  });
  assert.equal(res.code, 0, res.stderr);
});

test('fails on schedule when a non-clinic job is skipped', async () => {
  const res = await runGate('schedule', {
    ...baseJobs(),
    test: { result: 'skipped' },
    changes: { result: 'skipped', outputs: {} },
    'clinic-rust': { result: 'skipped' },
    'clinic-web': { result: 'skipped' },
  });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /Required job check failed: test: skipped \(expected success\)/);
});
