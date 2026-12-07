# Dataclasses in the domain, validating models only in adapters

The domain uses frozen, slotted, keyword-only dataclasses. Data from outside (HTTP bodies, files,
queues) is validated by pydantic models in the adapter, which then build the domain objects. The
domain never imports pydantic, the web framework or the database driver.

## Why

- The same split as zod at the TypeScript boundary: validation where untrusted data enters, plain
  types everywhere else.
- A domain that imports a framework cannot be tested or reused without it.
- `frozen`, `slots` and `kw_only` make domain objects immutable, small, and built by name.

## Wrong

```python
"""Orders."""

from pydantic import BaseModel


class Order(BaseModel):
    """An order."""

    order_id: str
    total_cents: int
```

## Right

```python
"""Orders, as the domain sees them."""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True, kw_only=True)
class Order:
    """An order."""

    order_id: str
    total_cents: int
```

In the HTTP adapter, a pydantic model with `model_config = ConfigDict(strict=True, extra="forbid",
frozen=True)` validates the request body and returns `Order(...)`. An import-linter contract keeps
the line:

```toml
[tool.importlinter]
root_package = "invoice_numbers"
include_external_packages = true

[[tool.importlinter.contracts]]
name = "The domain imports no framework"
type = "forbidden"
source_modules = ["invoice_numbers.domain"]
forbidden_modules = ["pydantic", "fastapi", "litestar", "sqlalchemy"]
```

Run it with `uv run lint-imports`.
