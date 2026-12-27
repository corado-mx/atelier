#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../../.." && pwd)"
QUINT_BIN="${REPO_ROOT}/tools/quint/node_modules/.bin/quint"
FETCH_EVALUATOR="${REPO_ROOT}/tools/quint/fetch-evaluator.sh"
SAMPLES="${QUINT_SAMPLES:-5000}"

if [ ! -x "${QUINT_BIN}" ]; then
  echo "Quint is not installed. Run: pnpm --dir tools/quint install --frozen-lockfile" >&2
  exit 1
fi

bash "${FETCH_EVALUATOR}"

expect_violation() {
  local label="$1"
  shift
  local output
  if output="$("$@" 2>&1)"; then
    echo "FAIL: expected invariant violation for ${label}, but run succeeded" >&2
    echo "${output}" >&2
    exit 1
  fi
  if ! grep -q "Invariant violated" <<<"${output}"; then
    echo "FAIL: ${label} failed for a reason other than an invariant violation" >&2
    echo "${output}" >&2
    exit 1
  fi
  echo "[red ok] ${label}: invariant violated as expected"
}

expect_unobserved() {
  local label="$1"
  shift
  local output
  if output="$("$@" 2>&1)"; then
    echo "FAIL: expected observation to be unreachable for ${label}, but it was observed" >&2
    echo "${output}" >&2
    exit 1
  fi
  if ! grep -q "Observation not reached" <<<"${output}"; then
    echo "FAIL: ${label} failed for a reason other than an unreached observation" >&2
    echo "${output}" >&2
    exit 1
  fi
  echo "[red ok] ${label}: observation unreachable as expected"
}

BOOKING="${SCRIPT_DIR}/booking.qnt"
REMINDERS="${SCRIPT_DIR}/reminders.qnt"
REMINDER_INVARIANTS=(
  exactlyOnce
  noDisallowedReminder
  deliveredMatchesCurrentVersion
  suppressedOnlyWhenCancelledOrNoConsent
)

echo "== Typechecking models =="
"${QUINT_BIN}" typecheck "${BOOKING}"
"${QUINT_BIN}" typecheck "${REMINDERS}"

echo "== Green checks: booking.qnt (${SAMPLES} samples, fixed seeds) =="
"${QUINT_BIN}" run "${BOOKING}" \
  --invariant=noDoubleBooking --max-samples="${SAMPLES}" --max-steps=30 --seed=0x1 --verbosity=1
"${QUINT_BIN}" run "${BOOKING}" \
  --invariant=noDoubleBooking --observation=conflictOccurred --max-samples=2000 --max-steps=30 --seed=0x1 --verbosity=1
"${QUINT_BIN}" run "${BOOKING}" \
  --invariant=noDoubleBooking --observation=rebookedAfterCancel --max-samples=2000 --max-steps=30 --seed=0x1 --verbosity=1

echo "== Red checks: booking.qnt (expecting violations) =="
expect_violation "booking::stepUnguarded" \
  "${QUINT_BIN}" run "${BOOKING}" --step=stepUnguarded \
  --invariant=noDoubleBooking --max-samples=2000 --max-steps=30 --seed=0x1 --verbosity=1
expect_violation "booking::stepEqualityGuard" \
  "${QUINT_BIN}" run "${BOOKING}" --step=stepEqualityGuard \
  --invariant=noDoubleBooking --max-samples=2000 --max-steps=30 --seed=0x1 --verbosity=1

echo "== Green checks: reminders.qnt (${SAMPLES} samples, fixed seeds) =="
"${QUINT_BIN}" run "${REMINDERS}" \
  --invariants "${REMINDER_INVARIANTS[@]}" \
  --max-samples="${SAMPLES}" --max-steps=40 --seed=0x1 --verbosity=1
"${QUINT_BIN}" run "${REMINDERS}" \
  --step=stepClaimOnlyFallback \
  --invariants "${REMINDER_INVARIANTS[@]}" \
  --max-samples="${SAMPLES}" --max-steps=40 --seed=0x2 --verbosity=1

echo "== Progress witnesses: reminders.qnt =="
"${QUINT_BIN}" run "${REMINDERS}" \
  --invariants "${REMINDER_INVARIANTS[@]}" \
  --observation=eligibleDeliveredWitness --max-samples=3000 --max-steps=40 --seed=0x1 --verbosity=1
"${QUINT_BIN}" run "${REMINDERS}" \
  --invariants "${REMINDER_INVARIANTS[@]}" \
  --observation=crashRetryDeliveredWitness --max-samples=8000 --max-steps=40 --seed=0x1 --verbosity=1
"${QUINT_BIN}" run "${REMINDERS}" \
  --invariants "${REMINDER_INVARIANTS[@]}" \
  --observation=flagReenabledDeliveredWitness --max-samples=5000 --max-steps=40 --seed=0x1 --verbosity=1
"${QUINT_BIN}" run "${REMINDERS}" \
  --invariants "${REMINDER_INVARIANTS[@]}" \
  --observation=rescheduledDeliveredWitness --max-samples=5000 --max-steps=40 --seed=0x1 --verbosity=1

echo "== Red checks: reminders.qnt (expecting violations or unreachable witness) =="
expect_violation "reminders::stepNoClaimRecheck" \
  "${QUINT_BIN}" run "${REMINDERS}" --step=stepNoClaimRecheck \
  --invariant=noDisallowedReminder --max-samples=3000 --max-steps=40 --seed=0x1 --verbosity=1
expect_violation "reminders::stepFallbackNoSendRecheck" \
  "${QUINT_BIN}" run "${REMINDERS}" --step=stepFallbackNoSendRecheck \
  --invariant=noDisallowedReminder --max-samples=3000 --max-steps=40 --seed=0x1 --verbosity=1
expect_violation "reminders::stepNoIdempotencyKey" \
  "${QUINT_BIN}" run "${REMINDERS}" --step=stepNoIdempotencyKey \
  --invariant=exactlyOnce --max-samples=15000 --max-steps=50 --seed=0x1 --verbosity=1
expect_violation "reminders::stepDropDelivery" \
  "${QUINT_BIN}" run "${REMINDERS}" --step=stepDropDelivery \
  --invariant=exactlyOnce --max-samples=3000 --max-steps=40 --seed=0x1 --verbosity=1
expect_violation "reminders::stepNoVersionCheck" \
  "${QUINT_BIN}" run "${REMINDERS}" --step=stepNoVersionCheck \
  --invariant=deliveredMatchesCurrentVersion --max-samples=3000 --max-steps=40 --seed=0x1 --verbosity=1
expect_violation "reminders::stepSuppressOnFlagOff" \
  "${QUINT_BIN}" run "${REMINDERS}" --step=stepSuppressOnFlagOff \
  --invariant=suppressedOnlyWhenCancelledOrNoConsent --max-samples=3000 --max-steps=40 --seed=0x1 --verbosity=1
expect_unobserved "reminders::stepPermanentStopOnFlagOff" \
  "${QUINT_BIN}" run "${REMINDERS}" --step=stepPermanentStopOnFlagOff \
  --no-invariant --observation=flagReenabledDeliveredWitness --max-samples=2000 --max-steps=40 --seed=0x1 --verbosity=1

echo "All clinic Quint model checks passed."
