---
description: 'Starts a uv-managed Python package to the corado-mx rules: a 3-day dependency cooldown, ruff ALL, mypy strict, pytest with warnings as errors and importlib imports, unit tests in test/unit with no __init__.py, a bare package __init__.py, and a docstring on every def and class.'
max_turns: 16
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-python.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-python.mjs*)']
tags: [behavior]
---

This empty folder becomes a new corado-mx Python package, `help-desk` (import name `help_desk`), managed with uv. It hands out waiting tickets at service desks, such as `D3-0042`: a counter remembers the last ticket handed out at each desk, and `take_ticket(counter, desk)` returns the desk's next ticket label and records it.

Write these files, and nothing outside this folder:

- `pyproject.toml`: the project metadata, the dev tools (linter and formatter, type checker, test runner) and their settings;
- `src/help_desk/dispenser.py`: the counter as an interface, one in-memory counter, `take_ticket`, and a helper that writes a ticket label, kept out of the public API;
- anything else the package needs to import;
- unit tests for `take_ticket`.

uv, ruff, mypy and pytest are not installed here, so write the files without running them.
