# Prove every grader on a good and a bad run before paying

A grader that passes the known-bad run, or fails the known-good one, is wrong. Finding that out
offline costs nothing; finding it from a paid run costs the run and a wrong ledger row.

## Why

A grader written against an imagined answer often misses: a pattern that matches English prose, a
path the agent never writes, or an absence check that an empty run passes.

## Layout

```text
evals/<case>/fixtures/good/reply.md            the agent's last message
evals/<case>/fixtures/good/files/<path>        each file the agent wrote, at its workspace path
evals/<case>/fixtures/good/trace.jsonl         the run's trace, one event per line (trace graders)
evals/<case>/fixtures/bad-<what>/...           one folder per known-bad run, same layout
```

Each written file also counts as one file-write call, so `tool_used` graders on file writes are
proved too.
An empty run (no reply, no files) is always added as a bad run, but it proves nothing alone: a
grader counts as proved only when it fails a `bad-*` run that holds what it reads (its file, a
reply, written files). A `.*` pattern on a file fails only where the file is missing, so it never
proves. Graders that need a live run
(`llm`, `trace` targets, other tools) are listed, not proved.

## Wrong

```text
fixtures/good/   passes every grader
(no bad run)     so nobody knows whether any grader can fail
```

## Right

```text
fixtures/good/              passes every grader
fixtures/bad-leaky/         the original case, unfixed: fails skill-not-named and answer-not-given
fixtures/bad-prompt-only/   prompt fixed, no graders written: fails graders-written
```

Make each bad run the mistake a capable agent without the skill would make. Never name a fixture
folder `evals`, and never use a scenario from the skill's own files.
