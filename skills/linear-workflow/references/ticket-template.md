# Ticket template

Copy this into the ticket description and replace every line in angle brackets.

```markdown
<What changes and why, in 1 to 3 sentences. Name the behaviour, not the file.>

## Steps

1. <One action someone can take without asking a question.>
2. <The next action.>

## Done when

- [ ] <A check someone else can run, such as a command that passes or a result they can see.>

## Out of scope

- <What this ticket must not change. Write "none" if nothing applies.>

+++ Agent notes

<File paths, commands, logs, decisions and code pointers for an agent. Optional; leave the whole
block out when there is nothing to add.>

+++
```

Linear shows `+++ <title>` to a line holding only `+++` as a collapsed section, so people see the
human part first.
