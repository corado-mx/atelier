# Clinic Design-Stage Quint Models

Formal state-machine models for clinic booking (`CLN-2.1`, `CLN-2.2`) and appointment reminders (`CLN-2.3`), checked with the pinned Quint package in `tools/quint/`.

## Running the suite

```bash
pnpm --dir tools/quint install --frozen-lockfile
bash tools/quint/fetch-evaluator.sh
bash apps/clinic/spec/models/check.sh
```

`check.sh` runs every green invariant with fixed seeds, confirms every witness observation is reachable, and verifies that every named red step violates its target invariant (or fails to reach its progress witness).

## `booking.qnt` — Partial Exclusion Constraint

Two receptionists concurrently check slot availability and confirm bookings, while confirmed appointments may be cancelled without deleting rows (`status = 'cancelled'`).

- **Database contract:** the active booking uniqueness rule relies on a partial exclusion constraint:
  ```sql
  EXCLUDE USING gist (doctor_id WITH =, slot WITH &&) WHERE (status <> 'cancelled')
  ```
- **Invariant:** `noDoubleBooking` uses independent endpoint comparisons (`a.slot.end <= b.slot.start or b.slot.end <= a.slot.start`) over non-cancelled rows rather than sharing `overlaps` with the guard.
- **Named red steps:**
  - `stepUnguarded` — check-then-insert with no exclusion constraint; violates `noDoubleBooking`.
  - `stepEqualityGuard` — exact-slot equality check instead of half-open interval overlap; violates `noDoubleBooking` on partially overlapping intervals.

## `reminders.qnt` — `ReminderChannel` Contract and Delivery Guarantees

Two concurrent dispatchers (`scheduler` and manual `clinic reminders:dispatch`) process transactional outbox rows across two separate database transactions:

1. **Claim transaction (`dispatchClaim`):** checks eligibility (`appointment-reminders` flag on, booked, not cancelled, consent active, scheduled for tomorrow, and `outbox.version == appointment.version`), commits `status = 'claimed'`, and **releases its transaction lock**. Because the claim commit releases the lock, cancellation, consent withdrawal, and rescheduling can all occur after a claim commits.
2. **Send transaction (`dispatchBeginSend` → `dispatchSend` → `markOutboxSent`):** re-locks the **appointment, consent, and outbox rows** (`FOR UPDATE`, modelled by `status = 'sending'`), re-checks eligibility and version, holds those row locks through the channel send, and commits `status = 'sent'` (or aborts cleanly via `dispatchAbortStaleClaim` if the appointment changed after claim).

### Feature-flag and versioning rules

- **Feature flag:** toggling the `appointment-reminders` flag is never blocked by row locks. A flag-off **does not recall an already-claimed send** (`noDisallowedReminder` asserts on `flagOnAtClaim`, the flag value read at claim). Turning the flag off leaves un-claimed outbox rows `pending` so they deliver after the flag is re-enabled; only cancellation or consent withdrawal transitions a row to `suppressed` (`suppressedOnlyWhenCancelledOrNoConsent`).
- **Redundant version safeguards:** rescheduling increments `appointment.version` and supersedes the pending outbox row, **and** `dispatchClaim` / `dispatchBeginSend` independently check `outbox.version == appointment.version`. Because those two safeguards are redundant, `stepNoVersionCheck` removes both so a stale outbox row can reach delivery and violate `deliveredMatchesCurrentVersion`.

### `ReminderChannel` contract

| Channel kind                                      | Model step              | Channel assumption                                                                                                         | Delivery guarantee | Behavior on crash between send and mark-sent                                                                                                                                 |
| ------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Idempotent channel (WhatsApp / email API w/ key)  | `step` (default)        | Channel persists every `idempotencyKey = (appointment_id, version)` for at least the retry/retention window of the outbox. | **Exactly-once**   | Send-tx lock releases and row returns to `pending`; retry sends the same `(appointment_id, version)` key and the channel deduplicates it.                                    |
| Non-idempotent fallback (plain SMTP / SMS vendor) | `stepClaimOnlyFallback` | Channel has no idempotency key support.                                                                                    | **At-most-once**   | Claim commits before send; send transaction re-locks appointment/consent/outbox rows and re-checks eligibility; crash moves the row to `failed_unconfirmed` (no auto-retry). |

### Named red steps

- `stepNoClaimRecheck` — omits claim-time eligibility/flag check; violates `noDisallowedReminder`.
- `stepFallbackNoSendRecheck` — claim-only fallback sends after claim commits without re-locking and re-checking eligibility in the send transaction; violates `noDisallowedReminder`.
- `stepNoIdempotencyKey` — retries after crash against a channel with no key deduplication; violates `exactlyOnce` (`atMostOnce`).
- `stepDropDelivery` — discards every delivery while still marking the row `sent`; violates `exactlyOnce` (`sentImpliesDeliveredOnce`).
- `stepNoVersionCheck` — removes both redundant safeguards (reschedule supersede and claim/send version check); violates `deliveredMatchesCurrentVersion`.
- `stepSuppressOnFlagOff` — suppresses pending rows when the feature flag is off; violates `suppressedOnlyWhenCancelledOrNoConsent`.
- `stepPermanentStopOnFlagOff` — dispatcher permanently stops claiming after ever seeing the flag off; fails to reach `flagReenabledDeliveredWitness`.
