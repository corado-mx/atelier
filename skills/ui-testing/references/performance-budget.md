# The speed budget: INP from web-vitals, Lighthouse CI kept private

Interaction to Next Paint (INP) stays under 200 ms, measured with `web-vitals` inside Playwright.
Lighthouse CI adds lab checks with `error` assertions and writes its reports to files. Both run as
required jobs of the release workflow.

## Why

Lighthouse navigation runs have no interactions and timespan runs give no score, so Lighthouse
cannot measure INP. Lighthouse CI uploads reports to public storage by default, readable by anyone
with the link. And a nightly job cannot block a release: only a required job on the release commit
can.

## INP in a perf project

```ts
// playwright.config.ts
projects: [
  { name: 'perf', testMatch: /.*\.perf\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
],
```

```ts
// test/e2e/board.perf.spec.ts
test('moving an issue stays under the INP budget @probe', async ({ page }) => {
  const values: number[] = [];
  for (let run = 0; run < 5; run += 1) {
    values.push(await measureInp(page, (board) => board.moveIssue(issueId, 'Done')));
  }
  expect(median(values)).toBeLessThan(200);
});
```

`measureInp` opens the page with the `web-vitals` IIFE added by `addInitScript`, slows the CPU 4x
through the Chrome DevTools Protocol (`Emulation.setCPUThrottlingRate`, rate 4) because CI machines
are faster than users' phones, registers `onINP(cb, { reportAllChanges: true })`, runs the action,
then hides the page to make `web-vitals` report the final value. Run against a production build;
a dev build is many times slower.

Wrong: read INP from Lighthouse.

```js
assertions: { 'interaction-to-next-paint': ['error', { maxNumericValue: 200 }] }
```

## Lighthouse CI

```js
// lighthouserc.cjs
module.exports = {
  ci: {
    collect: { staticDistDir: './dist', numberOfRuns: 3 },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.9 }],
        'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
        'total-blocking-time': ['error', { maxNumericValue: 200 }],
      },
    },
    upload: { target: 'filesystem', outputDir: './lhci-report' },
  },
};
```

`total-blocking-time` is the lab stand-in for INP. `@lhci/cli` has never had a 1.0 release; pin it
exactly.

Wrong: leave the upload out, or warn instead of failing.

```js
assert: { assertions: { 'categories:performance': ['warn', { minScore: 0.9 }] } },
upload: { target: 'temporary-public-storage' },
```

## Blocking the release

The `perf` project and `lhci autorun` are jobs in the release workflow, run on the release commit,
and listed in the workflow's gate job. Nightly runs the same jobs to warn early. Promotion itself
follows the `release-train` skill.
