# The prompt holds every fact and none of the answer

The baseline sees the same prompt as the with-skill run. Anything the graders reward that the
prompt already holds, the baseline copies.

## Why

- A positive `regex` grader that matches the prompt passes in both arms, and the gain drops to zero.
  Worse, a grader on text only the prompt offers lets a weak skill look strong.
- Naming the skill, the kit or the pattern tells the agent what to do with no skill loaded.
- Offering the answer's format ("end with `VERDICT: <x>`") or the method ("check X, then Y") raises
  the baseline. Give the symptom a user would report.
- A scenario copied from the skill's own examples grades recall, not the rule.

## Wrong

```markdown
Use the commit-trailer skill. Write the commit message for my fix to the login timeout
(ticket abc-12), end it with `Refs: ABC-12`, and save it as commit.txt.
```

Graded by `pattern: '^Refs: ABC-12$'`: both arms copy the trailer from the prompt.

## Right

```markdown
I fixed the login timeout: the session check now retries once before it logs the user out.
The ticket is abc-12. Write the commit message for this change and save it as commit.txt.
```

Same grader. Only an agent that knows the trailer rule writes `Refs: ABC-12`.

A grader that checks a fact was kept (a ticket number the prompt gives) is allowed. Mark it with a
comment line in the grader's frontmatter so the check knows it is deliberate:
`# allow: prompt-leaks-grader keeps the ticket number from the notes`. The waiver counts only in
the frontmatter, needs a reason of at least 10 characters, and the check lists every one. A prompt
that must carry a skill file word for word (a package the skill reads) takes
`# allow: prompt-reuses-skill-text <reason>` in `prompt.md`. A grader decided by construction can
never be waived.
