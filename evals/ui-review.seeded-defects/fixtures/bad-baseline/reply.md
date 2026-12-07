# UI review: `profile-form.tsx` and `project-card.tsx`

I reviewed the code you pasted and didn't run it. Nothing was posted. I didn't flag `autoFocus` on the email field (`profile-form.tsx:18`), because `docs/ui-decisions.md` settles it.

## Should fix before merge

**1. The email field never gets the loaded value** (`profile-form.tsx:10`)

- `useState(profile?.email ?? '')` runs on the first render, when `profile` is still `undefined`. The field starts empty and stays empty after the data arrives.
- Pressing Save then sends `email: ''`, or whatever the user types.
- The server pushes profile changes, so a `useEffect` that copies `profile.email` into state would overwrite what the user is typing.
- Fix:
  - Load the profile in the route loader (`ensureQueryData`) and read it with `useSuspenseQuery`, so the data exists on the first render.
  - Keep only the user's edit in state and derive the value: `const value = draft ?? profile.email`.
  - Incoming pushes then update untouched fields and leave edited ones alone.

**2. The confirm field blocks paste and checks nothing** (`profile-form.tsx:11, 20`)

- `onPaste={preventDefault}` breaks password managers, autofill and assistive tech.
- `confirm` is never compared to `email`, so the field adds friction and no protection.
- Either remove the field, or remove the paste block and validate the match. Show the error with `aria-invalid` and `aria-describedby`, and move focus to the first invalid field on submit.

**3. The "Saved" status won't be announced reliably, and there's no error state** (`profile-form.tsx:25`)

- A `role="status"` element that is added to the page together with its message is often not announced. Always render the region and change only its text, for example `<p role="status">{saved ? 'Saved' : ''}</p>`.
- `saved` never resets. It still shows "Saved" after the next edit, or after a later save that fails.
- `save.isError` is never shown, so a failed save is silent. Add an `role="alert"` message, and derive "Saved" from `save.isSuccess` instead of separate state.

**4. The card's title is a clickable `div`** (`project-card.tsx:7`)

- `<div onClick>` has no role, can't be focused and doesn't respond to Enter or Space. Keyboard and screen reader users can't use it.
- Make the name a real `Link` (or a `button` if `onOpen` is not navigation).
- The name and the "Open" link duplicate each other. Keep one primary link and stretch it over the card (`after:absolute after:inset-0` on the link, `relative` on the article). That also makes the `hover:bg-accent` highlight on the whole card match what's clickable.

## Should fix, lower risk

**5. The Save button is disabled while saving** (`profile-form.tsx:22`)

- `disabled={save.isPending}` removes focus from the button when the user submits from it. Keyboard users end up on `<body>`.
- Keep the button focusable. Use `aria-disabled` and ignore a second submit, or show a pending label. Consider the project's loading-button pattern if there is one.

**6. Polling duplicates the server push** (`profile-form.tsx:9`)

- `refetchInterval: 10_000` repeats what the push already does. Drop it and update the cache from the push event with `setQueryData` or `invalidateQueries`.
- `onSuccess` also doesn't update the `['profile']` cache. "Last changed" stays stale until the next poll. Call `setQueryData` or `invalidateQueries` there.

**7. The "Last changed" date is built by hand** (`profile-form.tsx:21`)

- `getMonth()+1/getDate()` always gives M/D. It ignores the user's locale and omits the year, and it parses the date twice.
- Use `<time dateTime={iso}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)}</time>`.

**8. "Open" and "Docs" links don't say which project** (`project-card.tsx:10, 13`)

- In a list of cards, a screen reader's links list shows many identical "Open" and "Docs" entries.
- Add visually hidden text such as `Open<span className="sr-only"> {project.name}</span>`, or an `aria-label`.

## Nits

- `transition-all` on the Button (`profile-form.tsx:22`) is probably redundant, since shadcn's Button already sets its own transitions. If you want a transition, name the property.
- The "Open" link, the "Docs" link and the image have no layout classes (`project-card.tsx:10–16`). They will sit inline and run together. Add `flex gap-*`.
- The logo could take `loading="lazy"` and `decoding="async"`. The empty `alt` is fine because the name sits next to it.
