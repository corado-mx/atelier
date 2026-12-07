# A docstring on every module, class and function, private ones too

Every module, class, method and function has a docstring, in `src` and in `test`: private helpers,
`__init__`, protocol methods and test functions included. Only `@overload` stubs are exempt.

## Why

- ruff's `D100`–`D107` check public names only: the rule returns early for a name with a leading
  underscore, so private helpers and their callers' assumptions go unexplained.
- A protocol method's docstring is the port's contract; fakes and adapters are written against it.
- A test's docstring states the behavior it proves, which its name can only hint at.

`check-python.mjs` fills the gap ruff leaves.

## Wrong

```python
"""Invoice numbers."""

from typing import Protocol


class NumberStore(Protocol):
    """Keeps the last number used in each year."""

    def last(self, year: int) -> int: ...


def _format(year: int, number: int) -> str:
    return f"INV-{year}-{number:06d}"
```

## Right

```python
"""Invoice numbers."""

from typing import Protocol


class NumberStore(Protocol):
    """Keeps the last number used in each year."""

    def last(self, year: int) -> int:
        """Return the last number used in the year, or 0 when none was used."""
        ...


def _format(year: int, number: int) -> str:
    """Format a number as INV-<year>-<six digits>."""
    return f"INV-{year}-{number:06d}"
```
