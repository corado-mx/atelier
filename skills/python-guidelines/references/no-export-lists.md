# No **all**, and **init**.py holds only its docstring

A module is public unless its name starts with an underscore. Callers import from the module that
defines a name. An `__init__.py` holds its docstring and nothing else: no imports, no re-exports,
no `__all__`.

## Why

- The same rule as TypeScript's ban on export lists and barrel files: one name, one import path.
- Re-exports in `__init__.py` import every submodule when the package loads, which slows startup
  and creates import cycles.
- `__all__` is a second list of public names that drifts from the code. mypy strict already refuses
  implicit re-exports (`no_implicit_reexport`).

## Wrong

```python
"""Invoice numbers."""

from invoice_numbers.numbering import InMemoryNumberStore, next_number

__all__ = ["InMemoryNumberStore", "next_number"]
```

## Right

```python
"""Invoice numbers, one sequence per year."""
```

Callers write `from invoice_numbers.numbering import next_number`.
