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
export default defineConfig({
  projects: [
    { name: 'chromium', testIgnore: /.*\.perf\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    { name: 'perf', testMatch: /.*\.perf\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
  ],
});
```

```ts
// test/src/measure-inp.ts
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Browser, Page } from '@playwright/test';
import type { onINP } from 'web-vitals';

declare global {
  interface Window {
    inp?: number;
    webVitals?: { onINP: typeof onINP };
  }
}

// The package exports its UMD build to `require`; in a page with no module system it sets the
// `webVitals` global. Deep paths such as `dist/web-vitals.iife.js` are not exported.
const webVitals = readFileSync(createRequire(import.meta.url).resolve('web-vitals'), 'utf8');

/** Runs one action on a fresh page with the CPU slowed 4x, and returns its INP in ms. */
export async function measureInp(
  browser: Browser,
  url: string,
  action: (page: Page) => Promise<void>,
): Promise<number> {
  const page = await browser.newPage();
  try {
    await page.addInitScript({ content: webVitals });
    await page.addInitScript(() => {
      window.webVitals?.onINP(
        (metric) => {
          window.inp = metric.value;
        },
        { reportAllChanges: true },
      );
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto(url);
    await action(page);
    const handle = await page.waitForFunction(() => window.inp);
    return Number(await handle.jsonValue());
  } finally {
    await page.close();
  }
}
```

```ts
// test/e2e/board.perf.spec.ts
test('moving an issue stays under the INP budget @probe', async ({ browser }) => {
  const values: number[] = [];
  for (let run = 0; run < 5; run += 1) {
    values.push(
      await measureInp(browser, `/projects/${projectId}/board`, async (page) => {
        await new BoardPage(page).moveIssue(issueId, 'Done');
      }),
    );
  }
  values.sort((a, b) => a - b);
  expect(values[2]).toBeLessThan(200);
});
```

`measureInp` loads the `web-vitals` browser build before the page's own scripts, slows the CPU 4x through the
Chrome DevTools Protocol, because CI machines are faster than users' phones, and runs one action. The
first interaction on a page always counts, so `reportAllChanges` reports it as soon as it paints.
The test takes the median of five fresh pages. Run against a production build; a dev build is many
times slower. CPU throttling needs Chromium.

Wrong: read INP from Lighthouse.

```js
// lighthouserc.cjs: navigation runs have no interactions, so this audit is never measured
module.exports = {
  ci: {
    assert: { assertions: { 'interaction-to-next-paint': ['error', { maxNumericValue: 200 }] } },
  },
};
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
// lighthouserc.cjs
module.exports = {
  ci: {
    assert: { assertions: { 'categories:performance': ['warn', { minScore: 0.9 }] } },
    upload: { target: 'temporary-public-storage' },
  },
};
```

## Blocking the release

The `perf` project and `lhci autorun` are jobs in the release workflow, run on the release commit,
and listed in the workflow's gate job. Nightly runs the same jobs to warn early. Promotion itself
follows the `release-train` skill.
