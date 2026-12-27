import { readFileSync } from 'node:fs';

// Aggregate gate: fail unless every needed job passed, then fail on any warning annotation in this run.
const needs = JSON.parse(process.env.NEEDS_JSON);
const eventName = process.env.EVENT_NAME;

/**
 * Lists job ids in a workflow whose `needs` includes `changes` (excluding `check`).
 * @param {string} workflowPath Path to the workflow YAML file.
 * @returns {Set<string>} Job ids gated by `changes`.
 */
function jobsGatedByChanges(workflowPath) {
  const gated = new Set();
  const text = readFileSync(workflowPath, 'utf8');
  const at = text.indexOf('\njobs:\n');
  if (at === -1) return gated;
  for (const block of text.slice(at + '\njobs:\n'.length).split(/^(?= {2}\S+:\n)/m)) {
    const id = block.slice(2, block.indexOf(':'));
    if (id === '' || id === 'check' || id === 'changes') continue;
    const stepsAt = block.indexOf('\n    steps:\n');
    const header = stepsAt === -1 ? block : block.slice(0, stepsAt);
    if (
      /^ {4}needs:\s*changes\s*$/m.test(header) ||
      /^ {4}needs:\s*\[[^\]]*\bchanges\b/m.test(header)
    ) {
      gated.add(id);
      continue;
    }
    const needsMatch = header.match(/^ {4}needs:\n((?: {6}- .+\n?)*)/m);
    if (needsMatch !== null && /^ {6}- changes\s*$/m.test(needsMatch[1] ?? '')) {
      gated.add(id);
    }
  }
  return gated;
}

const workflowRef = process.env.GITHUB_WORKFLOW_REF ?? '';
const workflowPathMatch = workflowRef.match(/^[^/]+\/[^/]+\/([^@]+)@/);
const workflowPath = workflowPathMatch?.[1] ?? '.github/workflows/ci.yml';
const changes = needs.changes;
const gatedByChanges = changes !== undefined ? jobsGatedByChanges(workflowPath) : new Set();

const failures = [];

for (const [job, info] of Object.entries(needs)) {
  const skippable =
    (job === 'pr-title' && eventName !== 'pull_request') ||
    (changes?.result === 'success' &&
      gatedByChanges.has(job) &&
      changes.outputs?.[job] === 'false') ||
    (eventName === 'schedule' &&
      changes?.result === 'skipped' &&
      (job === 'changes' || gatedByChanges.has(job)));
  const allowed = skippable ? ['skipped', 'success'] : ['success'];
  if (!allowed.includes(info.result)) {
    failures.push(`${job}: ${info.result} (expected ${allowed.join(' or ')})`);
  }
}

if (failures.length > 0) {
  for (const msg of failures) {
    console.error(`::error::Required job check failed: ${msg}`);
  }
  process.exit(1);
}

const api = process.env.GITHUB_API_URL;
const repo = process.env.GITHUB_REPOSITORY;
const runId = process.env.GITHUB_RUN_ID;
const runAttempt = process.env.GITHUB_RUN_ATTEMPT;
const headers = {
  Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

/**
 * Reads every page of a GitHub API list.
 * @param {string} url The first page.
 * @param {(data: any) => unknown[]} extract Picks the items out of one page.
 * @returns {Promise<unknown[]>} The items of all pages.
 */
async function fetchAll(url, extract) {
  const items = [];
  let nextUrl = url;
  while (nextUrl) {
    const res = await fetch(nextUrl, { headers });
    if (!res.ok) {
      throw new Error(`GitHub API ${res.status} for ${nextUrl}: ${await res.text()}`);
    }
    const data = await res.json();
    items.push(...extract(data));
    const link = res.headers.get('link') ?? '';
    const match = link.match(/<([^>]+)>;\s*rel="next"/);
    nextUrl = match ? match[1] : null;
  }
  return items;
}

const jobs = await fetchAll(
  `${api}/repos/${repo}/actions/runs/${runId}/attempts/${runAttempt}/jobs?per_page=100`,
  (d) => d.jobs ?? [],
);

const others = jobs.filter((job) => job.name !== 'check');
const unfinished = others.filter((job) => job.status !== 'completed');
for (const job of unfinished) {
  console.error(`::error::Job ${job.name} is ${job.status}, so its annotations cannot be checked`);
}
const ran = Object.values(needs).filter((info) => info.result !== 'skipped').length;
if (others.length < ran) {
  console.error(`::error::The API listed ${others.length} jobs but ${ran} needed jobs ran`);
  process.exit(1);
}
if (unfinished.length > 0) process.exit(1);

const warnings = [];
let checked = 0;
for (const job of others) {
  checked += 1;
  const annotations = await fetchAll(
    `${api}/repos/${repo}/check-runs/${job.id}/annotations?per_page=100`,
    (d) => (Array.isArray(d) ? d : []),
  );
  for (const a of annotations) {
    if (a.annotation_level === 'warning' || a.annotation_level === 'failure') {
      warnings.push(
        `${job.name} (${a.path}:${a.start_line}) [${a.annotation_level}]: ${a.message}`,
      );
    }
  }
}

if (warnings.length > 0) {
  for (const w of warnings) {
    console.error(`::error::Annotation gate failed: ${w}`);
  }
  process.exit(1);
}

console.log(
  `All ${Object.keys(needs).length} jobs passed; checked ${checked} completed jobs with 0 warning annotations.`,
);
