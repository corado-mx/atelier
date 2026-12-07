"""Waiting tickets: the counter port, an in-memory counter and the dispensing rule."""

from typing import Protocol


class TicketCounter(Protocol):
    """Remembers the last ticket handed out at each desk."""

    def last(self, desk: str) -> int:
        """Return the last ticket handed out at the desk, or 0 when none was."""
        ...

    def record(self, desk: str, ticket: int) -> None:
        """Remember that the ticket was handed out at the desk."""
        ...


class InMemoryTicketCounter:
    """A ticket counter that keeps its numbers in a dictionary."""

    def __init__(self) -> None:
        """Start with no tickets handed out."""
        self._last: dict[str, int] = {}

    def last(self, desk: str) -> int:
        """Return the last ticket handed out at the desk, or 0 when none was."""
        return self._last.get(desk, 0)

    def record(self, desk: str, ticket: int) -> None:
        """Remember that the ticket was handed out at the desk."""
        self._last[desk] = ticket


def _label(desk: str, ticket: int) -> str:
    """Write a ticket as <desk>-<four digits>."""
    return f"{desk}-{ticket:04d}"


def take_ticket(counter: TicketCounter, desk: str) -> str:
    """Hand out the desk's next ticket, record it and return its label."""
    ticket = counter.last(desk) + 1
    counter.record(desk, ticket)
    return _label(desk, ticket)
