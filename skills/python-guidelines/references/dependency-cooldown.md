# uv waits 3 days for new releases, and uv itself is pinned

`[tool.uv]` sets `exclude-newer = "3 days"`, so uv never resolves a file published in the last
three days, for direct and transitive packages alike. `required-version` names the uv version CI
installs.

## Why

- Most malicious or broken releases are found and pulled within days. The window keeps them out of
  `uv.lock` without anyone watching.
- The setting lives in `pyproject.toml`, so it also holds when Renovate or a person runs `uv lock`.
  Renovate's own `minimumReleaseAge: "3 days"` is set too, so the bot and uv agree.
- uv is pre-1.0: a minor release can change behavior or the lockfile. Pinning it makes every
  machine and CI resolve the same way.

## Wrong

```toml
[tool.uv]
exclude-newer = "2026-12-01T00:00:00Z" # a fixed date freezes every package forever
```

## Right

```toml
[tool.uv]
required-version = "==0.13.12" # the uv version CI installs; read it with uv --version
exclude-newer = "3 days"
prerelease = "disallow" # uv's default, if-necessary-or-explicit, lets a dependency pull in a pre-release
```

uv also accepts hours (`"72 hours"`), ISO 8601 durations (`"P3D"`) and longer windows.

## Installing uv in CI

The repo's setup action downloads the uv release archive from GitHub and checks it against a
committed SHA-256, the same way it installs pnpm. Only GitHub-owned actions are allowed, so no
third-party setup action installs uv. CI fails when `required-version` and the setup action's
version differ, as it does for pnpm; update the version and the digest together.

```sh
curl -fsSL "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-unknown-linux-gnu.tar.gz" -o "$archive"
echo "${UV_SHA256}  ${archive}" | sha256sum -c -
```

## Edge cases

| Case                                                                             | Do                                                                                                                              |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A security fix is younger than 3 days                                            | Add `exclude-newer-package = { <name> = false }` to `[tool.uv]` with a `#` reason, open a ticket to remove it, never auto-merge |
| Right after a release, uv says the newest version has no wheel for this platform | The window cut through that release's upload. Run again a few minutes later; never shorten the window                           |
