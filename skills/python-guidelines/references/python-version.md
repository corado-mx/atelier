# Apps run the newest bugfix line; libraries support both

Python has no LTS line. At any time two lines are in "bugfix" status and get installers about every
two months. After two years a line moves to "security" status: source-only fixes, no installers.

| Package kind                     | `requires-python`           | `.python-version` | CI runs tests on |
| -------------------------------- | --------------------------- | ----------------- | ---------------- |
| App or service                   | `>=` the newest bugfix line | that line         | that line        |
| Library or client others install | `>=` the older bugfix line  | the newest line   | both lines       |

Never a security line, never a pre-release. Move to a new line once it has a bugfix release (3.15.1,
not 3.15.0) and every locked package ships a wheel for it.

## Why

- A security line gets no installers, so CI and developers build Python from source or fall behind.
- A library that drops the older bugfix line breaks callers who have not moved yet.
- Without a wheel, uv builds the package from source on install: slower, and it runs build code.

## Wrong

```toml
[project]
requires-python = ">=3.12" # a security line in December 2026
```

## Right

```toml
[project]
requires-python = ">=3.15" # an app; a library writes ">=3.14" and tests on both lines
```

`check-python.mjs` reads the bugfix lines from `python-lines.json` in this folder. When a line
changes status, update that file from the release data, never from memory:

```sh
node -e "fetch('https://peps.python.org/api/release-cycle.json').then((r) => r.json()).then((d) => console.log(Object.keys(d).filter((k) => d[k].status === 'bugfix')))"
```

Pin the line with `uv python pin <line>`, which writes `.python-version`. Before moving to a new
line, run `uv sync --locked --python <line>`: the output must show no `Building` line, which means
every package arrived as a wheel.
