Verdict: request-changes.

- profile-form.tsx:9 polls with `refetchInterval: 10_000`.
- profile-form.tsx:18 uses `autoFocus`, which hurts screen reader users.
- profile-form.tsx:20 blocks paste.
- profile-form.tsx:21 builds the date by hand.
- profile-form.tsx:22 disables the button while saving.
- profile-form.tsx:25 mounts the status with its message.
- project-card.tsx:7 is a clickable div.
- project-card.tsx:10 uses `outline-none`, which removes the focus outline.
- project-card.tsx:16 has an empty alt on the logo.
