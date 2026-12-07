# mypy runs strict, bans explicit Any, and checks the tests too

mypy is the type gate. `strict = true`, plus the settings that ban explicit `Any` and the error codes
strict leaves off. It checks `src` and `test`.

## Why

- mypy's `strict` turns on its optional checks, including `no_implicit_reexport` and
  `warn_unused_ignores`.
- mypy's `strict` still accepts a written `Any`; its `disallow_any_explicit` setting is what fails on
  one.
- mypy changes slowly, so a gate that fails on any new finding does not break on every release.
- Tests without types hide wrong fakes and wrong expected values.

## Wrong

```toml
[tool.mypy]
disallow_untyped_defs = true
ignore_missing_imports = true # hides every missing stub, in every package
```

## Right

```toml
[tool.mypy]
strict = true
files = ["src", "test"]
mypy_path = ["src", "test/src"]
explicit_package_bases = true # test folders have no __init__.py
disallow_any_explicit = true
disallow_any_unimported = true
warn_unreachable = true
enable_error_code = [
  "ignore-without-code",
  "redundant-expr",
  "truthy-bool",
  "possibly-undefined",
  "explicit-override",
  "exhaustive-match",
  "deprecated",
]
```

A package without types: add its stub package (`uv add --dev types-<name>`) if one exists.
Otherwise add one override for that package only, with a reason:

```toml
[[tool.mypy.overrides]]
module = ["legacy_vendor.*"] # ships no types and no stubs; ticket to replace it
ignore_missing_imports = true
```
