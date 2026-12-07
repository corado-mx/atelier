---
name: accessible-components
description: "Builds and fixes React components that keyboard and screen reader users can operate: the project's component before a native element, a native element only when it is Baseline widely available, never a div with a widget role; focus kept on a busy control, moved to the first invalid field and returned when a popup closes; labels and errors tied to their fields; status regions rendered before their message; plus what axe cannot catch and a checker for common mistakes. Use when writing or fixing a form, dialog, menu, select, disclosure or any interactive component, or when a user reports that something cannot be reached by keyboard, is read wrongly by a screen reader, or loses focus. Not for keyboard shortcuts and the command palette, writing stories or tests, or visual design and tokens."
# profiles: app-ts
---

# Accessible components

A component is done when someone can reach it with Tab, operate it with the keys its pattern
defines, hear its name, role and state, and never lose their place. Most failures come from a
few habits: a `div` that plays a widget, a `disabled` button that throws focus to the page, an
error nobody hears, a message inserted into a region that did not exist yet. This skill belongs
to the `app-ts` profile.

## Before writing code

1. Read `components.json` for the shadcn base (Base UI by default) and list `src/components/ui/`.
   A widget the project already has is used, never rebuilt.
2. For anything that opens, moves focus or changes on its own, decide in writing: where focus
   lands on open, where it goes on close and when the focused part is removed, who owns Escape,
   and whether selection follows focus. Then pick the WAI-ARIA Authoring Practices (APG) pattern:
   <https://www.w3.org/WAI/ARIA/apg/patterns/>.
3. Read the installed component's docs for its labelling and keyboard support.

## Pick the element

In this order, and stop at the first that fits ([native-first.md](references/native-first.md)):

1. The project's component: shadcn's `select`, `dropdown-menu`, `dialog`, `tabs`, `popover` and
   the rest. Add a missing one with the shadcn CLI rather than writing it.
2. A native element whose feature is **Baseline widely available**: `<button>`, `<a href>`,
   `<input>`, a plain `<select>`, `<dialog>` with `showModal()`, `<details>`, `inert`.
3. Never a `div` or `span` with `role="button"`, `listbox`, `option`, `menu`, `dialog`, `tablist`,
   `switch`, `slider` or `combobox`. The role promises keys and focus the `div` does not have.

Not yet: the `popover` attribute (widely available 2027-07-27), `<details name>` (2027-03-03),
`command`/`commandfor` (2028-06-12), the customizable `<select>`, `popover="hint"` and
`interestfor`. Until then the component library handles these inside its own code.

## Rules

| Rule                                                                                                                                   | Why                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| A control that is busy or not allowed yet keeps focus: `aria-disabled="true"` and ignore the press, never `disabled`                   | `disabled` drops focus to the page, and the user loses their place     |
| A submit button stays enabled; validate on submit, then move focus to the first invalid field                                          | A disabled submit gives no reason; focus on the error says where to go |
| Every field has a visible label tied to it (`htmlFor` and `id`, or a wrapping `<label>`); a placeholder is not a label                 | The label is the field's name; a placeholder disappears as you type    |
| A field with an error has `aria-invalid` and `aria-describedby` pointing at the message beside it                                      | The message is read when the field gets focus                          |
| A status region (`role="status"`) is rendered from the start, and only its text changes; an urgent error may mount with `role="alert"` | Screen readers miss a region that appears together with its message    |
| A popup or dialog returns focus to the control that opened it when it closes; after a delete, focus goes to the next row               | Focus on `<body>` sends the user back to the top of the page           |
| An icon-only button has an accessible name (`aria-label`); its icon has `aria-hidden`                                                  | Otherwise it is announced as "button"                                  |
| An image has `alt`; a decorative one has `alt=""`                                                                                      | No `alt` reads the file name                                           |
| Never a positive `tabIndex`; `0` to add a custom widget to the tab order, `-1` to focus it from code only                              | A positive value reorders the whole page                               |
| Never `aria-hidden` on something focusable or containing something focusable; use `inert` to hide a region                             | Focus lands on an element the screen reader says is not there          |
| Focus is always visible: `focus-visible:` styles, never `outline-none` without a replacement                                           | Keyboard users cannot see where they are                               |
| Text contrast at least 4.5:1 (3:1 for large text, icons, borders of controls and focus rings), in both themes                          | WCAG 1.4.3 and 1.4.11                                                  |
| Pointer targets at least 24 by 24 CSS pixels, or spaced so a 24-pixel circle fits                                                      | WCAG 2.5.8                                                             |
| Motion follows the motion rule in `fast-ui`: `transform` and `opacity` only, and none under `prefers-reduced-motion`                   | Movement can make people ill                                           |
| Shortcuts follow the six keyboard rules in `fast-ui` (its `references/keyboard.md`); this skill does not repeat them                   | One source for keys                                                    |

Details, with wrong and right code: [focus.md](references/focus.md) for focus and busy controls,
[fields-and-announcements.md](references/fields-and-announcements.md) for labels, errors and
status regions.

## Prove it

axe in the story tests (`ui-testing`) finds missing names, roles, contrast and bad ARIA. It does
not find most of what goes wrong here: focus order, focus loss, a missing announcement, a key
that does nothing. [what-axe-misses.md](references/what-axe-misses.md) lists those gaps and the
manual pass that covers them. Each `play` function presses the keys of the pattern and asserts
where focus lands (`component-states`).

## Check

Run from the app folder; it must exit 0:

```sh
node <this-skill-folder>/scripts/check-a11y.mjs src --json
```

`check-a11y.mjs` reads every `.tsx` and `.jsx` file (not stories, tests or shadcn's generated
`components/ui/`, unless `--include-ui` is given) and exits 1, naming the rule, for:

- `click-without-key`: a `div`, `span`, `li`, `td`, `svg` or other element that is not a control
  with `onClick` and no key handler, or a widget role (`button`, `checkbox`, `switch`…) with no
  key handler or no `tabIndex`;
- `img-alt`: an `<img>` with no `alt`;
- `field-label`: an `input`, `select`, `textarea`, `Input` or `Textarea` with no `aria-label`,
  `aria-labelledby`, wrapping label, `Field` or form item, or label whose `htmlFor` matches its
  literal `id`;
- `positive-tabindex`: a `tabIndex` above 0;
- `aria-hidden-focusable`: `aria-hidden` on a focusable element or around one in the same JSX,
  unless the region is also `inert`.

Allowed, since they are not a missing control: a child role (`option`, `menuitem`, `tab`) whose
parent handles keys, a click handler next to a key handler (keys bubble from the controls inside),
a backdrop (`aria-hidden`, or a handler that checks `target === currentTarget`), a handler that
only stops the event, `<form>` and `<dialog>`, and hidden file inputs. Rules a spread
(`{...props}`) can satisfy are skipped, and so is a field whose `id` is an expression. Anything
else the rule gets wrong takes `// a11y: allow <rule> <reason>` on its line or the line above
(`{/* … */}` inside JSX).

It does not catch: keys that do not follow the pattern, an element with a key handler but no
`tabIndex` and no focusable child, focus not returned or not moved, a status region mounted with
its message, `disabled` on a busy control, wrong or vague names, contrast, a field built in a
variable and wrapped in a label elsewhere (it flags it), labels from another file, or elements
built with `createElement`. Review covers those, with the manual pass in
[what-axe-misses.md](references/what-axe-misses.md).
