---
name: component-states
description: "Writes and reviews a React component's Storybook stories around their play functions: hover from a real pointer event, focus reached with the keyboard, presses that assert the handler call, and disabled controls proven unpressable, plus one story per state the props reach, checked by a script. Use when writing, extending or reviewing a stories file or a play function, or when a story renders but asserts nothing. Not for page-level end-to-end tests, visual design or tokens, or setting up Storybook itself."
# profiles: app-ts
---

# Component states

A story that only renders a component proves little. Hover, keyboard focus and presses show only
when a real event happens, so a story without events never shows a focus ring to axe and passes
with a broken handler. Every interactive component gets a `play` function that makes those events
and asserts what changes. A script checks that each state the props reach has its own story. This
skill belongs to the `app-ts` profile; the `ui-testing` skill runs these stories in the browser.

## Play functions

| Rule                                                                                                                 | Why                                                                |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Hover with `userEvent.hover(control)` and assert what appears: a tooltip, a hint, a revealed action                  | `:hover` styles and hover content only exist after a pointer event |
| Reach focus with the keyboard, `userEvent.keyboard('{Tab}')`, then assert `toHaveFocus()`; never `element.focus()`   | `:focus-visible` only shows after a key press                      |
| Press with the keyboard (`{Enter}` or `' '`) as well as `userEvent.click`, and assert the call on a `fn()` handler   | A handler wired to click only is unreachable from the keyboard     |
| A disabled story asserts `toBeDisabled()`, presses anyway, and asserts the handler was not called                    | A control can look disabled and still fire                         |
| Find controls by role and accessible name (`getByRole('button', { name: 'Save draft' })`), never by class or test id | The query fails when the name a screen reader hears is wrong       |
| Never fake a state with a class or a wrapper; make the real event happen                                             | A forced class is not the real `:hover` rule and asserts nothing   |
| Keep assertions in `play`; `Story.test()` is still experimental                                                      | `play` runs in the story tests and in the Storybook UI             |

Wrong: a hover story that forces a class name and asserts nothing.

```tsx
export const Hover: Story = {
  decorators: [
    (Story) => (
      <div className="hover">
        <Story />
      </div>
    ),
  ],
};
```

Right: real events, each followed by an assertion.

```tsx
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { SaveButton } from './save-button';

const meta = {
  component: SaveButton,
  args: { label: 'Save draft', onSave: fn() },
} satisfies Meta<typeof SaveButton>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Interactions: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const save = canvas.getByRole('button', { name: 'Save draft' });

    await userEvent.hover(save);
    await expect(canvas.getByRole('tooltip')).toHaveTextContent('Saves without publishing');

    await userEvent.keyboard('{Tab}');
    await expect(save).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    await expect(args.onSave).toHaveBeenCalledOnce();
  },
};

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement, args }) => {
    const save = within(canvasElement).getByRole('button', { name: 'Save draft' });
    await expect(save).toBeDisabled();
    await userEvent.click(save);
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};
```

## One story per state

The check script reads the props and asks for one story per row that applies. Light and dark are
not stories: the story project runs every story in both themes.

| The props have                                                                                 | Story named for   |
| ---------------------------------------------------------------------------------------------- | ----------------- |
| anything                                                                                       | `Default`         |
| `disabled`, or native `button`, `input`, `select` or `textarea` props                          | `Disabled`        |
| `loading`, `isLoading`, `pending`, `isPending` or `busy`                                       | `Loading`         |
| `error`, `errorMessage`, `isError` or `invalid`                                                | `Error`           |
| an array prop                                                                                  | `Empty`           |
| a text prop: `title`, `label`, `name`, `description`, `text`, `heading`, `message`, `children` | `LongText`        |
| a literal union in `variant`, `status`, `state`, `tone` or `intent`                            | each member       |
| `dir`                                                                                          | `Rtl`             |
| an `on…` handler, or native interactive props                                                  | a `play` function |

## Check

Run from the app folder; it must exit 0:

```sh
node <this-skill-folder>/scripts/check-states.mjs src/components --json
```

`check-states.mjs` reads each `.tsx` component file (not stories, tests, `index` files or shadcn's
generated `components/ui/`, unless `--include-ui` is given) and its props: the `<Name>Props` type,
the type argument of `FC` or `forwardRef`, or the first parameter's type. It unwraps `Readonly<>`,
reads the `&` parts and `extends` parents declared in the same file, and the union behind a variant
alias; a type used inside a member (`items: Member[]`) is not read as props. It exits 1 and names
the rule for:

- `play-missing`: an interactive component whose stories have no `play`;
- `stories-missing`: a component with no stories file beside it;
- `state-missing`: a row of the table with no story of its own. A story counts when the state's
  words appear in its name as whole PascalCase words in any case (`RTL` counts for `Rtl`), not after
  `No`, `Not` or `Without`, and each story covers one state only.

A file that renders no UI of its own, such as a context provider, is skipped with a
`// component-states: no-stories <reason>` comment. `--json` prints each component's state list and
the stories it found.

It does not catch: a `play` function that asserts nothing or reaches focus without the keyboard; a
disabled story that never presses; a state reached through context, a store or a hook; props typed
in another file; a story whose args do not produce its state. Review covers those, and the story
tests from `ui-testing` render every story with axe.
