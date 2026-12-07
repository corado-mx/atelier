---
name: python-guidelines
description: 'Applies the corado-mx rules for Python packages and apps: the Python version policy, uv with a locked, 3-day-old dependency set, ruff lint and format, mypy strict, pytest with warnings as errors, pip-audit, the shared test layout, a docstring on every definition, no __all__ or re-exports, no Any, and each app shipped as a service, a typed client and a library. Use when creating, configuring, writing, reviewing or fixing Python code or a pyproject.toml in a corado-mx repo, or when uv, ruff, mypy or pytest reports a finding. Not for Jupyter notebooks, one-off scripts, or explaining how Python itself behaves.'
# profiles: app-python
---

# Python guidelines

The TypeScript rules from `coding-guidelines` carry over to Python, with the changes below. ruff,
mypy and pytest enforce most of them; this skill's script checks the rest. When a tool and this text
disagree, the tool's output wins: read the project's `pyproject.toml`, not a copy of it.

## Before writing code

1. Read `pyproject.toml`, `uv.lock`, `.python-version` and the repo's `AGENTS.md` for its check command.
2. Run everything through uv: `uv run <command>`, `uv add <package>`. Never `pip install`, never a
   hand-made virtual environment. See [uv-only](references/uv-only.md).
3. Never use a uv or ruff preview feature: no `uv check`, `uv format`, `uv audit`, no
   `preview = true`. They print a preview warning, and the gate fails on warnings.
4. Never run a tool unpinned (`uvx <tool>@latest`). Tools are dev dependencies, locked in `uv.lock`.
5. New project: start from [pyproject.example.toml](references/pyproject.example.toml), then add the
   dev tools with `uv add --dev ruff mypy pytest hypothesis pip-audit`.

## Versions

| What                   | Rule                                                                                                             | Reference                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Python, apps           | The newest line in "bugfix" status once it has a bugfix release and every locked dependency ships a wheel for it | [python-version](references/python-version.md)           |
| Python, libraries      | `requires-python` covers both bugfix lines, and CI tests both                                                    | [python-version](references/python-version.md)           |
| Packages and dev tools | `uv add`; `exclude-newer = "3 days"` in `[tool.uv]` keeps out anything younger                                   | [dependency-cooldown](references/dependency-cooldown.md) |
| uv itself              | `required-version` in `[tool.uv]`; CI installs that release by SHA-256                                           | [dependency-cooldown](references/dependency-cooldown.md) |
| CI install             | `uv sync --locked`: fails when `uv.lock` is out of date. Never `--frozen`, which skips that check                | [uv-only](references/uv-only.md)                         |

The bugfix lines live in [python-lines.json](references/python-lines.json) (3.14 and 3.15, checked
2026-12-06), which the check reads. Update it by hand when a line changes status, from
`https://peps.python.org/api/release-cycle.json`. Version picks, Renovate and audits follow the
`dependencies` skill.

## Tools and gates

| Gate        | Command                                                      | Setting                                                                     | Reference                                    |
| ----------- | ------------------------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------- |
| Install     | `uv sync --locked`                                           | `[tool.uv]`: `exclude-newer`, `required-version`, `prerelease = "disallow"` | [uv-only](references/uv-only.md)             |
| Lint        | `uv run ruff check .`                                        | `select = ["ALL"]`; each ignore named, with a `#` reason                    | [ruff-all](references/ruff-all.md)           |
| Format      | `uv run ruff format --check .`                               | ruff's defaults                                                             | [ruff-all](references/ruff-all.md)           |
| Types       | `uv run mypy`                                                | `strict = true`, explicit `Any` banned, extra error codes                   | [mypy-strict](references/mypy-strict.md)     |
| Tests       | `uv run pytest test/<kind>`                                  | `filterwarnings = ["error"]`, `strict`, `--import-mode=importlib`           | [pytest-config](references/pytest-config.md) |
| Audit       | `uv export` then `uv run pip-audit … --strict`               | hashed requirements, no pip                                                 | [pip-audit](references/pip-audit.md)         |
| What's left | `node <this-skill-folder>/scripts/check-python.mjs . --json` | the rules below that ruff and mypy miss                                     |                                              |

Every gate exits 0 with no warning in its output. A warning is fixed at its cause, never silenced.

## Code rules

| Rule                                                                                                   | Enforced by                                                               | Reference                                                    |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------ |
| A docstring on every module, class, method and function, private ones and tests too                    | ruff `D` (public names only); `check-python.mjs` for the rest             | [docstrings-everywhere](references/docstrings-everywhere.md) |
| No `__all__`, and an `__init__.py` holds only its docstring: callers import from the module's own path | `check-python.mjs`; mypy `no_implicit_reexport` (in strict)               | [no-export-lists](references/no-export-lists.md)             |
| No `Any`, no `typing.cast`                                                                             | mypy `disallow_any_explicit`; ruff `ANN401`, `TID251`; the script         | [no-any-or-cast](references/no-any-or-cast.md)               |
| Enums are allowed: `StrEnum` with explicit values; `match` ends with `assert_never`                    | mypy `exhaustive-match`; review                                           | [enums](references/enums.md)                                 |
| Private is one leading underscore, never a name-mangled `__name`                                       | ruff `SLF001`; the script                                                 | [private-names](references/private-names.md)                 |
| `# type: ignore[code]` and `# noqa: CODE` name the code and end with `# <reason>`                      | mypy `ignore-without-code`; ruff `PGH003`, `PGH004`, `RUF100`; the script | [suppression-reasons](references/suppression-reasons.md)     |
| Frozen, slotted, keyword-only dataclasses in the domain; pydantic models only in adapters              | import-linter contracts; review                                           | [boundary-models](references/boundary-models.md)             |

## Layout

The same folders as TypeScript packages (see `testing-strategy`):

```text
<package>/
  pyproject.toml
  uv.lock
  src/<import_name>/            __init__.py (docstring only), py.typed, modules
  test/
    src/<import_name>_testkit/  shared fakes, builders and contract suites (on pytest's pythonpath)
    unit/  integration/  functional/  e2e/  formal/
```

Test folders hold no `__init__.py`: a top-level `test` package shadows the standard library's own
`test` package. pytest runs with `--import-mode=importlib` instead, and lanes are paths
(`uv run pytest test/unit`), not markers. Details: [test-layout](references/test-layout.md).
Property tests use Hypothesis; their mechanics are in the `property-testing` skill.

## One app, three faces

Every app ships three things from one repository: an importable **library** (domain and ports, no
I/O at import), a **service** (an HTTP adapter whose OpenAPI document is committed and checked for
drift), and a typed **client** generated from that document. Details:
[three-faces](references/three-faces.md).

## Check

Run the gates in order from the package folder. Each must exit 0 with no warning in its output:

```sh
uv sync --locked
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest test/unit
node <this-skill-folder>/scripts/check-python.mjs . --json
```

Run each other test lane the change touches, and the audit from [pip-audit](references/pip-audit.md).

`check-python.mjs` exits 1 and names the rule for: a module, class or def with no docstring (a
non-empty string standing alone); `__all__`; anything but a docstring in a package `__init__.py`; `Any` or `cast` imported from `typing`; a
name-mangled `__name`; a `type: ignore` or `noqa` without a code or a `#` reason; `__init__.py` in a
test folder or a `tests/` folder; a Python file outside `src/` and `test/`, or none under `src/`; a missing `uv.lock`;
a `requires-python` that does not start at a bugfix line; and every `pyproject.toml` setting above
that is missing or weakened, mypy overrides included. Fix each finding at its cause. Before the first `uv lock`, `lockfile-missing`
is expected; it must be gone before the change is done.
