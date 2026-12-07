# Screenshots from the pinned container

Visual tests use Playwright's `toHaveScreenshot`, run only inside the official Playwright image at
the same version as `@playwright/test`. Baselines are Chromium only, committed, and changed only by
a workflow a person starts.

## Why

Fonts, anti-aliasing and GPU paths differ between machines, so a baseline taken on a laptop fails
in CI. Storybook's own visual testing is a paid service, Lost Pixel is archived, and reg-suit and
BackstopJS have gone stale; Playwright's runner is free, mature, and already runs the pages.

## The image

```yaml
jobs:
  visual:
    runs-on: ubuntu-latest
    container:
      image: mcr.microsoft.com/playwright:v1.65.2-noble@sha256:<digest>
      options: --ipc=host --init
    steps:
      - name: Screenshots
        run: pnpm playwright test --project=chromium
```

The tag's version equals `@playwright/test` in `package.json`; update both together. Every CI job
that runs Playwright uses this image, so a screenshot spec never runs outside it. Locally, start the
same image as a server and connect to it:

```sh
docker run --rm --init --ipc=host -p 3000:3000 mcr.microsoft.com/playwright:v1.65.2-noble \
  npx -y playwright@1.65.2 run-server --port 3000 --host 0.0.0.0
PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:3000/ pnpm playwright test
```

Wrong: take screenshots on the runner's own browser.

```yaml
visual:
  runs-on: ubuntu-latest
  steps:
    - name: Install browsers
      run: pnpm playwright install --with-deps chromium
    - name: Screenshots
      run: pnpm playwright test
```

## Make every capture the same

- Self-host the fonts and wait for `document.fonts.ready` inside `rendered()`.
- Freeze time with `page.clock.setFixedTime`, and serve fixed data.
- Pass a `screenshot.css` through `stylePath` to hide carets and anything animated. Playwright
  already turns off CSS animations for the capture.
- Take screenshots in the `chromium` project only.
- Name baselines with the platform: `snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}-{platform}{ext}'`.
- A script fails when a PNG has no test, because neither runner deletes old baselines.

## Accept a change

1. A failing check uploads the Playwright HTML report; it shows expected, actual and the diff.
2. To accept, a person runs the "update screenshots" workflow on the PR branch. It runs
   `pnpm playwright test --update-snapshots=changed` in the same image and commits the new PNGs to
   that branch. It never runs on `main` and never on push.
3. Reviewers see the PNG changes in GitHub's image diff.

```yaml
name: Update screenshots
on:
  workflow_dispatch: {}
permissions: {}
jobs:
  update:
    runs-on: ubuntu-latest
    permissions:
      contents: write # commits the new baselines to the PR branch
    container:
      image: mcr.microsoft.com/playwright:v1.65.2-noble@sha256:<digest>
    steps:
      - name: Update baselines
        run: pnpm playwright test --project=chromium --update-snapshots=changed
```

The full workflow follows the `github-actions` skill: SHA-pinned checkout, no persisted
credentials, and a refusal when the ref is `main`.
