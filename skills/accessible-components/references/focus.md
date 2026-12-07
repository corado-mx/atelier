# Focus: keep it, move it on purpose, give it back

Focus is the keyboard user's place on the page. It must never fall to `<body>`, and it moves only
when the user asked for a change of place.

## Why

When the focused element is disabled or removed, the browser moves focus to `<body>`. The next Tab
starts from the top of the page, and a screen reader announces nothing. Three moments cause most of
it: a button disabled while a request runs, a popup that closes, and a row that is deleted. One more
is a failed submit, where focus should go to the problem rather than stay where it was.

## Busy or not allowed yet: `aria-disabled`, not `disabled`

A control that is focused when it becomes unavailable keeps focus with `aria-disabled="true"`. The
handler ignores the press. Style it from the attribute (`aria-disabled:opacity-50`).

Wrong: focus drops to the page the moment the request starts.

```tsx
<Button disabled={isSaving} onClick={() => save(draft)}>
  {isSaving ? 'Saving…' : 'Save'}
</Button>
```

Right: the button keeps focus, says it is busy, and ignores presses until the request ends.

```tsx
<Button
  aria-disabled={isSaving}
  onClick={() => {
    if (!isSaving) save(draft);
  }}
>
  {isSaving ? 'Saving…' : 'Save'}
</Button>
```

`disabled` is right for a control that cannot hold focus at that moment, such as one that is never
enabled in this view.

## Failed submit: focus the first invalid field

The submit button stays enabled. On submit, validate; if a field is wrong, show its message, mark it
(see [fields-and-announcements.md](fields-and-announcements.md)) and move focus to the first one.

Wrong: a submit button that is disabled until the form is valid. It never says why.

```tsx
<Button type="submit" disabled={!email.includes('@')}>
  Invite
</Button>
```

Right: validate on submit and focus the first problem. Errors from the server do the same.

```tsx
const emailRef = useRef<HTMLInputElement>(null);

async function onSubmit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const problem = email.includes('@') ? null : 'Enter an email address with an @.';
  setEmailError(problem);
  if (problem !== null) {
    emailRef.current?.focus();
    return;
  }
  const result = await invite({ email, role });
  if (!result.ok) {
    setEmailError(result.message);
    emailRef.current?.focus();
  }
}
```

## Closing: give focus back

A popup, menu, dialog or panel returns focus to the control that opened it when it closes, by
Escape, by a click outside or by its own buttons. The project's components and `<dialog>` do this;
code you write keeps a ref to the trigger and calls `focus()` on it.

After a delete, focus moves to the next row, or the previous one when the last row went, or the list's
heading when the list is empty. This is rule 5 of the keyboard rules in `fast-ui`.

## Decide before building

For a widget you write yourself, write these down first (from the UI SDK skill's checklist): where
focus lands when it opens or is tabbed into, whether the group is one tab stop with arrow keys
inside, whether selection follows focus, who owns Escape, and where focus goes when the focused part
is removed. Then test each one with the keyboard in a `play` function.
