---
name: ui-testing
description: 'Plans and writes the UI tests of a corado-mx TypeScript app with free tools: every component state as a Storybook story run by Vitest in a browser with axe at error level, component object models run against every story with a keyboard reachability check, Playwright screenshots from the pinned container, push and rollback tests on the real stack, tagged end-to-end specs with page and component models, an INP budget from web-vitals, and Lighthouse CI kept private. Use when adding, fixing or reviewing stories, Playwright specs, screenshot baselines, accessibility checks, UI speed budgets or the UI lanes of CI, or when a UI test is flaky. Not for unit tests of domain code, the app code under test, or choosing test kinds outside the UI.'
# profiles: app-ts
---

# UI testing

Every UI test here runs on free tools: Storybook with Vitest, Playwright, axe, web-vitals and
Lighthouse CI. Each layer proves one thing, and each has one lane. This skill belongs to the
`app-ts` profile; `testing-strategy` decides the test kinds and folders, and this skill fills in
the UI ones. Shared helpers live in `@corado-mx/testkit-ui` once it ships; until then, copy the
small helpers from the references into `test/src/`.

## Before writing tests

1. Read `package.json`, the Vitest and Playwright configs, `.storybook/preview.ts` and the CI
   workflows. Reuse the projects and scripts that exist.
2. Install vendor skills, never copy them: Storybook's own skills (they come with Storybook) and
   Playwright's (`npx playwright init-skills`). They cover how to write a story and a locator.
3. Pin every tool version exactly, the Playwright container image too.

## The lanes

| What                                   | How                                                                                                                                                   | Runs                                                           | Blocks      | Reference                                                           |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------- | ------------------------------------------------------------------- |
| Every component state is a story       | `@storybook/addon-vitest` runs each story and its `play` in Chromium; `a11y: { test: 'error' }` in `preview.ts` fails any axe violation               | every PR                                                       | the PR      | [stories-and-coms.md](references/stories-and-coms.md)               |
| COMs never drift from their components | A Playwright project reads `storybook index`, runs each COM on every story of its component, and fails on a story with no COM or a COM with no story  | every PR; nightly in all three browsers                        | the PR      | [stories-and-coms.md](references/stories-and-coms.md)               |
| Every action is reachable              | The COM's `expectEveryActionReachable()`: Tab between widgets, arrow keys inside composite widgets, one full cycle, names what it never reached       | with the COM project                                           | the PR      | [stories-and-coms.md](references/stories-and-coms.md)               |
| Screens look right                     | `toHaveScreenshot` only inside the pinned Playwright image, Chromium baselines committed, changed only by the update workflow                         | every PR                                                       | the PR      | [visual.md](references/visual.md)                                   |
| Push and rollback work                 | Real stack: a second client changes data, the page updates with 0 reloads and 0 polls; a held response answers 409, the old value and an alert return | every PR                                                       | the PR      | [realtime-and-optimistic.md](references/realtime-and-optimistic.md) |
| Pages                                  | Playwright with page and component models, axe on every page, each test tagged exactly one of `@smoke`, `@regression`, `@probe`                       | `@smoke` every PR; the rest nightly, Chromium, Firefox, WebKit | PR; release | this file                                                           |
| Speed                                  | INP under 200 ms from `web-vitals` in a `perf` project (median of 5, CPU slowed 4x); Lighthouse CI with `error` assertions, reports to files          | nightly, and required jobs of the release workflow             | the release | [performance-budget.md](references/performance-budget.md)           |

Pull requests run Chromium only. Nightly runs the story project and the `@regression` and `@probe`
specs as three Playwright projects: `chromium`, `firefox`, `webkit`. Screenshot baselines stay
Chromium only, or the baseline count triples.

## Rules

| Rule                                                                                                            | Why                                                                           |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A component state is tested as a story, not as a page test                                                      | A story renders in milliseconds and needs no data on a server                 |
| `a11y.test` is `'error'` globally; `'off'` only on one story with an `a11y-off: <reason>` comment               | `'todo'` only warns, so violations pile up unseen                             |
| `'todo'` only with `a11y-todo: <TICKET-1> until <YYYY-MM-DD>` on the line above, and never past that date       | A known issue gets an owner and an end                                        |
| A COM takes a root `Locator`, keeps its locators private, and has one `rendered()` that waits on what users see | The same COM works in a story and in a page                                   |
| Assert a model's typed value with `expect.poll(() => model.value())`, never a plain `expect`                    | A value read once loses Playwright's retry                                    |
| Never wait for `networkidle` or a fixed time (`waitForTimeout`)                                                 | Push streams never go idle, and sleeps are both slow and flaky                |
| Each end-to-end test carries exactly one lane tag: `@smoke`, `@regression` or `@probe`                          | The tag picks the lane; none or two means it runs in the wrong place or twice |
| Screenshots run only in `mcr.microsoft.com/playwright:v<same version as @playwright/test>-noble`                | Fonts and rendering differ per machine; a baseline from a laptop always fails |
| New baselines come only from the update workflow (`workflow_dispatch`), committed to the PR branch              | A person accepts each visual change; nobody updates on `main`                 |
| Push tests run on the real stack, never through a mocked stream                                                 | `route.fulfill` sends the whole body and closes, so `EventSource` reconnects  |
| Every optimistic change has a rollback test: held response, 409, old value back, `role="alert"` visible         | The failure path is where optimistic UI breaks                                |
| Lighthouse CI writes reports to files: `upload.target: 'filesystem'`, and assertions are `error`, never `warn`  | The default target is public storage; `warn` never fails a job                |
| INP comes from `web-vitals` in Playwright, never from Lighthouse                                                | Lighthouse navigation runs have no interactions, so no INP                    |
| A nightly failure cannot block a release by itself: `perf` and `lhci` are required jobs of the release workflow | Only a required job on the release commit stops the release                   |

## End-to-end specs

```ts
test('archives a project from the list @smoke', async ({ page }) => {
  const projects = await ProjectsPage.open(page);
  await projects.row('Atlas').archive();
  await expect.poll(() => projects.names()).not.toContain('Atlas');
});
```

Pages use page object models (POMs) built from COMs; specs never hold a raw selector. Every page
test runs axe through one fixture (`@axe-core/playwright`, tags `wcag2a`, `wcag2aa`, `wcag21a`,
`wcag21aa`, `wcag22aa`), attaches the full result, and reports `incomplete` results instead of
dropping them. A known issue is allowed only by its rule id and target, never by snapshotting the
whole violations list.

## Check

Run each from the app folder; each must exit 0 with no warning:

```sh
pnpm vitest run --project 'storybook-*'     # both theme projects
pnpm playwright test --project=chromium --grep @smoke
node <this-skill-folder>/scripts/check-ui-tests.mjs . --json
```

`check-ui-tests.mjs` exits 1 and names the rule for:

- tags and waits: a test in an `e2e/` spec without exactly one lane tag (in its title, its `tag`
  option or an enclosing `describe`); `networkidle` or `waitForTimeout` in any test file;
- axe: a `.storybook/preview` without `a11y` `test: 'error'`; a story set to `'off'` without an
  `a11y-off:` reason, or to `'todo'` without a ticket and an unexpired date, in the comment lines
  right above that story;
- Lighthouse CI: an `upload.target` other than `filesystem` (in the config or on the `lhci` command
  line), or a `warn` level among the assertions;
- CI: no workflow in the app or at the git root; a job that runs Playwright, directly or through a
  package script, outside the `mcr.microsoft.com/playwright` image (block or flow style); an image
  version that differs from `@playwright/test`, read through a pnpm `catalog:` when there is one,
  or a `@playwright/test` range; and `--update-snapshots`, or `-u` after `playwright test`, in a
  workflow, directly or through a script, that is not started by `workflow_dispatch` alone.

YAML comments are ignored. Pass `--today <YYYY-MM-DD>` to fix the date the `todo` check uses.

It does not catch: a story set that misses a state (the `component-states` skill checks that), a COM
that skips an action in its reachability list, a screenshot taken in Firefox or WebKit, a push test
that mocks the stream, a rollback test that never holds the response, an INP measured without CPU
throttling, or a Playwright run started from a shell script or a reusable workflow it cannot read.
Review covers those.
