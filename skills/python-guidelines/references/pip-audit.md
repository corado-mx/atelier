# Audit the locked set with pip-audit, from a hashed export

The audit reads exactly what `uv.lock` installs: export it with hashes, then run pip-audit on the
export with `--strict`. Any advisory fails the gate.

## Why

- Auditing the live environment checks whatever happens to be installed, not the lockfile.
- `--require-hashes` and `--disable-pip` make pip-audit read the export as is, without resolving.
- `--strict` fails when a package cannot be audited, instead of skipping it.
- `uv audit` is a preview command.

## Wrong

```sh
uv run pip-audit                       # audits the environment, not the lockfile
uv audit                               # preview
uv run pip-audit --ignore-vuln GHSA-x  # no reason, no end date
```

## Right

```sh
uv export --locked --no-emit-project --format requirements.txt --output-file "$RUNNER_TEMP/requirements.txt"
uv run pip-audit --requirement "$RUNNER_TEMP/requirements.txt" --require-hashes --disable-pip --strict
```

Locally, write the export to a temp folder, never into the repository. Fix an advisory by moving to
the fixed version (see `dependencies`); a younger fix goes through the cooldown exception in
[dependency-cooldown](dependency-cooldown.md).
