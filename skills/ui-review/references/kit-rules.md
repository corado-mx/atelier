# The kit's UI rules, for review

One line per rule, grouped by the skill that owns it. Each owning skill has the reason, the wrong and
right code, and its own checker; cite the skill by name in a finding's Rule column. When a rule here
and a guideline disagree, the rule here wins.

## Why

The guidelines are general. These rules are the decisions this kit has made for its apps, and a
reviewer who only knows the guidelines will miss them, or flag code that follows them.

## fast-ui

- Every change shows at once: `onMutate` writes the cache and `onError` restores it and says why.
- No `refetchInterval` and no `setInterval` refetch; the server pushes changes.
- Route loaders call `queryClient.query()`; no `ensureQueryData`, `prefetchQuery`, `fetchQuery`,
  and no `fetch` in `useEffect`.
- A pending component is a skeleton of the page, never a spinner.
- Every action is a command in the registry; buttons and menu items call `runCommand`, hotkeys
  bind from the registry, never a literal key. The six keyboard rules apply to every shortcut.
- Motion animates `transform` and `opacity` only, 150 ms or less, none under
  `prefers-reduced-motion`.

## accessible-components

- The project's component first, then a native element that is Baseline widely available, never a
  `div` with a widget role. `popover`, `<details name>` and invoker commands are not yet allowed.
- A busy control keeps focus: `aria-disabled` and ignore presses, never `disabled` while pending.
- The submit button stays enabled; on a failed submit focus moves to the first invalid field.
- Errors carry `aria-invalid` and `aria-describedby`.
- A status region is rendered before its message; only its text changes.
- Focus returns to the trigger when a popup closes; after a delete it goes to the next row.
- No positive `tabIndex`; no `aria-hidden` over focusable content.

## react-composition

- A new mode is a new component built from shared parts, not another boolean prop.
- Slots use the shadcn base's prop (`render` on Base UI, `asChild` on Radix), no `as` prop.
- No effect copies a prop into state; `value`, `defaultValue` and `onValueChange` instead.
- React 19: `ref` as a prop, `use(Context)`, `<Context value>`.

## component-states and ui-testing

- A changed component has one story per state its props reach, and a `play` function that hovers,
  tabs to and presses it.
- Screenshots and story tests run where `ui-testing` says; a change that needs a new baseline says
  so in the PR.
