# Fields and announcements

Every field has a name a screen reader reads, every error is read with its field, and every change
the user cannot see is announced once.

## Why

A screen reader user hears a field's label when they reach it, then its description. An error shown
in red under the field but not tied to it is never heard. A message added to the page is heard only
when it lands in a live region that already existed: most screen readers watch regions that are on
the page, not regions that arrive with their text.

## Labels

- Tie a visible label to the field: `<Label htmlFor={id}>` with `id` from `useId()`, or wrap the field
  in `<label>`. A placeholder is an example, not a label.
- A field with no visible label (a search box with an icon) takes `aria-label`.
- A group of radios or checkboxes sits in `<fieldset>` with a `<legend>`.

## Errors

The field with an error gets `aria-invalid` and `aria-describedby` with the id of the message, which
sits beside the field. Clear both when the error goes away. On submit, focus goes to the first
invalid field ([focus.md](focus.md)), and the field's description reads the error.

Wrong: the message is shown but not tied to the field, so it is never read.

```tsx
<Label htmlFor={emailId}>Email</Label>
<Input id={emailId} value={email} onChange={(event) => setEmail(event.target.value)} />
{emailError !== null && <p className="text-destructive">{emailError}</p>}
```

Right:

```tsx
<Label htmlFor={emailId}>Email</Label>
<Input
  id={emailId}
  ref={emailRef}
  value={email}
  onChange={(event) => setEmail(event.target.value)}
  aria-invalid={emailError !== null}
  aria-describedby={emailError !== null ? `${emailId}-error` : undefined}
/>
{emailError !== null && (
  <p id={`${emailId}-error`} className="text-destructive">
    {emailError}
  </p>
)}
```

## Status messages

A result the user cannot see happen ("Saved", "Invite sent", "3 results") goes into a region with
`role="status"` that is rendered from the first paint. Only its text changes. An urgent error may
mount with `role="alert"`, which screen readers announce when it appears. Use the project's toast
when it has one: it keeps its own region.

Wrong: the region and its message arrive together, and most screen readers say nothing.

```tsx
<footer>{saved && <span role="status">Saved</span>}</footer>
```

Right: the region is always there; its text changes.

```tsx
<footer>
  <span role="status" className="text-sm text-muted-foreground">
    {saved ? 'Saved' : ''}
  </span>
</footer>
```

Announce once. Do not put `aria-live` on a region whose text changes on every keystroke, and do not
announce what focus already reads.
