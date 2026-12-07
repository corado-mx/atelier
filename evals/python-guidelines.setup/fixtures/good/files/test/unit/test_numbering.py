"""Unit tests for next_number."""

from invoice_numbers.numbering import InMemoryNumberStore, next_number


def test_first_number_of_a_year_is_one() -> None:
    """The first invoice of a year gets number 1."""
    assert next_number(InMemoryNumberStore(), 2026) == "INV-2026-000001"


def test_numbers_count_up_within_a_year() -> None:
    """Each call takes the next number of the same year."""
    store = InMemoryNumberStore()
    next_number(store, 2026)
    assert next_number(store, 2026) == "INV-2026-000002"


def test_each_year_has_its_own_sequence() -> None:
    """A new year starts again at 1."""
    store = InMemoryNumberStore()
    next_number(store, 2026)
    assert next_number(store, 2027) == "INV-2027-000001"
