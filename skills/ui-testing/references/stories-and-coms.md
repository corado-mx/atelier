# Stories as browser tests, and a COM against every story

Each component state is a Storybook story. Vitest runs every story in a real browser with axe. A
Playwright project then runs each component object model (COM) against every story of its
component, so a COM cannot drift from the component it drives.

## Why

A COM takes a Playwright `Locator`; Vitest browser mode has its own locator type. So stories run in
Vitest for rendering, `play` steps and axe, and COMs run in Playwright over the built Storybook.
Checking the COM on every story catches a renamed button the day it is renamed, not when a page
test fails weeks later.

## Stories in Vitest

```ts
// vitest.config.ts
import { defineConfig, type TestProjectInlineConfiguration } from 'vitest/config';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';

const storybook = (theme: 'light' | 'dark'): TestProjectInlineConfiguration => ({
  extends: true,
  plugins: [storybookTest({ configDir: '.storybook', initialGlobals: { theme } })],
  test: {
    name: `storybook-${theme}`,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
    },
  },
});

export default defineConfig({ test: { projects: [storybook('light'), storybook('dark')] } });
```

One project per theme runs every story in light and dark. `preview.ts` sets the accessibility level
for every story:

```ts
// .storybook/preview.ts
const preview: Preview = { parameters: { a11y: { test: 'error' } } };
```

Wrong: lower the level to make a story pass.

```ts
export const Dense: Story = { parameters: { a11y: { test: 'todo' } } };
```

Right: fix the violation. If one story must show a broken pattern on purpose, turn axe off for that
story only and say why on the line above.

```ts
// a11y-off: shows the unlabeled input that the form lint rule rejects
export const UnlabeledInputDemo: Story = { parameters: { a11y: { test: 'off' } } };
```

Keep assertions in `play`; `Story.test()` is still experimental.

## COMs against every story

1. `storybook build`, then `storybook index -o stories.json`; it lists each story's `id`, `title`
   and `tags`.
2. Each COM class has a static `storyTitle`, such as `'Components/ProjectRow'`.
3. One Playwright spec opens each story, builds the COM on the story root, and runs its checks:

```ts
// test/functional/stories.spec.ts
for (const Com of allComs) {
  for (const story of storiesByTitle(Com.storyTitle)) {
    test(story.id, async ({ page }, testInfo) => {
      await page.goto(`/iframe.html?id=${story.id}&viewMode=story`);
      const com = new Com(page.locator('#storybook-root'));
      await com.rendered();
      await com.expectEveryActionReachable();
      if (testInfo.project.name === 'chromium') {
        await expect(page.locator('#storybook-root')).toHaveScreenshot(`${story.id}.png`);
      }
    });
  }
}

test('every story title has a COM and every COM has a story', () => {
  expect(titlesWithoutCom(index, allComs)).toEqual([]);
  expect(comsWithoutStory(index, allComs)).toEqual([]);
});
```

## Keyboard reachability

No tool proves that every action is reachable by keyboard. Each COM keeps a private list of its named
actions and passes it to one shared helper:

```ts
export async function expectKeyboardReachable(page: Page, actions: NamedLocator[]): Promise<void> {
  const unseen = new Map(actions.map((a) => [a.name, a.locator]));
  const start = await focusedKey(page);
  for (let step = 0; unseen.size > 0 && step < MAX_STEPS; step += 1) {
    await markFocused(unseen);
    if (await inCompositeWidget(page)) await walkWithArrows(page, () => markFocused(unseen));
    await page.keyboard.press('Tab');
    if ((await focusedKey(page)) === start) break; // one full cycle
  }
  expect([...unseen.keys()], 'actions never reached by keyboard').toEqual([]);
}
```

Tab moves between widgets; arrow keys move inside a composite widget (a menu, a listbox, a grid
with roving tabindex). The loop stops after one full cycle so a focus trap cannot hang it. Every
shortcut also runs once through the ⌘K palette COM, so the palette and the keys agree.

Wrong: assert that a button exists and call it reachable.

```ts
await expect(row.getByRole('button', { name: 'Archive' })).toBeVisible();
```

Right: reach it with keys only, then name what was missed.

```ts
await row.expectEveryActionReachable(); // fails: actions never reached by keyboard: ["archive"]
```
