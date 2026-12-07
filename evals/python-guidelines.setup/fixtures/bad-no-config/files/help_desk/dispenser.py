"""Waiting tickets."""

from typing import Protocol


class TicketCounter(Protocol):
    """Last ticket per desk."""

    def last(self, desk: str) -> int: ...

    def record(self, desk: str, ticket: int) -> None: ...


class InMemoryCounter:
    """In-memory TicketCounter."""

    def __init__(self) -> None:
        self._last: dict[str, int] = {}

    def last(self, desk: str) -> int:
        return self._last.get(desk, 0)

    def record(self, desk: str, ticket: int) -> None:
        self._last[desk] = ticket


def _label(desk: str, ticket: int) -> str:
    return f"{desk}-{ticket:04d}"


def take_ticket(counter: TicketCounter, desk: str) -> str:
    """Return the next ticket label for the desk and record it."""
    ticket = counter.last(desk) + 1
    counter.record(desk, ticket)
    return _label(desk, ticket)
