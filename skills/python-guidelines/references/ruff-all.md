# ruff selects every stable rule and ignores by name, with a reason

`[tool.ruff.lint]` selects `"ALL"`. Each ignored rule is named on its own line with a `#` reason.
The docstring (`D`) and annotation (`ANN`) families are never ignored. Preview mode stays off.

## Why

- `ALL` turns on new stable rules as ruff adds them, so the Renovate PR shows them. A short list
  silently misses them.
- ruff is pre-1.0: a minor release can change rules, so its updates get a person's review.
- A named ignore with a reason can be reviewed and removed later; a family ignore hides everything.
- Preview rules change without notice and print a warning.

## Wrong

```toml
[tool.ruff.lint]
select = ["E", "F", "I"]
ignore = ["D", "ANN401"]
preview = true
```

## Right

```toml
[tool.ruff]
src = ["src", "test/src"] # the testkit sorts with first-party imports

[tool.ruff.lint]
select = ["ALL"]
ignore = [
  "CPY001", # the LICENSE file at the root covers every file
  "COM812", # the formatter owns trailing commas; ruff format warns while this rule is on
  "D203",   # conflicts with D211: no blank line before a class docstring
  "D213",   # conflicts with D212: the summary starts on the first line
]

[tool.ruff.lint.per-file-ignores]
"test/**/*.py" = [
  "S101",    # pytest checks with plain assert
  "INP001",  # test folders hold no __init__.py on purpose
  "PLR2004", # expected values in tests are literals
]

[tool.ruff.lint.flake8-tidy-imports.banned-api]
"typing.cast".msg = "Narrow with isinstance or a TypeGuard instead."
```

With `ALL`, ruff warns that D203 and D211, D212 and D213, and COM812 and the formatter conflict.
The ignores above silence those warnings at their cause. If a new ruff release warns about another
conflict, ignore the rule it names, with the reason.

## Working with ruff

- Fix, then format: `uv run ruff check --fix .`, then `uv run ruff format .`. Lint fixes can move
  code that the formatter then tidies.
- Unsafe fixes can change behavior. Read `uv run ruff rule <CODE>`, look at
  `uv run ruff check --fix --unsafe-fixes --diff .`, and only then apply them.
- In a repo that was never formatted, format everything in its own commit, apart from any change.
