# pytest fails on warnings and imports tests with importlib

pytest reads `[tool.pytest]` (native TOML since pytest 9): warnings are errors, `strict` is on,
tests import with `--import-mode=importlib`, and `testpaths` is `test`.

## Why

| Setting                      | Why                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `filterwarnings = ["error"]` | A deprecation fails a test the day it appears, not the day the API is removed                  |
| `strict = true`              | Unknown markers, unknown config keys and passing `xfail` tests fail instead of passing quietly |
| `--import-mode=importlib`    | Test folders need no `__init__.py`, and pytest does not put test folders on `sys.path`         |
| `testpaths = ["test"]`       | The same folder TypeScript packages use; lanes are its subfolders                              |
| `pythonpath = ["test/src"]`  | Shared fakes and contract suites import as `<import_name>_testkit`                             |

## Wrong

```toml
[tool.pytest.ini_options]
testpaths = ["tests"]
addopts = "-ra"
```

## Right

```toml
[tool.pytest]
minversion = "9.0"
strict = true
testpaths = ["test"]
pythonpath = ["test/src"]
addopts = ["--import-mode=importlib"]
filterwarnings = ["error"]
```

Run one lane at a time by path: `uv run pytest test/unit`. A warning from a dependency you cannot
fix yet gets one narrow filter after `"error"`, with a `#` reason and a ticket:
`"ignore:<message start>:DeprecationWarning:<module>"`.
