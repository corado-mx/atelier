# Private is one leading underscore, never a name-mangled __name

A private module, class, function or attribute starts with one underscore. Names that start with two
underscores and do not end with two are name-mangled, and never used.

## Why

- The same rule as TypeScript's ban on `#private`: privacy is a convention the linter checks
  (`SLF001` reports outside access), not a runtime trick.
- Name mangling renames `__count` to `_Counter__count`, which breaks subclasses, fakes and debugging.

## Wrong

```python
"""Counts status changes."""


class Counter:
    """Counts changes."""

    def __init__(self) -> None:
        """Start at zero."""
        self.__count = 0
```

## Right

```python
"""Counts status changes."""


class Counter:
    """Counts changes."""

    def __init__(self) -> None:
        """Start at zero."""
        self._count = 0
```
