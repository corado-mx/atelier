// Aggregate gate: fail unless every needed job passed, then fail on any warning annotation in this run.
const needs = JSON.parse(process.env.NEEDS_JSON);
const eventName = process.env.EVENT_NAME;
const failures = [];

for (const [job, info] of Object.entries(needs)) {
  const allowed =
    job === 'pr-title' && eventName !== 'pull_request' ? ['skipped', 'success'] : ['success'];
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
