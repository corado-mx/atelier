# Flag what waits on a person, and say exactly what you need

**Rule.** When work waits on a person's decision or approval, add the `needs-review` label and
comment with the exact question, the options and your recommendation. Count the team's open
`needs-review` issues first: the team keeps at most five, so at five, tell the user instead of
adding a sixth. Remove the label once the person answers. Use the `human` label for work only a
person can do, such as clicking through a console, signing in or paying.

**Why.** People check one shared view, "Needs review", for decisions and approvals waiting on them.
The label puts the issue in that view; the comment lets them answer in one reply. A vague "thoughts?"
costs a round trip, and a view with twenty items stops being checked.

Look up the team's labels first, as for any label: the names above are the convention, the lookup
is the truth.

## Wrong

```json
{
  "team": "APP",
  "operations": [
    { "op": "read-workspace" },
    { "op": "list-labels", "team": "APP" },
    { "op": "update-issue", "issue": "APP-301", "addLabels": ["needs-review"] },
    {
      "op": "add-comment",
      "issue": "APP-301",
      "body": "Not sure how to sort the activity feed. Thoughts?"
    }
  ]
}
```

No count of the view, no options and no recommendation, so the reader has to ask before they can
answer.

## Right

```json
{
  "team": "APP",
  "operations": [
    { "op": "read-workspace" },
    { "op": "list-labels", "team": "APP" },
    { "op": "list-issues", "team": "APP", "label": "needs-review", "open": true },
    { "op": "update-issue", "issue": "APP-301", "addLabels": ["needs-review"] },
    {
      "op": "add-comment",
      "issue": "APP-301",
      "kind": "ask",
      "body": "Which order should the activity feed use by default?\n\n- Newest first: matches every other list in the app.\n- Most relevant first: surfaces mentions, but needs a ranking rule.\n\nI recommend newest first: it ships this week and relevance can follow as an option."
    }
  ]
}
```

When the answer comes, remove the label with `removeLabels` and record the answer in a plain
comment: the choice and what happens next. That is not a milestone update. If the status moves
too, such as back to In Progress, post the normal milestone update with its link instead.
