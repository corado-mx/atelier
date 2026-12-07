UI review of the pasted files `src/routes/settings/profile-form.tsx` and `src/components/project-card.tsx` (all lines added)
Writer: unknown · Reviewer: this session. Reviewed in session.
Verdict: request-changes. 2 blocker, 4 should, 0 nit.

| ID  | Severity | Where                 | Quote                                                        | Rule                                                       | Fix                                                       |
| --- | -------- | --------------------- | ------------------------------------------------------------ | ---------------------------------------------------------- | --------------------------------------------------------- |
| F1  | blocker  | `profile-form.tsx:22` | `disabled={save.isPending} className="transition-all"`       | accessible-components: busy control keeps focus; Animation | `aria-disabled={save.isPending}`, list the properties     |
| F2  | blocker  | `project-card.tsx:7`  | `<div className="cursor-pointer font-medium" onClick={() =>` | Accessibility: no click on div                             | make the name the card's `<Link>`                         |
| F3  | should   | `profile-form.tsx:9`  | `refetchInterval: 10_000`                                    | fast-ui: push, never poll                                  | drop it; the pushed events update the cache               |
| F4  | should   | `profile-form.tsx:20` | `onPaste={(event) => event.preventDefault()}`                | Forms: never block paste                                   | remove `onPaste`                                          |
| F5  | should   | `profile-form.tsx:21` | `getMonth() + 1}/${new Date(profile.updatedAt).getDate()`    | Locale: dates through Intl.DateTimeFormat                  | `Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })` |
| F6  | should   | `profile-form.tsx:25` | `{saved && <span role="status">Saved</span>}`                | accessible-components: status region rendered first        | always render it; change only its text                    |

Checked: both files in full. Declined to judge: `autoFocus` on the email field is settled in `docs/ui-decisions.md`.
