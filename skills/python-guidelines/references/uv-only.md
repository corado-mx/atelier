# Run Python through uv, never pip or a hand-made environment

In a project with `uv.lock`, every command goes through uv: `uv add` and `uv remove` change
dependencies, `uv run` runs code and tools, and CI installs with `uv sync --locked`.

## Why

- `pip install` changes the environment without touching `pyproject.toml` or `uv.lock`, so the
  next `uv sync` undoes it and CI never sees it.
- A hand-made virtual environment drifts from the lockfile; `uv run` syncs before every command.
- `uv sync --frozen` uses the lockfile **without checking that it matches `pyproject.toml`**. Only
  `--locked` fails on a stale lockfile, the same as `pnpm install --frozen-lockfile`.
- `uvx <tool>` runs whatever PyPI serves under that name, and `@latest` skips the 3-day cooldown.
  Tools the project uses are dev dependencies, locked like everything else.
- Preview commands (`uv check`, `uv format`, `uv audit`) print a preview warning and may change
  without notice.

## Wrong

```sh
pip install requests
python -m venv .venv && source .venv/bin/activate
python -m pytest
uv sync --frozen          # in CI
uvx ruff@latest check .
uv format
```

## Right

```sh
uv add requests
uv add --dev pytest ruff
uv run pytest test/unit
uv run python -c "import invoice_numbers"
uv sync --locked          # in CI
uv run ruff check .
uv run ruff format .
```

A repo managed by Poetry (`poetry.lock`) or PDM (`pdm.lock`) is not a uv project: ask before
moving it to uv, and use its own tool until then. Never add a `requirements.txt`; the only one is
the temporary export the audit reads.
