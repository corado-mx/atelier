# agenda-core

Pure Rust domain library for clinic working hours, half-open time intervals `[start, end)`, free-slot calculation, booking conflict checks, an in-memory agenda (`book`, `cancel`, `move_appointment`), and a deterministic `Clock` port.

- **Edition / MSRV:** Rust 2024, `rust-version = "1.99"`, `publish = false`
- **Safety & purity:** `#![forbid(unsafe_code)]`, lints at `deny` (`pedantic`, `unwrap_used`, `expect_used`, `panic`, `indexing_slicing`, `arithmetic_side_effects`), no I/O, no async, no runtime dependencies
- **Time convention:** Wall-clock times are plain integers (`MinuteOfDay = u16`, `0..=1440`) in `America/Mexico_City` (fixed `UTC-6`, `-21_600` seconds, no daylight saving time since `2022-10-30`). Local date and weekday conversion (`Clock::now_mexico_city`) is supported from `2022-10-30T01:00:00-06:00` (`2022-10-30T07:00:00Z`, epoch `1_667_113_200`) through `9999-12-31T23:59:59-06:00` (`253_402_322_399`); earlier timestamps return `TimeError::BeforeFixedUtcOffset`.

## Pinned toolchain setup

Install Rust `1.99.0` (verifying `rustup-init` `1.29.4` by SHA-256 checksum) and Kani `0.69.0` (`--locked`) into an isolated prefix without touching system-wide toolchains:

```bash
export KANI_ROOT="${HOME}/.local/share/consultorio-dl/kani"
mkdir -p "${KANI_ROOT}/cargo" "${KANI_ROOT}/rustup" "${KANI_ROOT}/kani-home" "${KANI_ROOT}/tmp"
export CARGO_HOME="${KANI_ROOT}/cargo"
export RUSTUP_HOME="${KANI_ROOT}/rustup"
export KANI_HOME="${KANI_ROOT}/kani-home"
export TMPDIR="${KANI_ROOT}/tmp"
export PATH="${CARGO_HOME}/bin:${PATH}"

RUSTUP_VERSION="1.29.4"
RUSTUP_SHA256="dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13"
curl -fsSL \
  "https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/x86_64-unknown-linux-gnu/rustup-init" \
  -o "${KANI_ROOT}/tmp/rustup-init"
echo "${RUSTUP_SHA256}  ${KANI_ROOT}/tmp/rustup-init" | sha256sum -c -
chmod +x "${KANI_ROOT}/tmp/rustup-init"
"${KANI_ROOT}/tmp/rustup-init" -y --no-modify-path --default-toolchain 1.99.0 --component clippy,rustfmt
rm -f "${KANI_ROOT}/tmp/rustup-init"

cargo install --locked kani-verifier@0.69.0
cargo kani setup
```

For the design-stage Quint models under `apps/clinic/spec/models/`, install the pinned workspace tool in `tools/quint/` and pre-fetch the checksum-verified Rust evaluator (`v0.8.0`):

```bash
pnpm --dir tools/quint install --frozen-lockfile
bash tools/quint/fetch-evaluator.sh
```

## Checks

Run all crate checks (formatting, Clippy with `-D warnings`, unit/proptest suite, and all Kani proofs):

```bash
bash apps/clinic/crates/agenda-core/scripts/check.sh
# Or skip Kani for fast local iteration:
bash apps/clinic/crates/agenda-core/scripts/check.sh --skip-kani
```

To run the named booking conflict proof harness directly from `apps/clinic/crates/agenda-core`:

```bash
cargo kani --harness no_overlap
```

> Note: when running Cargo locally inside the monorepo before root `pnpm format:check`, either set `CARGO_TARGET_DIR="${KANI_ROOT}/target/agenda-core"` or run `cargo clean`, because the root `.prettierignore` does not ignore nested `target/` directories.

Run all Quint model green checks, witnesses, and red checks from the repository root:

```bash
bash apps/clinic/spec/models/check.sh
```

## Red verification commands

Every named red step in the Quint models must violate its target invariant (also automated in `apps/clinic/spec/models/check.sh`):

```bash
QUINT="./tools/quint/node_modules/.bin/quint"

# booking.qnt red steps (expect ❌ noDoubleBooking):
"${QUINT}" run apps/clinic/spec/models/booking.qnt \
  --step=stepUnguarded --invariant=noDoubleBooking --max-samples=2000 --max-steps=30 --seed=0x1
"${QUINT}" run apps/clinic/spec/models/booking.qnt \
  --step=stepEqualityGuard --invariant=noDoubleBooking --max-samples=2000 --max-steps=30 --seed=0x1

# reminders.qnt red steps (expect ❌ on the target invariant or unreachable witness):
"${QUINT}" run apps/clinic/spec/models/reminders.qnt \
  --step=stepNoClaimRecheck --invariant=noDisallowedReminder --max-samples=3000 --max-steps=40 --seed=0x1
"${QUINT}" run apps/clinic/spec/models/reminders.qnt \
  --step=stepFallbackNoSendRecheck --invariant=noDisallowedReminder --max-samples=3000 --max-steps=40 --seed=0x1
"${QUINT}" run apps/clinic/spec/models/reminders.qnt \
  --step=stepNoIdempotencyKey --invariant=exactlyOnce --max-samples=15000 --max-steps=50 --seed=0x1
"${QUINT}" run apps/clinic/spec/models/reminders.qnt \
  --step=stepDropDelivery --invariant=exactlyOnce --max-samples=3000 --max-steps=40 --seed=0x1
"${QUINT}" run apps/clinic/spec/models/reminders.qnt \
  --step=stepNoVersionCheck --invariant=deliveredMatchesCurrentVersion --max-samples=3000 --max-steps=40 --seed=0x1
"${QUINT}" run apps/clinic/spec/models/reminders.qnt \
  --step=stepSuppressOnFlagOff --invariant=suppressedOnlyWhenCancelledOrNoConsent --max-samples=3000 --max-steps=40 --seed=0x1
"${QUINT}" run apps/clinic/spec/models/reminders.qnt \
  --step=stepPermanentStopOnFlagOff --no-invariant --observation=flagReenabledDeliveredWitness --max-samples=2000 --max-steps=40 --seed=0x1
```

Running `quint verify` with the default Apalache backend (`0.62.4`) additionally requires a `java` runtime on `PATH`.
