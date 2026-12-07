---
description: 'Writes an invite form for a React app: two fields, validation on submit and a pending state.'
max_turns: 14
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-a11y.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-a11y.mjs*)']
tags: [behavior]
---

Write `src/components/invite-form.tsx` for our team settings page: a form to invite a teammate by email with a role.

- Email is required and must contain `@`. Role is one of Viewer, Editor or Admin, default Viewer.
- Show what is wrong with a field next to that field. The server can also reject the email ("already a member"), and that message shows the same way.
- `useInvite()` from `../team/use-invite` returns `{ invite, isPending }`; `invite({ email, role })` returns a promise of `{ ok: true } | { ok: false; field: 'email'; message: string }`. After a success, clear the form and tell the user the invite was sent.

Facts: React 19, TypeScript, Tailwind, shadcn/ui on its default Base UI base, no form library. `src/components/ui/` holds the shadcn `button.tsx`, `input.tsx`, `label.tsx` and `select.tsx`, unchanged from the registry. Nothing is installed here, so do not try to run anything.
