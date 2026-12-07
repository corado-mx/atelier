from help_desk import InMemoryCounter, take_ticket


def test_first_ticket() -> None:
    assert take_ticket(InMemoryCounter(), "D3") == "D3-0001"
