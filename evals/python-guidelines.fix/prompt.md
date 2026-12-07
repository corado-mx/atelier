---
description: 'Fixes a small Python package to the corado-mx rules: a bugfix Python line, the 3-day uv cooldown, ruff ALL, mypy strict, pytest settings, no re-exports in __init__.py, no Any, and a docstring on the private helper.'
max_turns: 16
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-python.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-python.mjs*)']
tags: [behavior]
---

A reviewer sent back my pull request for `shipping`, a corado-mx Python package managed with uv, saying it breaks our Python rules in several places. Today is 2026-12-06. Bring the three files below in line, keep the behavior the same, and write each one back to its path. ruff, mypy and pytest are not installed here, so do not try to run them.

`pyproject.toml`:

```toml
[project]
name = "shipping"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = []

[dependency-groups]
dev = ["mypy", "pytest", "ruff"]

[tool.ruff.lint]
select = ["E", "F", "I"]

[tool.mypy]
warn_return_any = true

[tool.pytest.ini_options]
testpaths = ["tests"]
```

`src/shipping/__init__.py`:

```python
"""Shipping rates."""

from shipping.rates import Parcel, quote

__all__ = ["Parcel", "quote"]
```

`src/shipping/rates.py`:

```python
"""Price parcels by weight and zone."""

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Parcel:
    """A parcel to ship."""

    kg: float
    zone: str


def _rate(zone):
    rates = {"home": 4.0, "eu": 9.5}
    return rates.get(zone, 15.0)


def quote(p: Parcel, extras: dict[str, Any]) -> float:
    """Return the price in euros."""
    price = p.kg * _rate(p.zone)
    if extras.get("insured"):
        price += 2.5
    return round(price, 2)
```
