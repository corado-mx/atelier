# A suppression names its code and gives a reason

`# type: ignore[<code>]` and `# noqa: <CODE>` name exactly what they silence, then end with a second
comment that says why: `# noqa: S603  # <reason>`.

## Why

- A bare `# type: ignore` or `# noqa` silences every error on the line, including the next one.
- The reason lets a reviewer judge the exception and a later change remove it.
- mypy `ignore-without-code` and ruff `PGH003`/`PGH004` refuse bare suppressions, and
  `warn_unused_ignores` and `RUF100` report stale ones; `check-python.mjs` checks the reason.

## Wrong

```python
"""Run git."""

import subprocess


def status() -> str:
    """Return the short status of the working tree."""
    done = subprocess.run(["git", "status", "--short"], capture_output=True, check=True)  # noqa
    return done.stdout.decode()
```

## Right

```python
"""Run git."""

import subprocess


def status() -> str:
    """Return the short status of the working tree."""
    command = ["git", "status", "--short"]
    done = subprocess.run(command, capture_output=True, check=True)  # noqa: S603  # fixed arguments, no user input
    return done.stdout.decode()
```
