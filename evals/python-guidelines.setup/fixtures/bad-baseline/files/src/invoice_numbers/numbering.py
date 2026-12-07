"""Invoice numbering."""

from typing import Protocol


class NumberStore(Protocol):
    """Storage for the last number used per year."""

    def last(self, year: int) -> int: ...

    def record(self, year: int, number: int) -> None: ...


class InMemoryStore:
    """In-memory NumberStore."""

    def __init__(self) -> None:
        self._last: dict[int, int] = {}

    def last(self, year: int) -> int:
        return self._last.get(year, 0)

    def record(self, year: int, number: int) -> None:
        self._last[year] = number


def _format(year: int, number: int) -> str:
    return f"INV-{year}-{number:06d}"


def next_number(store: NumberStore, year: int) -> str:
    """Return the next invoice number for the year and record it."""
    number = store.last(year) + 1
    store.record(year, number)
    return _format(year, number)
