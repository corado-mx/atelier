// Reminder outbox and dispatcher model for clinic appointments (COR-140, CLN-2.3).
//
// Models a transactional outbox written atomically with appointment booking and
// rescheduling, processed by two concurrent dispatchers ("scheduler" and manual
// "manual" `clinic reminders:dispatch`), across two distinct DB transactions:
//   Tx 1 (`dispatchClaim`): checks eligibility and commits `status = "claimed"`
//     (releasing its row lock so cancel/withdraw/reschedule may occur afterward).
//   Tx 2 (`dispatchBeginSend` -> `dispatchSend` -> `markOutboxSent`): re-locks
//     the appointment, consent, and outbox rows (`status = "sending"`), re-checks
//     eligibility and version, holds the lock through the send, and commits `"sent"`
//     (or aborts via `dispatchAbortStaleClaim` if the appointment changed).
//
// Feature-flag toggles can occur at any time; `flagOnAtClaim` records the flag
// observed at claim (a flag-off does not recall an already-claimed send).
//
// Green modes:
// - `step` (default, idempotent `ReminderChannel` contract): channel durably
//   deduplicates by `(apptId, version)`. Crashes release locks back to `"pending"`
//   for retry -> exactly-once delivery.
// - `stepClaimOnlyFallback` (non-idempotent channel fallback): durable claim
//   before send, send-tx re-lock/re-check, and crash -> `"failed_unconfirmed"`
//   without auto-retry -> at-most-once delivery.
//
// Named red steps:
// - `stepNoClaimRecheck`: omits claim-time eligibility/flag check -> fails `noDisallowedReminder`.
// - `stepFallbackNoSendRecheck`: fallback sends without send-tx re-lock/re-check -> fails `noDisallowedReminder`.
// - `stepNoIdempotencyKey`: retries without channel key dedupe -> fails `exactlyOnce` (`atMostOnce`).
// - `stepDropDelivery`: discards delivery and marks sent -> fails `exactlyOnce` (`sentImpliesDeliveredOnce`).
// - `stepNoVersionCheck`: drops both redundant safeguards (reschedule supersede and claim/send version check) ->
//   fails `deliveredMatchesCurrentVersion`.
// - `stepSuppressOnFlagOff`: suppresses pending rows when flag is off -> fails `suppressedOnlyWhenCancelledOrNoConsent`.
// - `stepPermanentStopOnFlagOff`: permanently stops claiming after flag is off -> fails to reach `flagReenabledDeliveredWitness`.
module reminders {
  type AppointmentId = str
  type DispatcherId = str
  type ReminderKey = { apptId: AppointmentId, version: int }
  type Appointment = {
    booked: bool,
    cancelled: bool,
    hasConsent: bool,
    date: int,
    version: int,
  }
  // status: "none" | "pending" | "claimed" | "sending" | "sent" | "suppressed" | "failed_unconfirmed"
  type OutboxRow = {
    status: str,
    version: int,
    claimedBy: DispatcherId,
  }
  // phase: "idle" | "claimed" | "sending" | "sent_unmarked"
  type DispatcherState = {
    phase: str,
    apptId: AppointmentId,
    version: int,
    flagOnAtClaim: bool,
  }
  type Delivery = {
    seq: int,
    apptId: AppointmentId,
    rowVersion: int,
    apptVersionAtSend: int,
    flagOnAtClaim: bool,
    bookedAtSend: bool,
    cancelledAtSend: bool,
    hasConsentAtSend: bool,
    dateAtSend: int,
  }

  pure val APPOINTMENTS: Set[AppointmentId] = Set("a1", "a2")
  pure val DISPATCHERS: Set[DispatcherId] = Set("scheduler", "manual")
  pure val TOMORROW: int = 1
  pure val NEXT_WEEK: int = 7
  pure val DATES: Set[int] = Set(TOMORROW, NEXT_WEEK)
  pure val MAX_VERSION: int = 3

  pure val EMPTY_APPT: Appointment = {
    booked: false,
    cancelled: false,
    hasConsent: false,
    date: 0,
    version: 0,
  }
  pure val EMPTY_OUTBOX: OutboxRow = {
    status: "none",
    version: 0,
    claimedBy: "",
  }
  pure val IDLE_DISPATCHER: DispatcherState = {
    phase: "idle",
    apptId: "",
    version: 0,
    flagOnAtClaim: false,
  }

  pure def isAppointmentEligible(appt: Appointment): bool =
    appt.booked
      and not(appt.cancelled)
      and appt.hasConsent
      and appt.date == TOMORROW

  pure def isEligible(flagOn: bool, appt: Appointment): bool =
    flagOn and isAppointmentEligible(appt)

  pure def isTerminalIneligible(appt: Appointment): bool =
    appt.booked and (appt.cancelled or not(appt.hasConsent))

  pure def deliveryCountFor(ds: Set[Delivery], id: AppointmentId, ver: int): int =
    ds.filter(d => d.apptId == id and d.rowVersion == ver).size()

  pure def pendingKeys(ob: AppointmentId -> OutboxRow): Set[ReminderKey] =
    APPOINTMENTS
      .filter(id => ob.get(id).status == "pending")
      .map(id => { apptId: id, version: ob.get(id).version })

  var featureFlagEnabled: bool
  var appts: AppointmentId -> Appointment
  var outbox: AppointmentId -> OutboxRow
  var dispatchers: DispatcherId -> DispatcherState
  var seenKeys: Set[ReminderKey]
  var dedupedRetries: int
  var deliveries: Set[Delivery]
  var nextSeq: int
  // Keys (apptId, version) that were observed in "pending" while featureFlagEnabled == false.
  var pendingWhileFlagOff: Set[ReminderKey]
  // Used only by red mutant `stepPermanentStopOnFlagOff`.
  var stoppedAfterFlagOff: bool

  action init = {
    nondet initialFlag = Set(true, false).oneOf()
    all {
      featureFlagEnabled' = initialFlag,
      appts' = APPOINTMENTS.mapBy(_ => EMPTY_APPT),
      outbox' = APPOINTMENTS.mapBy(_ => EMPTY_OUTBOX),
      dispatchers' = DISPATCHERS.mapBy(_ => IDLE_DISPATCHER),
      seenKeys' = Set(),
      dedupedRetries' = 0,
      deliveries' = Set(),
      nextSeq' = 1,
      pendingWhileFlagOff' = Set(),
      stoppedAfterFlagOff' = not(initialFlag),
    }
  }

  // Flag can toggle at any time (a row lock does not stop feature-flag changes).
  action toggleFeatureFlag: bool = {
    val nextFlag = not(featureFlagEnabled)
    all {
      featureFlagEnabled' = nextFlag,
      pendingWhileFlagOff' = if (not(nextFlag)) {
        pendingWhileFlagOff.union(pendingKeys(outbox))
      } else {
        pendingWhileFlagOff
      },
      stoppedAfterFlagOff' = (stoppedAfterFlagOff or not(nextFlag)),
      appts' = appts,
      outbox' = outbox,
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
    }
  }

  // Booking writes appointment v1 and its transactional outbox row atomically.
  action bookAppointment(id: AppointmentId, date: int, consent: bool): bool = {
    val appt = appts.get(id)
    val key: ReminderKey = { apptId: id, version: 1 }
    all {
      not(appt.booked),
      appts' = appts.set(id, {
        booked: true,
        cancelled: false,
        hasConsent: consent,
        date: date,
        version: 1,
      }),
      outbox' = outbox.set(id, { status: "pending", version: 1, claimedBy: "" }),
      pendingWhileFlagOff' = if (not(featureFlagEnabled)) {
        pendingWhileFlagOff.union(Set(key))
      } else {
        pendingWhileFlagOff
      },
      featureFlagEnabled' = featureFlagEnabled,
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Reschedule is allowed after `dispatchClaim` commits (`status == "claimed"`),
  // and waits only while the send transaction holds the row lock (`status == "sending"`).
  action rescheduleAppointment(id: AppointmentId, newDate: int): bool = {
    val appt = appts.get(id)
    val row = outbox.get(id)
    val nextVer = appt.version + 1
    val key: ReminderKey = { apptId: id, version: nextVer }
    all {
      appt.booked,
      not(appt.cancelled),
      appt.version < MAX_VERSION,
      row.status != "sending",
      appts' = appts.set(id, { ...appt, date: newDate, version: nextVer }),
      outbox' = outbox.set(id, { status: "pending", version: nextVer, claimedBy: "" }),
      pendingWhileFlagOff' = if (not(featureFlagEnabled)) {
        pendingWhileFlagOff.union(Set(key))
      } else {
        pendingWhileFlagOff
      },
      featureFlagEnabled' = featureFlagEnabled,
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant: reschedules appointment without superseding the outbox row.
  action rescheduleNoSupersede(id: AppointmentId, newDate: int): bool = {
    val appt = appts.get(id)
    val row = outbox.get(id)
    val nextVer = appt.version + 1
    all {
      appt.booked,
      not(appt.cancelled),
      appt.version < MAX_VERSION,
      row.status != "sending",
      appts' = appts.set(id, { ...appt, date: newDate, version: nextVer }),
      outbox' = outbox,
      featureFlagEnabled' = featureFlagEnabled,
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Allowed after `dispatchClaim` commits; blocked only while send tx holds the row lock.
  action cancelAppointment(id: AppointmentId): bool = {
    val appt = appts.get(id)
    val row = outbox.get(id)
    all {
      appt.booked,
      not(appt.cancelled),
      row.status != "sending",
      appts' = appts.set(id, { ...appt, cancelled: true }),
      outbox' = outbox,
      featureFlagEnabled' = featureFlagEnabled,
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Allowed after `dispatchClaim` commits; blocked only while send tx holds the row lock.
  action withdrawConsent(id: AppointmentId): bool = {
    val appt = appts.get(id)
    val row = outbox.get(id)
    all {
      appt.booked,
      appt.hasConsent,
      row.status != "sending",
      appts' = appts.set(id, { ...appt, hasConsent: false }),
      outbox' = outbox,
      featureFlagEnabled' = featureFlagEnabled,
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Tx 1 (guarded): checks eligibility & version, commits durable claim row
  // (`status = "claimed"`), and releases its DB transaction lock.
  action dispatchClaim(d: DispatcherId, id: AppointmentId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(id)
    val row = outbox.get(id)
    all {
      st.phase == "idle",
      row.status == "pending",
      row.version == appt.version,
      isEligible(featureFlagEnabled, appt),
      outbox' = outbox.set(id, { ...row, status: "claimed", claimedBy: d }),
      dispatchers' = dispatchers.set(d, {
        phase: "claimed",
        apptId: id,
        version: row.version,
        flagOnAtClaim: featureFlagEnabled,
      }),
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant (item 1 / prior): claims a pending row without checking eligibility or flag.
  action dispatchClaimNoRecheck(d: DispatcherId, id: AppointmentId): bool = {
    val st = dispatchers.get(d)
    val row = outbox.get(id)
    all {
      st.phase == "idle",
      row.status == "pending",
      outbox' = outbox.set(id, { ...row, status: "claimed", claimedBy: d }),
      dispatchers' = dispatchers.set(d, {
        phase: "claimed",
        apptId: id,
        version: row.version,
        flagOnAtClaim: featureFlagEnabled,
      }),
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant (item 2 / 4): claims without checking `row.version == appt.version`.
  action dispatchClaimNoVersionCheck(d: DispatcherId, id: AppointmentId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(id)
    val row = outbox.get(id)
    all {
      st.phase == "idle",
      row.status == "pending",
      isEligible(featureFlagEnabled, appt),
      outbox' = outbox.set(id, { ...row, status: "claimed", claimedBy: d }),
      dispatchers' = dispatchers.set(d, {
        phase: "claimed",
        apptId: id,
        version: row.version,
        flagOnAtClaim: featureFlagEnabled,
      }),
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant (item 3, Astra): permanently stops claiming once flag has ever been off.
  action dispatchClaimPermanentStop(d: DispatcherId, id: AppointmentId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(id)
    val row = outbox.get(id)
    all {
      not(stoppedAfterFlagOff),
      st.phase == "idle",
      row.status == "pending",
      row.version == appt.version,
      isEligible(featureFlagEnabled, appt),
      outbox' = outbox.set(id, { ...row, status: "claimed", claimedBy: d }),
      dispatchers' = dispatchers.set(d, {
        phase: "claimed",
        apptId: id,
        version: row.version,
        flagOnAtClaim: featureFlagEnabled,
      }),
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Tx 2a (guarded): re-locks appointment, consent, and outbox rows (`status = "sending"`),
  // re-checks eligibility and version, and holds the lock through `dispatchSend`.
  action dispatchBeginSend(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(st.apptId)
    val row = outbox.get(st.apptId)
    all {
      st.phase == "claimed",
      row.status == "claimed",
      row.claimedBy == d,
      row.version == st.version,
      row.version == appt.version,
      isAppointmentEligible(appt),
      outbox' = outbox.set(st.apptId, { ...row, status: "sending" }),
      dispatchers' = dispatchers.set(d, { ...st, phase: "sending" }),
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant (item 2 / 4): send tx re-locks and checks eligibility without checking version.
  action dispatchBeginSendNoVersionCheck(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(st.apptId)
    val row = outbox.get(st.apptId)
    all {
      st.phase == "claimed",
      row.status == "claimed",
      row.claimedBy == d,
      row.version == st.version,
      isAppointmentEligible(appt),
      outbox' = outbox.set(st.apptId, { ...row, status: "sending" }),
      dispatchers' = dispatchers.set(d, { ...st, phase: "sending" }),
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Tx 2a abort: if cancel, consent withdrawal, or reschedule landed after the claim
  // committed, abort the send cleanly without delivering.
  action dispatchAbortStaleClaim(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(st.apptId)
    val row = outbox.get(st.apptId)
    val stillOwnsRow = row.status == "claimed" and row.claimedBy == d and row.version == st.version
    val stale =
      not(stillOwnsRow)
        or row.version != appt.version
        or not(isAppointmentEligible(appt))
    all {
      st.phase == "claimed",
      stale,
      outbox' = if (stillOwnsRow) {
        if (isTerminalIneligible(appt)) {
          outbox.set(st.apptId, { ...row, status: "suppressed", claimedBy: "" })
        } else {
          outbox.set(st.apptId, { ...row, status: "pending", claimedBy: "" })
        }
      } else {
        outbox
      },
      dispatchers' = dispatchers.set(d, IDLE_DISPATCHER),
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Tx 2b (guarded, idempotent channel): sends while holding the appointment, consent,
  // and outbox row lock (`phase == "sending"`), deduplicating by `(apptId, version)`.
  action dispatchSend(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(st.apptId)
    val key: ReminderKey = { apptId: st.apptId, version: st.version }
    val event: Delivery = {
      seq: nextSeq,
      apptId: st.apptId,
      rowVersion: st.version,
      apptVersionAtSend: appt.version,
      flagOnAtClaim: st.flagOnAtClaim,
      bookedAtSend: appt.booked,
      cancelledAtSend: appt.cancelled,
      hasConsentAtSend: appt.hasConsent,
      dateAtSend: appt.date,
    }
    all {
      st.phase == "sending",
      dispatchers' = dispatchers.set(d, { ...st, phase: "sent_unmarked" }),
      outbox' = outbox,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
      if (seenKeys.contains(key)) {
        all {
          seenKeys' = seenKeys,
          dedupedRetries' = dedupedRetries + 1,
          deliveries' = deliveries,
          nextSeq' = nextSeq,
        }
      } else {
        all {
          seenKeys' = seenKeys.union(Set(key)),
          dedupedRetries' = dedupedRetries,
          deliveries' = deliveries.union(Set(event)),
          nextSeq' = nextSeq + 1,
        }
      },
    }
  }

  // Tx 2b (non-idempotent channel, guarded by send-tx lock): sends without key dedupe.
  action dispatchSendNoIdempotencyKey(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(st.apptId)
    val event: Delivery = {
      seq: nextSeq,
      apptId: st.apptId,
      rowVersion: st.version,
      apptVersionAtSend: appt.version,
      flagOnAtClaim: st.flagOnAtClaim,
      bookedAtSend: appt.booked,
      cancelledAtSend: appt.cancelled,
      hasConsentAtSend: appt.hasConsent,
      dateAtSend: appt.date,
    }
    all {
      st.phase == "sending",
      dispatchers' = dispatchers.set(d, { ...st, phase: "sent_unmarked" }),
      deliveries' = deliveries.union(Set(event)),
      nextSeq' = nextSeq + 1,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      outbox' = outbox,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant (item 1): fallback sends directly from committed claim WITHOUT
  // opening the send transaction to re-lock and re-check eligibility.
  action dispatchSendFallbackNoRecheck(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(st.apptId)
    val event: Delivery = {
      seq: nextSeq,
      apptId: st.apptId,
      rowVersion: st.version,
      apptVersionAtSend: appt.version,
      flagOnAtClaim: st.flagOnAtClaim,
      bookedAtSend: appt.booked,
      cancelledAtSend: appt.cancelled,
      hasConsentAtSend: appt.hasConsent,
      dateAtSend: appt.date,
    }
    all {
      st.phase == "claimed",
      dispatchers' = dispatchers.set(d, { ...st, phase: "sent_unmarked" }),
      deliveries' = deliveries.union(Set(event)),
      nextSeq' = nextSeq + 1,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      outbox' = outbox,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant (item 3): discards delivery and still marks sent_unmarked.
  action dispatchSendDrop(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    all {
      st.phase == "sending",
      dispatchers' = dispatchers.set(d, { ...st, phase: "sent_unmarked" }),
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      outbox' = outbox,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Suppress ONLY on cancel or consent withdrawal (flag off or non-tomorrow stays "pending").
  action dispatchSuppress(d: DispatcherId, id: AppointmentId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(id)
    val row = outbox.get(id)
    all {
      st.phase == "idle",
      row.status == "pending",
      isTerminalIneligible(appt),
      outbox' = outbox.set(id, { ...row, status: "suppressed", claimedBy: "" }),
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Red mutant (item 3): suppresses pending rows when the feature flag is off.
  action dispatchSuppressOnFlagOff(d: DispatcherId, id: AppointmentId): bool = {
    val st = dispatchers.get(d)
    val appt = appts.get(id)
    val row = outbox.get(id)
    all {
      st.phase == "idle",
      row.status == "pending",
      isTerminalIneligible(appt) or not(featureFlagEnabled),
      outbox' = outbox.set(id, { ...row, status: "suppressed", claimedBy: "" }),
      dispatchers' = dispatchers,
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Tx 2c: commits `status = "sent"` and releases the send-tx row lock.
  action markOutboxSent(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val row = outbox.get(st.apptId)
    all {
      st.phase == "sent_unmarked",
      outbox' = if (row.version == st.version and row.claimedBy == d) {
        outbox.set(st.apptId, { ...row, status: "sent", claimedBy: "" })
      } else {
        outbox
      },
      dispatchers' = dispatchers.set(d, IDLE_DISPATCHER),
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Crash under an idempotent channel: releases lock and returns the owned row to
  // "pending" so either dispatcher can retry safely.
  action dispatcherCrashRetryable(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val row = outbox.get(st.apptId)
    val ownsRow =
      row.version == st.version
        and row.claimedBy == d
        and (row.status == "claimed" or row.status == "sending")
    val key: ReminderKey = { apptId: st.apptId, version: row.version }
    all {
      st.phase == "claimed" or st.phase == "sending" or st.phase == "sent_unmarked",
      outbox' = if (ownsRow) {
        outbox.set(st.apptId, { ...row, status: "pending", claimedBy: "" })
      } else {
        outbox
      },
      pendingWhileFlagOff' = if (ownsRow and not(featureFlagEnabled)) {
        pendingWhileFlagOff.union(Set(key))
      } else {
        pendingWhileFlagOff
      },
      dispatchers' = dispatchers.set(d, IDLE_DISPATCHER),
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Crash under the non-idempotent fallback channel: releases lock and transitions
  // the owned row to "failed_unconfirmed" without auto-retry.
  action dispatcherCrashNoRetry(d: DispatcherId): bool = {
    val st = dispatchers.get(d)
    val row = outbox.get(st.apptId)
    val ownsRow =
      row.version == st.version
        and row.claimedBy == d
        and (row.status == "claimed" or row.status == "sending")
    all {
      st.phase == "claimed" or st.phase == "sending" or st.phase == "sent_unmarked",
      outbox' = if (ownsRow) {
        outbox.set(st.apptId, { ...row, status: "failed_unconfirmed", claimedBy: "" })
      } else {
        outbox
      },
      dispatchers' = dispatchers.set(d, IDLE_DISPATCHER),
      seenKeys' = seenKeys,
      dedupedRetries' = dedupedRetries,
      deliveries' = deliveries,
      nextSeq' = nextSeq,
      appts' = appts,
      featureFlagEnabled' = featureFlagEnabled,
      pendingWhileFlagOff' = pendingWhileFlagOff,
      stoppedAfterFlagOff' = stoppedAfterFlagOff,
    }
  }

  // Green default: idempotent channel with Tx 1 claim + Tx 2 row-locked send re-check.
  action step = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaim(d, id),
      dispatchBeginSend(d),
      dispatchAbortStaleClaim(d),
      dispatchSend(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashRetryable(d),
    }
  }

  // Green fallback for channels without idempotency keys: durable claim commit,
  // post-claim mutations allowed, send-tx re-lock/re-check, and no auto-retry on crash.
  action stepClaimOnlyFallback = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaim(d, id),
      dispatchBeginSend(d),
      dispatchAbortStaleClaim(d),
      dispatchSendNoIdempotencyKey(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashNoRetry(d),
    }
  }

  // Named red step: omits claim-time eligibility/flag check.
  action stepNoClaimRecheck = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaimNoRecheck(d, id),
      dispatchBeginSend(d),
      dispatchAbortStaleClaim(d),
      dispatchSend(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashRetryable(d),
    }
  }

  // Named red step (item 1): claim-only fallback sends without send-tx re-lock/re-check.
  action stepFallbackNoSendRecheck = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaim(d, id),
      dispatchSendFallbackNoRecheck(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashNoRetry(d),
    }
  }

  // Named red step: retries on crash without channel idempotency key deduplication.
  action stepNoIdempotencyKey = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaim(d, id),
      dispatchBeginSend(d),
      dispatchAbortStaleClaim(d),
      dispatchSendNoIdempotencyKey(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashRetryable(d),
    }
  }

  // Named red step: discards every delivery and still marks outbox row sent.
  action stepDropDelivery = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaim(d, id),
      dispatchBeginSend(d),
      dispatchAbortStaleClaim(d),
      dispatchSendDrop(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashRetryable(d),
    }
  }

  // Named red step: removes both redundant safeguards (supersede on reschedule
  // and version check on claim/send).
  action stepNoVersionCheck = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleNoSupersede(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaimNoVersionCheck(d, id),
      dispatchBeginSendNoVersionCheck(d),
      dispatchAbortStaleClaim(d),
      dispatchSend(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashRetryable(d),
    }
  }

  // Named red step (item 3): suppresses pending rows when the feature flag is off.
  action stepSuppressOnFlagOff = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaim(d, id),
      dispatchBeginSend(d),
      dispatchAbortStaleClaim(d),
      dispatchSend(d),
      dispatchSuppressOnFlagOff(d, id),
      markOutboxSent(d),
      dispatcherCrashRetryable(d),
    }
  }

  // Named red step (item 3): dispatcher permanently stops claiming after flag was ever off.
  action stepPermanentStopOnFlagOff = {
    nondet d = DISPATCHERS.oneOf()
    nondet id = APPOINTMENTS.oneOf()
    any {
      toggleFeatureFlag,
      {
        nondet date = DATES.oneOf()
        nondet consent = Set(true, false).oneOf()
        bookAppointment(id, date, consent)
      },
      {
        nondet newDate = DATES.oneOf()
        rescheduleAppointment(id, newDate)
      },
      cancelAppointment(id),
      withdrawConsent(id),
      dispatchClaimPermanentStop(d, id),
      dispatchBeginSend(d),
      dispatchAbortStaleClaim(d),
      dispatchSend(d),
      dispatchSuppress(d, id),
      markOutboxSent(d),
      dispatcherCrashRetryable(d),
    }
  }

  // At most one delivery per (appointment, version).
  val atMostOnce: bool =
    deliveries.forall(d => deliveryCountFor(deliveries, d.apptId, d.rowVersion) <= 1)

  // Every outbox row marked "sent" produced exactly one delivery for its (appointment, version).
  val sentImpliesDeliveredOnce: bool =
    APPOINTMENTS.forall(id => {
      val row = outbox.get(id)
      (row.status == "sent") implies (deliveryCountFor(deliveries, id, row.version) == 1)
    })

  // Exactly-once: at most once per (appointment, version) AND sent => exactly one delivery.
  val exactlyOnce: bool = atMostOnce and sentImpliesDeliveredOnce

  // Flag was on at claim, and real appointment state at send time is eligible.
  val noDisallowedReminder: bool =
    deliveries.forall(d =>
      d.flagOnAtClaim
        and d.bookedAtSend
        and not(d.cancelledAtSend)
        and d.hasConsentAtSend
        and d.dateAtSend == TOMORROW
    )

  // Every delivery matches the appointment's current version at send time.
  val deliveredMatchesCurrentVersion: bool =
    deliveries.forall(d => d.rowVersion == d.apptVersionAtSend)

  // Suppressed outbox rows are only caused by cancellation or withdrawn consent
  // (never by the feature flag being off or a non-tomorrow date).
  val suppressedOnlyWhenCancelledOrNoConsent: bool =
    APPOINTMENTS.forall(id =>
      (outbox.get(id).status == "suppressed")
        implies (appts.get(id).cancelled or not(appts.get(id).hasConsent))
    )

  // Progress witnesses confirming eligible appointments reach delivery under
  // normal dispatch, crash-and-retry, flag-off -> re-enable, and reschedule.
  val eligibleDeliveredWitness: bool =
    APPOINTMENTS.exists(id =>
      outbox.get(id).status == "sent"
        and deliveryCountFor(deliveries, id, outbox.get(id).version) == 1
    )

  val crashRetryDeliveredWitness: bool =
    dedupedRetries > 0 and eligibleDeliveredWitness

  // Per (appointment, version): the SAME key was pending while the flag was off
  // and was later delivered and marked "sent" after the flag was re-enabled.
  val flagReenabledDeliveredWitness: bool =
    APPOINTMENTS.exists(id => {
      val row = outbox.get(id)
      val key: ReminderKey = { apptId: id, version: row.version }
      pendingWhileFlagOff.contains(key)
        and row.status == "sent"
        and deliveryCountFor(deliveries, id, row.version) == 1
    })

  val rescheduledDeliveredWitness: bool =
    APPOINTMENTS.exists(id =>
      outbox.get(id).status == "sent"
        and outbox.get(id).version >= 2
        and deliveryCountFor(deliveries, id, outbox.get(id).version) == 1
    )
}
