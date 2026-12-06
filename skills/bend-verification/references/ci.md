# Install Bend from a pinned archive and gate every pull request

## Rule

- Install Bend 2.0.40 from its release archive and check the committed SHA-256 before unpacking.
  Never use the `curl | sh` installer: it installs whatever version the served script names.
- Set `BEND_NO_TELEMETRY=1` on every `bend` command.
- Every pull request that touches the package runs `--check-only` on `PROOF.bend` (must exit 0). On
  every twin it must exit exactly 1, print `SOME PROOFS FAIL`, and name the law from the twin's
  `BUG.md`; each twin's laws must match the real ones.
- Nightly runs `--verdict` in place of `--check-only`, never both: `bend` refuses the pair ("--verdict
  takes no other option"). `--verdict` runs the same check, then checks again with a kernel proven in
  Lean 4.34.0, also pinned. It stays off until the CI spike below has run.
- Updating Bend is a hand-made pull request that changes the version and checksum together, after
  reading the changelog.

| Pin                   | Value                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Version               | 2.0.40                                                                                    |
| Archive               | `https://github.com/bendlang/bend/releases/download/v2.0.40/bend-2.0.40-linux-x64.tar.gz` |
| SHA-256               | `c9ff8d67bd903fb6ad9a26b43d8a62c01021de82a44d55ce4a3dcd4732113d6b`                        |
| Lean, for `--verdict` | 4.34.0, pinned the same way once the spike picks its archive                              |

`--check-only` exits 0 with `ALL PROOFS CHECK` on stdout, or 1 with `SOME PROOFS FAIL` and the
reason on stderr. It never runs `main`. A parse or type error also prints `SOME PROOFS FAIL`, so a twin
that fails proves nothing unless the reason names the law it breaks.

## Why

Bend 2 ships several versions a week and its checker is unproven, so a proof is only repeatable with
one exact binary. GitHub does not mark the release immutable, so the committed checksum is the pin.
Without `BEND_NO_TELEMETRY=1`, `bend` asks its website for the latest version once a day and prints a
notice on stderr, which the fail-on-any-warning rule turns into a red build.

## Not confirmed yet: the CI spike

Nobody has run this on GitHub's runners. Before any repository depends on it, one spike pull request
must: run the pinned archive in place from `$RUNNER_TEMP`, confirm both exit codes, confirm the
prebuilt binary runs on the runner's CPU (one report says it needed CPU features a build machine
lacked), time `--verdict` with Lean installed, and confirm that a failing proof's reason names the
law (read from the source, not seen). Until then `--verdict` stays off and a red Bend step means
"investigate", not "the law is false".

## Wrong

```yaml
- run: curl -fsSL "$BEND_INSTALLER_URL" | sh # the documented installer: unpinned, unchecked
- run: bend test/formal/PROOF.bend # runs main, prints update notices
- run: bend test/formal/broken/ReleaseGate/PROOF.bend --check-only && exit 1 || true # any failure, even a typo, counts as "rejected"
- run: bend test/formal/PROOF.bend --check-only --verdict # bend refuses the pair and exits 1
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
    - name: Every broken twin fails on the law its BUG.md names
      shell: bash
      run: |
        shopt -s nullglob
        twins=(test/formal/broken/*/)
        if [ "${#twins[@]}" -eq 0 ]; then
          echo "::error::no broken twin under test/formal/broken/"
          exit 1
        fi
        for twin in "${twins[@]}"; do
          diff <(grep -v '^import' test/formal/LAWS.bend) <(grep -v '^import' "${twin}LAWS.bend")
          law=$(sed -n 's/^law: *//p' "${twin}BUG.md" | head -n 1)
          if [ -z "$law" ]; then
            echo "::error::${twin}BUG.md has no 'law: <name>' line"
            exit 1
          fi
          status=0
          bend "${twin}PROOF.bend" --check-only 2> "$RUNNER_TEMP/twin.err" || status=$?
          if [ "$status" -ne 1 ] || ! grep -q 'SOME PROOFS FAIL' "$RUNNER_TEMP/twin.err" \
            || ! grep -qw -- "$law" "$RUNNER_TEMP/twin.err"; then
            cat "$RUNNER_TEMP/twin.err"
            echo "::error::${twin} did not fail on law ${law} (exit ${status})"
            exit 1
          fi
        done
```

The nightly workflow repeats the job once the spike has confirmed it, with Lean installed and the
proofs step changed to `bend test/formal/PROOF.bend --verdict`, without `--check-only`.
