# No Any, no typing.cast

Never write `Any` or call `typing.cast`. A value from outside (parsed JSON, an untyped library) is
`object` until code narrows it with `isinstance`, a `TypeGuard`, or a validating model in the
adapter.

## Why

- `Any` switches type checking off for every value it touches, and it spreads.
- `cast` tells the checker a type without checking it at runtime; a wrong cast fails later, far from
  the cause.
- mypy `disallow_any_explicit` and ruff `ANN401` catch most uses; ruff's banned-api rule (`TID251`)
  catches `typing.cast`; `check-python.mjs` catches the imports.

## Wrong

```python
"""Read orders from parsed JSON."""

from typing import Any, cast


def order_total(raw: Any) -> int:
    """Return the order total in cents."""
    return cast("int", raw["total_cents"])
```

## Right

```python
"""Read orders from parsed JSON."""


def order_total(raw: object) -> int:
    """Return the order total in cents, or raise TypeError for any other shape."""
    if not isinstance(raw, dict):
        msg = "an order is a JSON object"
        raise TypeError(msg)
    total = raw.get("total_cents")
    if not isinstance(total, int):
        msg = "total_cents must be an integer"
        raise TypeError(msg)
    return total
```
