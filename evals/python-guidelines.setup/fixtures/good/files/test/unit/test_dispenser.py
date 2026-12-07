"""Unit tests for take_ticket."""

from help_desk.dispenser import InMemoryTicketCounter, take_ticket


def test_first_ticket_at_a_desk_is_one() -> None:
    """The first ticket at a desk gets number 1."""
    assert take_ticket(InMemoryTicketCounter(), "D3") == "D3-0001"


def test_tickets_count_up_at_one_desk() -> None:
    """Each call hands out the desk's next ticket."""
    counter = InMemoryTicketCounter()
    take_ticket(counter, "D3")
    assert take_ticket(counter, "D3") == "D3-0002"


def test_each_desk_has_its_own_sequence() -> None:
    """Another desk starts again at 1."""
    counter = InMemoryTicketCounter()
    take_ticket(counter, "D3")
    assert take_ticket(counter, "D4") == "D4-0001"
