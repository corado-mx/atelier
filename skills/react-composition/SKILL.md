---
name: react-composition
description: "Shapes React component APIs by composition: a new mode becomes its own component built from shared parts, never another boolean prop; multi-part widgets become compound components over one context; children before render props; value, defaultValue and onValueChange for state a caller may own; the slot prop of the project's shadcn base (`render` on Base UI, `asChild` on Radix); and React 19's ref as a prop and use(Context). Use when adding a mode, option or variant to a component, when a component's props keep growing, or when designing a reusable component, a provider or a component library API. Not for re-render performance, styling and tokens, accessibility, or data fetching."
# profiles: app-ts
---

# React composition

A component that grows a flag for every screen ends up with modes nobody tested together. This
skill keeps each component small and explicit: callers compose parts instead of switching modes on
one big component. It belongs to the `app-ts` profile. The rules adapt Vercel's composition patterns
(MIT); see `NOTICE.md`.

## Before writing code

1. Read the React version in `package.json`. From 19 on, the React 19 rules below apply to every
   component you touch.
2. Read `components.json` for the shadcn base: `base` (Base UI, the default) takes a `render` prop
   for slots; `radix` takes `asChild`. Use the one the project has.
3. Count the callers of the component you change. Existing call sites keep working unless the task
   says to move them.

## Rules

| Rule                                                                                                                                        | Why                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A new mode is a new component (`ThreadComposer`, `RefundBanner`) built from the shared parts; never one more `is…`, `show…` or `hide…` prop | Each boolean doubles the states; a named component says what it renders |
| A boolean prop is fine when it is a state of one thing (`disabled`, `open`, `checked`), not a choice of what to render                      | State changes at run time; a mode is picked once per call site          |
| A widget with several parts is a compound component: `Root` holds the context, each part reads it                                           | Callers place, omit and reorder parts without new props                 |
| Pass structure as `children`; a render prop only when the parent hands data back (`renderItem(item)`)                                       | Children read like the page; render props hide layout in callbacks      |
| State a caller may own takes `value`, `defaultValue` and `onValueChange`, through one helper that picks the controlled value when given     | One component works both ways; no effect copies props into state        |
| State lives in a provider; parts read an interface (`state`, `actions`, `meta`), never the store behind it                                  | Swap local state for a server store without touching the parts          |
| A context hook throws outside its provider, with the component's name in the message                                                        | A missing provider fails loudly, not with `undefined` deep inside       |
| Slots use the base's prop: `render={<a href="/x" />}` on Base UI, `asChild` on Radix; no `as` prop of your own                              | One slot style in the app; the base merges props, refs and handlers     |
| A component passed to a slot spreads the props it receives and takes `ref`                                                                  | Otherwise the slot's handlers and ARIA are dropped                      |
| React 19: `ref` is a prop (no `forwardRef`), context is read with `use(Context)` and provided with `<Context value={…}>`                    | `forwardRef` and `Context.Provider` are the old API                     |

Details, with wrong and right code:

- [new-modes.md](references/new-modes.md): a mode as a component, and keeping old call sites working.
- [compound-components.md](references/compound-components.md): `Root` and parts, the context
  interface, the provider boundary.
- [controlled-state.md](references/controlled-state.md): `value`, `defaultValue`, `onValueChange`.
- [slots.md](references/slots.md): children, render props, `render` and `asChild`.
- [react-19.md](references/react-19.md): `ref` as a prop, `use`, `<Context value>`.

## Adding a mode to a component with callers

Do not rewrite every call site at once. Pull the shared pieces out of the component (a formatter, a frame,
a label), rebuild the old component from them so its props stay the same, and add the new mode as a
second exported component built from the same pieces. Callers of the new mode use the new component.
Move old callers to explicit components later, one change at a time.

## Check

There is no script: whether a boolean is a mode or a state, or whether two components should be
one, cannot be read from text without failing good code. The evals measure this skill; review and
the project's own checks enforce it. Before you finish:

1. `pnpm typecheck`, `pnpm lint` and the component's tests or stories pass with no warning.
2. Answer each of these with a `path:line`, and fix any "yes":
   - Did a component gain a prop that picks what it renders (a mode)?
   - Does any part read a store or fetch, instead of the context interface?
   - Does any effect copy a prop into state?
   - Does a file you touched still use `forwardRef`, `useContext` or `Context.Provider` on React 19?
   - Does a slot use anything other than the base's `render` or `asChild`?
