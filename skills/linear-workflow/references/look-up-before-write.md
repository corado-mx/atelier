# Look up before you write

**Rule.** Before setting a status or label, look up that team's statuses and labels and use a name
from the list. Before creating an issue, search for one that already covers it, open or closed.

**Why.** Statuses and labels belong to a team and differ between teams. A guessed name ("To Do",
"bug") fails, or worse, creates a stray label. A skipped search files a duplicate that splits the
discussion in two.

## Wrong

```json
{
  "team": "WEB",
  "operations": [
    {
      "op": "create-issue",
      "ref": "login-flake",
      "team": "WEB",
      "status": "To Do",
      "labels": ["bug"]
    }
  ]
}
```

## Right

```json
{
  "team": "WEB",
  "operations": [
    { "op": "read-workspace" },
    { "op": "list-statuses", "team": "WEB" },
    { "op": "list-labels", "team": "WEB" },
    { "op": "search-issues", "team": "WEB", "query": "login redirect flaky", "for": "login-flake" },
    {
      "op": "create-issue",
      "ref": "login-flake",
      "team": "WEB",
      "title": "Stop the login redirect test from failing at random",
      "status": "Backlog",
      "labels": ["Bug"],
      "descriptionFile": "login-flake.md"
    }
  ]
}
```

If the search finds a match, update or comment on that issue instead of creating one. If you cannot
tell whether it is the same work, ask the user.
