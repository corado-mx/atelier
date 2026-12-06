# Install Bend from a pinned archive and gate every pull request

## Rule

- Install Bend 2.0.40 from its release archive and check the committed SHA-256 before unpacking.
  Never use the `curl | sh` installer: it installs whatever version the served script names.
- Set `BEND_NO_TELEMETRY=1` on every `bend` command.
- Every pull request that touches the package runs `--check-only` on `PROOF.bend` (must exit 0) and on
  every twin (must exit 1), and compares each twin's laws with the real ones.
- Nightly adds `--verdict`, which checks again with a kernel proven in Lean 4.34.0, also pinned. It
  stays off until the CI spike below has run.
- Updating Bend is a hand-made pull request that changes the version and checksum together, after
  reading the changelog.

| Pin                   | Value                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Version               | 2.0.40                                                                                    |
| Archive               | `https://github.com/bendlang/bend/releases/download/v2.0.40/bend-2.0.40-linux-x64.tar.gz` |
| SHA-256               | `c9ff8d67bd903fb6ad9a26b43d8a62c01021de82a44d55ce4a3dcd4732113d6b`                        |
| Lean, for `--verdict` | 4.34.0, pinned the same way once the spike picks its archive                              |

`--check-only` exits 0 with `ALL PROOFS CHECK` on stdout, or 1 with `SOME PROOFS FAIL` and the
reason on stderr. It never runs `main`.

## Why

Bend 2 ships several versions a week and its checker is unproven, so a proof is only repeatable with
one exact binary. GitHub does not mark the release immutable, so the committed checksum is the pin.
Without `BEND_NO_TELEMETRY=1`, `bend` asks its website for the latest version once a day and prints a
notice on stderr, which the fail-on-any-warning rule turns into a red build.

## Not confirmed yet: the CI spike

Nobody has run this on GitHub's runners. Before any repository depends on it, one spike pull request
must: run the pinned archive in place from `$RUNNER_TEMP`, confirm both exit codes, confirm the
prebuilt binary runs on the runner's CPU (one report says it needed CPU features a build machine
lacked), and time `--verdict` with Lean installed. Until then `--verdict` stays off and a red Bend
step means "investigate", not "the law is false".

## Wrong

```yaml
- run: curl -fsSL "$BEND_INSTALLER_URL" | sh # the documented installer: unpinned, unchecked
- run: bend test/formal/PROOF.bend # runs main, prints update notices
```

## Right

```yaml
# .github/workflows/formal.yml (job), pull_request on paths: test/formal/**, src/**
formal:
  runs-on: ubuntu-latest
  permissions:
    contents: read
  env:
    BEND_VERSION: 2.0.40
    BEND_SHA256: c9ff8d67bd903fb6ad9a26b43d8a62c01021de82a44d55ce4a3dcd4732113d6b
    BEND_NO_TELEMETRY: '1'
  steps:
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with:
        persist-credentials: false
    - name: Install Bend from the pinned archive
      run: |
        curl --proto '=https' --tlsv1.2 -fsSL -o "$RUNNER_TEMP/bend.tgz" \
          "https://github.com/bendlang/bend/releases/download/v${BEND_VERSION}/bend-${BEND_VERSION}-linux-x64.tar.gz"
        echo "${BEND_SHA256}  $RUNNER_TEMP/bend.tgz" | sha256sum -c -
        tar -xzf "$RUNNER_TEMP/bend.tgz" -C "$RUNNER_TEMP"
        echo "$RUNNER_TEMP/bend/bin" >> "$GITHUB_PATH"
    - name: Proofs check
      run: bend test/formal/PROOF.bend --check-only
    - name: Every broken twin fails, with the real laws
      run: |
        for twin in test/formal/broken/*/; do
          diff <(grep -v '^import' test/formal/LAWS.bend) <(grep -v '^import' "${twin}LAWS.bend")
          if bend "${twin}PROOF.bend" --check-only; then
            echo "::error::${twin} passed; the check no longer rejects a broken model"
            exit 1
          fi
        done
```

The nightly workflow repeats the job with `--verdict` added to the proofs step, once the spike has
confirmed it.
