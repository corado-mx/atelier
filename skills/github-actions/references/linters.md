# Lint before pushing, and settle linter conflicts in config

Run actionlint, zizmor and the skill's checker on `.github/` before every push. When two linters
disagree, turn the narrower rule off in its config file with a comment that says why and when to
turn it back on.

## Why

Each tool sees a different part, and a push is a slow, public way to find a typo.

| Tool                                                   | Catches                                                                                | Misses                                                                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `actionlint`                                           | Syntax, expression types, the `needs` graph, local action inputs, shellcheck on `run:` | Steps inside a composite action; syntax newer than its release; shellcheck findings when shellcheck is absent (it skips them silently) |
| `zizmor --strict-collection --pedantic .github/`       | Security audits on workflows and composite actions, offline with no token              | Four online audits (impostor commits, known-vulnerable actions, ref confusion, stale refs): add `--gh-token`                           |
| `node <this-skill-folder>/scripts/check-workflows.mjs` | Org rules: action owners, SHA pins, `permissions: {}`, checksums, the gate, image tags | Anything about runtime values                                                                                                          |
| `act`                                                  | The shell logic of one job                                                             | `concurrency`, `permissions`, `environment`, annotations, OIDC: it proves none of the rules                                            |

zizmor exits 11 to 14 by its highest finding and 3 when it collected nothing; `--strict-collection`
fails on a file it cannot parse. Install the linters from release binaries by checksum, like CI.

Only a GitHub run shows policy refusal, required checks, environment approval, OIDC and
concurrency. Say so, and ask for a draft pull request run.

An inline ignore hides the next real finding at that line; dropping a linter loses all of its
checks. A config entry is visible in one place and says when it ends.

## Wrong

```yaml
- uses: ./.github/actions/setup # zizmor: ignore[self-repository]
```

## Right

```yaml
# .github/zizmor.yml
rules:
  self-repository:
    # This audit asks for the `$/...` syntax for local actions, but actionlint 1.7.12
    # rejects it. Turn the audit back on when actionlint supports it.
    disable: true
```
