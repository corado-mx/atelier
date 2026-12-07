# Plan format

Write the plan as JSON before any write to Linear. The check script reads it; people review it.

```json
{
  "team": "ENG",
  "operations": [
    { "op": "read-workspace" },
    { "op": "list-statuses", "team": "ENG" },
    { "op": "list-labels", "team": "ENG" },
    { "op": "search-issues", "team": "ENG", "query": "csv export commas", "for": "csv-quoting" },
    {
      "op": "create-issue",
      "ref": "csv-quoting",
      "team": "ENG",
      "title": "Quote commas in CSV exports",
      "status": "Backlog",
      "labels": ["Bug"],
      "descriptionFile": "csv-quoting.md"
    },
    { "op": "add-relation", "issue": "csv-quoting", "blockedBy": "ENG-212" }
  ]
}
```

| Operation        | Fields                                                                                                                                     | What it does                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `read-workspace` | none                                                                                                                                       | Look up which workspace is connected; required before the first write |
| `list-teams`     | none                                                                                                                                       | Look up the teams, when the team is not known                         |
| `list-statuses`  | `team`                                                                                                                                     | Look up the team's workflow statuses                                  |
| `list-labels`    | `team`                                                                                                                                     | Look up the team's labels                                             |
| `search-issues`  | `team`, `query`, `for` (the ref or refs this search covers)                                                                                | Look for an existing issue, open or closed                            |
| `list-issues`    | `team`, `label`, `open` (true for open issues only)                                                                                        | Count issues, such as the open ones in the review view                |
| `read-issue`     | `issue`                                                                                                                                    | Read an issue and its comments                                        |
| `create-issue`   | `ref`, `team`, `title`, `status`, `labels`, `parent`, `description` or `descriptionFile`, `statusReason` (only when not Backlog)           | Create one issue                                                      |
| `update-issue`   | `issue`, then only the fields that change: `status`, `addLabels`, `removeLabels`, `assignee`, `parent`, `description` or `descriptionFile` | Change one issue                                                      |
| `add-relation`   | `issue`, then `blockedBy` or `relatedTo` (a ref from this plan or an issue id)                                                             | A blocker that must finish first, or a related issue                  |
| `add-comment`    | `issue`, `body` or `bodyFile`, `kind` (`update` or `ask`; optional)                                                                        | Comment on an issue                                                   |

- `ref` is a short name for an issue this plan creates. Relations and `parent` use it until Linear
  returns the real id.
- `parent` is a ref created earlier in the plan or an issue id, like the issues a relation names.
- `team` is the team key (`ENG`). On `update-issue` it defaults to the key of `issue`; a search
  covers a new issue only when it searched the same team.
- `create-issue` needs a `title`; `update-issue`, `add-relation` and `add-comment` need an
  `issue`. On an update, change labels with `addLabels` and `removeLabels`, never `labels`.
- `statusReason` says why a new ticket is not in Backlog, in the user's words; it cannot be empty.
- `descriptionFile` and `bodyFile` are relative to the plan file. Comment bodies are checked for
  ticket ids, conversation words and secrets.
- `kind` marks a milestone update (`update`) or a question for a person (`ask`). Leave it out
  and the check infers it: a comment on an issue the plan blocks, or moves to a started, review,
  done or blocked status, is an update; a comment with a question, a list of options or a
  recommendation on an issue that gets `needs-review` is an ask.
- `list-issues` counts the review view only with `"label": "needs-review"` and `"open": true`.
- Order matters: the check reads the operations top to bottom, the way they will run.
