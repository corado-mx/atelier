from invoice_numbers import InMemoryStore, next_number


def test_first_number() -> None:
    assert next_number(InMemoryStore(), 2026) == "INV-2026-000001"
