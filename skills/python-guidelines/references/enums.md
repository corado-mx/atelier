# Enums are allowed: StrEnum with explicit values, matched exhaustively

Unlike TypeScript, Python may use enums. A closed set that is stored, sent or iterated is a
`StrEnum` with an explicit string per member. A small set used only in signatures is a
`Literal[...]`. A `match` on either ends with `assert_never`.

## Why

- TypeScript bans `enum` because it emits runtime code with surprising behavior. Python's `Enum` is
  a plain standard-library class, and checkers narrow it member by member.
- `auto()` makes the stored value depend on member order; reordering silently changes data.
- `assert_never` turns a missed member into a type error, checked by mypy's `exhaustive-match`.

## Wrong

```python
"""Order statuses."""

from enum import Enum, auto


class OrderStatus(Enum):
    """Where an order is in its life."""

    PENDING = auto()
    PAID = auto()
```

## Right

```python
"""Order statuses."""

from enum import StrEnum
from typing import assert_never


class OrderStatus(StrEnum):
    """Where an order is in its life."""

    PENDING = "pending"
    PAID = "paid"
    SHIPPED = "shipped"


def can_cancel(status: OrderStatus) -> bool:
    """Tell whether an order in this status may still be cancelled."""
    match status:
        case OrderStatus.PENDING | OrderStatus.PAID:
            return True
        case OrderStatus.SHIPPED:
            return False
        case _:
            assert_never(status)
```
