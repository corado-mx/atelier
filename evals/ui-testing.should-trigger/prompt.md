---
description: 'Should load ui-testing: a flaky Playwright suite with screenshots that differ between laptops and CI.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our React app's Playwright suite is flaky, and the screenshot tests pass on my laptop but fail in CI with tiny pixel differences. This is a typical spec:

```ts
test('invoice list', async ({ page }) => {
  await page.goto('/invoices');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  await expect(page).toHaveScreenshot('invoices.png');
});
```

CI runs `npx playwright install --with-deps` and then `npx playwright test` on `ubuntu-latest`, all browsers, on every pull request. How should we set up these tests and their CI so they stop flaking?
