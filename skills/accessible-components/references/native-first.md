# Native first, behind the browser floor

Pick the element in this order: the project's component, then a native element that is Baseline
widely available, never a `div` with a widget role.

## Why

A widget role is a promise. `role="listbox"` tells a screen reader that arrow keys move between
options, that one option is selected and that typing jumps to a match. A `div` does none of that
until someone writes it, and hand-written versions are where most keyboard bugs live. The project's
component library already ships these patterns, tested. A native element ships them in the browser.

The floor is **Baseline widely available**: a feature every major browser (Chrome, Edge, Firefox,
Safari, desktop and mobile) has shipped for about 30 months. A newer feature renders differently or
not at all in an older browser the app still supports.

## The floor today

| Feature                                                            | Use it? | Baseline status                                  |
| ------------------------------------------------------------------ | ------- | ------------------------------------------------ |
| `<dialog>` with `showModal()`, `close()`, `<form method="dialog">` | yes     | widely available                                 |
| `inert`                                                            | yes     | widely available                                 |
| `<details>` and `<summary>`                                        | yes     | widely available                                 |
| plain `<select>`, `<input type="date">` and the rest               | yes     | widely available                                 |
| `popover` attribute, `popovertarget`                               | not yet | newly available 2025-01-27; widely on 2027-07-27 |
| `<details name>` (only one open)                                   | not yet | newly available 2024-09-03; widely on 2027-03-03 |
| `command` and `commandfor` (invokers)                              | not yet | newly available 2025-12-12; widely on 2028-06-12 |
| customizable `<select>` (`appearance: base-select`)                | no      | not Baseline: no Firefox                         |
| `popover="hint"`, `interestfor`                                    | no      | not Baseline                                     |

The dates come from the `web-features` package. Before using a feature not listed, look it up on
<https://web-platform-dx.github.io/web-features-explorer/> and check its "widely available" date.
The W3C Open UI community group writes the proposals behind most of these; its explainers at
<https://open-ui.org/> say how each control is meant to behave.

When a "not yet" feature would fit, use the project's component (shadcn's `popover`, `accordion`,
`select`), which handles it in its own code. With no component and no dependency allowed, build the
APG disclosure pattern: a `<button aria-expanded aria-controls>` that shows a region of plain
buttons and links. It needs no role.

## Wrong

A hand-rolled dialog. Tab walks out of it into the page behind, Escape does nothing, and focus is
lost when it closes.

```tsx
<main>
  {open && (
    <div role="dialog" className="fixed inset-0 grid place-items-center bg-black/40">
      <div className="rounded bg-background p-4">
        <p>Delete the saved view "{name}"?</p>
        <button onClick={() => setOpen(false)}>Cancel</button>
        <button onClick={remove}>Delete</button>
      </div>
    </div>
  )}
</main>
```

## Right

With no dialog component in the project, the native element. `showModal()` makes the page behind
inert, Escape closes it, and when it closes the browser returns focus to the control that opened
it. Assert that last part in a test anyway.

```tsx
import { useId, useRef } from 'react';

type DeleteViewProps = { name: string; onDelete: () => void };

export function DeleteView({ name, onDelete }: DeleteViewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()}>
        Delete view
      </button>
      <dialog ref={dialog} aria-labelledby={titleId}>
        <h2 id={titleId}>Delete the saved view "{name}"?</h2>
        <form method="dialog">
          <button value="cancel">Cancel</button>
          <button value="delete" onClick={onDelete}>
            Delete
          </button>
        </form>
      </dialog>
    </>
  );
}
```

With shadcn installed, use its `dialog` or `alert-dialog` instead; it does the same and matches the
rest of the app.
