# Hover, focus and pressed come from play

An interactive component shows hover, keyboard focus and pressed states only when a real event
happens. A `play` function makes the events and asserts what changes.

## Why

A story that only renders the component never shows its focus ring, its hover color or the result
of a press, so axe never checks their contrast and a broken handler passes. The story tests run
`play` in a real browser, so the events are real.

## Wrong

A story per pseudo-state that forces a class name.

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

The class is not the hover state; the real `:hover` rule may differ, and nothing is asserted.

## Right

```tsx
import { expect, fn, userEvent, within } from 'storybook/test';

export const Interactions: Story = {
  args: { onRemove: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const remove = canvas.getByRole('button', { name: /remove/i });

    await userEvent.hover(remove);
    await expect(canvas.getByRole('tooltip')).toHaveTextContent('Remove member');

    await userEvent.keyboard('{Tab}');
    await expect(remove).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    await expect(args.onRemove).toHaveBeenCalledOnce();
  },
};
```

- Reach focus with the keyboard, not `element.focus()`: `:focus-visible` only shows after a key.
- Use `fn()` for handler args and assert the call.
- A disabled story asserts the control cannot be pressed: `await expect(button).toBeDisabled()`.
- Keep assertions in `play`; `Story.test()` is still experimental.
