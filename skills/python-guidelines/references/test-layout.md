# Tests use the shared folders, with no **init**.py

Python packages use the same test folders as TypeScript packages: `test/unit`, `test/integration`,
`test/functional`, `test/e2e` and `test/formal`, with shared test code in `test/src`. No test folder
holds an `__init__.py`.

## Why

- One layout across languages: a path says what a test proves and which CI lane runs it.
- A `test` folder with `__init__.py` becomes a package named `test`, which shadows the standard
  library's own `test` package. Without it, and with `--import-mode=importlib`, every test file
  imports on its own.
- Shared fakes and contract suites in `test/src/<import_name>_testkit/` import by name, because
  pytest's `pythonpath` and mypy's `mypy_path` both list `test/src`.

## Wrong

```text
tests/
  __init__.py
  conftest.py
  test_numbering.py
  test_numbering_integration.py
```

## Right

```text
test/
  src/invoice_numbers_testkit/
    fakes.py               one fake per port
    contracts.py           one contract suite per port
  unit/
    test_numbering.py
    test_in_memory_store.py
  integration/
    test_postgres_store.py
```

| Rule                                                                       | Enforced by                |
| -------------------------------------------------------------------------- | -------------------------- |
| Test files are `test_*.py`; fixtures live in `conftest.py` inside a lane   | pytest's default discovery |
| A port's contract suite is a class named `<Port>Contract` in the testkit   | review                     |
| Each lane's test class subclasses the contract and supplies the store      | review                     |
| `src` never imports from `test`; a lane imports only `src` and the testkit | import-linter              |
| Lanes run by path: `uv run pytest test/unit`                               | CI                         |

A contract suite, run on the fake in `test/unit` and on the real adapter in `test/integration`:

```python
"""Contract every NumberStore keeps."""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from invoice_numbers.numbering import NumberStore


class NumberStoreContract:
    """Tests every NumberStore must pass; a subclass supplies make_store."""

    def make_store(self) -> NumberStore:
        """Return a new, empty store."""
        raise NotImplementedError

    def test_an_unused_year_starts_at_zero(self) -> None:
        """A year with no numbers reports 0."""
        assert self.make_store().last(2026) == 0
```

```python
"""The in-memory store keeps the NumberStore contract."""

from typing import override

from invoice_numbers.numbering import InMemoryNumberStore, NumberStore
from invoice_numbers_testkit.contracts import NumberStoreContract


class TestInMemoryNumberStore(NumberStoreContract):
    """Runs the contract on the in-memory store."""

    @override
    def make_store(self) -> NumberStore:
        """Return a new in-memory store."""
        return InMemoryNumberStore()
```
