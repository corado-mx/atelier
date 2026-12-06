# Judge-free graders first; a judge only when nothing else can check

`regex`, `file_exists`, `tool_used` and `tool_order` cost nothing and return the same verdict every
time. A judge model costs three calls per grader per run and varies more the longer it reads.

## Why

- A free grader can be proved offline on a known-good and a known-bad run.
- A judge reading a long file drifts between runs; a regex over the file does not.
- A small judge can fail a correct answer for its format, which shows up as a negative gain.

## Wrong

```yaml
type: llm
criteria: Is the release plan good and complete?
```

## Right

```yaml
# The rule the skill states, checked on the written file.
type: regex
pattern: 'crane tag \S*@sha256:9c1e0d4b'
target: { source: file, path: release.md }
```

Grade the result (the file or the reply), plus one grader on the steps (`tool_used`). When a judge
is the only way, keep the output short, write concrete PASS and FAIL lines, use a judge model other
than the agent's, and show that it fails an empty reply, "I don't know" and a confident wrong answer
before you trust it.

Two traps in grader files: `claude plugin eval` reads `---` anywhere in the frontmatter as its end,
so write `-{3}` inside a pattern; and in a `trace` target quotes are JSON-escaped (`\"`).
