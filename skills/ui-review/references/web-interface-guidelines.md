# Web Interface Guidelines

Adapted from Vercel's Web Interface Guidelines, `command.md` at commit
`434b7f91364665f2f733b310ec54809bf8f37937` of
<https://github.com/vercel-labs/web-interface-guidelines> (SHA-256 of the upstream file
`d246b026f4f29b5823a9cc857f9edf3d2507002e055e32040cadeaf3b38e0234`). MIT License, Copyright (c) 2025
Vercel Labs; see `NOTICE.md`.

Changes from upstream: house-style rules removed (Title Case, curly quotes, ellipsis characters,
non-breaking spaces, numerals, `&`, voice); "interactive elements need keyboard handlers" removed,
since native controls have them; the submit and destructive-action rules replaced by the kit's own;
framework names (`nuqs`, Next.js `priority`) replaced by what the app stack uses; rules the kit
states elsewhere point there. Each group keeps its upstream heading so findings can name it.

## Accessibility

- Icon-only buttons need `aria-label`; decorative icons need `aria-hidden="true"`.
- Form controls need a `<label>` or `aria-label`.
- `<button>` for actions, `<a>` or the router's `<Link>` for navigation, never `<div onClick>`.
- Images need `alt` (`alt=""` when decorative).
- Async updates (toasts, validation, "Saved") are announced through a live region
  (`accessible-components` says how).
- Semantic HTML (`<button>`, `<a>`, `<label>`, `<table>`) before ARIA.
- Headings are hierarchical, `<h1>` to `<h6>`; a skip link leads to the main content.
- `scroll-margin-top` on heading anchors.
- Meaningful media has captions, a transcript or a description; media controls work by keyboard.

## Focus states

- Interactive elements show visible focus: `focus-visible:ring-*` or equivalent.
- Never `outline-none` / `outline: none` without a focus replacement.
- `:focus-visible` over `:focus`, so a click shows no ring.
- `:focus-within` for compound controls.
- Sticky headers, footers and overlays never cover the focused element.

## Forms

- Inputs have `autocomplete` and a meaningful `name`.
- The right `type` (`email`, `tel`, `url`, `number`) and `inputmode`.
- Never block paste (`onPaste` with `preventDefault`).
- Labels are clickable (`htmlFor` or a wrapping label).
- `spellCheck={false}` on emails, codes and usernames.
- A checkbox or radio and its label share one hit target, with no dead zone between them.
- The submit button stays enabled; while the request runs it is `aria-disabled` and ignores presses
  (kit rule, `accessible-components`).
- Errors show inline next to their fields; focus moves to the first error on submit.
- `autocomplete="off"` on fields that are not for sign-in, so password managers stay out.
- Warn before leaving with unsaved changes (`beforeunload` or a router blocker).

## Animation

- Honor `prefers-reduced-motion`: a reduced variant, or none.
- Animate `transform` and `opacity` only.
- Never `transition: all` (or Tailwind's `transition-all`); list the properties.
- Set the right `transform-origin`; on SVG, transform a `<g>` with `transform-box: fill-box`.
- Animations can be interrupted by input.
- Motion longer than 5 seconds next to other content has a pause, stop or hide control.

## Typography

- `font-variant-numeric: tabular-nums` (`tabular-nums`) for number columns and comparisons.
- `text-wrap: balance` or `text-pretty` on headings.

## Content handling

- Text containers handle long content: `truncate`, `line-clamp-*` or `break-words`.
- Flex children that truncate need `min-w-0`.
- Empty strings and arrays render an empty state, never broken UI.
- User content is planned for short, average and very long input.

## Images

- `<img>` has explicit `width` and `height`.
- Below-the-fold images take `loading="lazy"`; the critical image above the fold takes
  `fetchpriority="high"`.

## Performance

- Lists over about 50 items are virtualized, or use `content-visibility: auto`.
- No layout reads during render (`getBoundingClientRect`, `offsetHeight`, `offsetWidth`,
  `scrollTop`); batch DOM reads and writes.
- Uncontrolled inputs by default; a controlled input stays cheap per keystroke.
- `<link rel="preconnect">` for asset domains; critical fonts preloaded with `font-display: swap`.
- A muted looping `<video>` over an animated GIF, with a still fallback.

## Navigation and state

- The URL holds the state: filters, tabs, pages and open panels live in the route's search params.
- Links are `<a>` or `<Link>`, so Cmd/Ctrl+click and middle-click work.
- A destructive action has an undo window (an Undo action in the toast, `fast-ui`) or a
  confirmation; never immediate and final.

## Touch and interaction

- `touch-action: manipulation` on controls.
- `overscroll-behavior: contain` in modals, drawers and sheets.
- During a drag: no text selection, and `inert` on the dragged element.
- Drag, swipe, pinch and path gestures have a click and keyboard alternative.
- `autoFocus` sparingly: desktop only, one primary input.

## Safe areas and layout

- Full-bleed layouts use `env(safe-area-inset-*)`.
- No unwanted scrollbars: fix the overflowing content rather than hiding it.
- Flex and grid over JavaScript measuring for layout.

## Dark mode and theming

- `color-scheme: dark` on `<html>` in the dark theme.
- `<meta name="theme-color">` matches the page background.
- A native `<select>` sets `background-color` and `color` explicitly.

## Locale

- Dates and times through `Intl.DateTimeFormat`, numbers and money through `Intl.NumberFormat`,
  never a hand-built format.
- Language from `Accept-Language` or `navigator.languages`, not from the IP address.
- Brand names, code and identifiers carry `translate="no"`.

## Hydration (server-rendered apps only)

- An input with `value` has `onChange`, or uses `defaultValue`.
- Dates and times rendered on the server are guarded against a mismatch.
- `suppressHydrationWarning` only where it is needed.

## Hover and interactive states

- Buttons and links have a `hover:` state.
- Hover, active and focus states raise contrast over rest.

## Content

- Button labels say what happens ("Save API key", not "Continue").
- Error messages say how to fix the problem, not only what it is.

## Anti-patterns to flag

- `user-scalable=no` or `maximum-scale=1`.
- `onPaste` with `preventDefault`.
- `transition: all` or `transition-all`.
- `outline-none` with no `focus-visible` replacement.
- Navigation in an `onClick` instead of `<a>`.
- `<div>` or `<span>` with a click handler.
- Images without dimensions.
- Large arrays mapped without virtualization.
- Form inputs without labels; icon buttons without `aria-label`.
- Hand-built date or number formats.
- `autoFocus` with no reason.
- A gesture-only action.
