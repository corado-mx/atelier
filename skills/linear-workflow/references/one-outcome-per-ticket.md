# One ticket is one outcome a person can check

**Rule.** A ticket delivers one result someone else can check, usually in one pull request or a
short stack. Its steps go in the ticket's numbered steps and "Done when" checklist, never in tickets
of their own. Never open a ticket per file, per step or per review round. A ticket that needs a
person's decision says so in its title or first line.

**Why.** People track outcomes. Five tickets for one change turn the board into a to-do list: each
closes without anything a person can try, the status of the real work is spread across five
places, and every update has to be posted five times.

Split only when the pieces can ship and be checked on their own, such as vertical slices of a
larger feature.

## Wrong

```text
Step 1: Add a name field to saved searches
Step 2: Add the rename endpoint
Step 3: Add the rename button
Step 4: Write tests for rename
```

Four tickets, none of which a person can try on its own, and the titles say steps, not results.

## Right

```markdown
Title: Let people rename a saved search

People cannot rename a saved search today, so they delete it and save it again, which loses its
alert settings. Renaming keeps the search and its alerts.

## Steps

1. Store a name on each saved search.
2. Accept a new name through the saved-search API.
3. Add a Rename action to the saved-search menu.
4. Test that a renamed search keeps its alerts.

## Done when

- [ ] Renaming a saved search shows the new name after a page reload.
- [ ] The search's alerts still fire after the rename.
```

One ticket, one result a person can check, and the steps live inside it.
