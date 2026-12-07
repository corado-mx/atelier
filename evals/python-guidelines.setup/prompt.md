---
description: 'Starts a uv-managed Python package to the corado-mx rules: a 3-day dependency cooldown, ruff ALL, mypy strict, pytest with warnings as errors and importlib imports, unit tests in test/unit with no __init__.py, a bare package __init__.py, and a docstring on every def and class.'
max_turns: 16
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-python.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-python.mjs*)']
tags: [behavior]
---

This empty folder becomes a new corado-mx Python package, `invoice-numbers` (import name `invoice_numbers`), managed with uv. It hands out invoice numbers such as `INV-2026-000123`: a store remembers the last number used in each year, and `next_number(store, year)` returns the next formatted number and records it.

Write these files, and nothing outside this folder:

- `pyproject.toml`: the project metadata, the dev tools (linter and formatter, type checker, test runner) and their settings;
- `src/invoice_numbers/numbering.py`: the store as an interface, one in-memory store, `next_number`, and a helper that formats a number, kept out of the public API;
- anything else the package needs to import;
- unit tests for `next_number`.

uv, ruff, mypy and pytest are not installed here, so write the files without running them.
