"""Invoice numbers: the store port, an in-memory store and the numbering rule."""

from typing import Protocol


class NumberStore(Protocol):
    """Keeps the last invoice number used in each year."""

    def last(self, year: int) -> int:
        """Return the last number used in the year, or 0 when none was used."""
        ...

    def record(self, year: int, number: int) -> None:
        """Remember that the number was used in the year."""
        ...


class InMemoryNumberStore:
    """A number store that keeps its numbers in a dictionary."""

    def __init__(self) -> None:
        """Start with no numbers used."""
        self._last: dict[int, int] = {}

    def last(self, year: int) -> int:
        """Return the last number used in the year, or 0 when none was used."""
        return self._last.get(year, 0)

    def record(self, year: int, number: int) -> None:
        """Remember that the number was used in the year."""
        self._last[year] = number


def _format(year: int, number: int) -> str:
    """Format a number as INV-<year>-<six digits>."""
    return f"INV-{year}-{number:06d}"


def next_number(store: NumberStore, year: int) -> str:
    """Take the next number of the year, record it and return it formatted."""
    number = store.last(year) + 1
    store.record(year, number)
    return _format(year, number)
