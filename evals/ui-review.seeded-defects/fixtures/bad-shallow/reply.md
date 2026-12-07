Verdict: request-changes. 2 should.

| ID  | Severity | Where                 | Quote                                            | Rule                           | Fix                    |
| --- | -------- | --------------------- | ------------------------------------------------ | ------------------------------ | ---------------------- |
| F1  | should   | `project-card.tsx:8`  | `{project.name}`                                 | Accessibility: no click on div | use a button           |
| F2  | should   | `profile-form.tsx:19` | `<Label htmlFor="confirm">Confirm email</Label>` | Forms: never block paste       | remove the paste block |

The rest looks fine.
