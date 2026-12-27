// Booking race model for clinic appointments (COR-138, CLN-2.1, CLN-2.2).
//
// Models two receptionists reading free slots, confirming bookings, and
// cancelling confirmed appointments without deleting rows.
// - Default (`step` / `confirmGuarded`): atomic insert guarded by a partial
//   database exclusion constraint on active appointments:
//     EXCLUDE USING gist (doctor_id WITH =, slot WITH &&) WHERE (status <> 'cancelled')
//   Cancelled rows stay in `appointments` with `status == "cancelled"` and do
//   not block rebooking. `noDoubleBooking` holds using independent endpoint comparisons.
// - Named red steps:
//   - `stepUnguarded` (`confirmUnguarded`): check-then-insert with no exclusion constraint.
//   - `stepEqualityGuard` (`confirmEqualityGuard`): guard checks exact slot equality
//     instead of interval overlap, allowing partial overlaps like [540,570) and [555,585).
module booking {
  type Receptionist = str
  type Doctor = str
  type Slot = { start: int, end: int }
  // status: "confirmed" | "cancelled"
  type Appointment = { id: int, doctor: Doctor, slot: Slot, bookedBy: Receptionist, status: str }
  type RequestState = { phase: str, doctor: Doctor, slot: Slot }

  pure val RECEPTIONISTS: Set[Receptionist] = Set("r1", "r2")
  pure val DOCTORS: Set[Doctor] = Set("d1", "d2")

  // Half-open intervals [start, end) in minutes since midnight (America/Mexico_City).
  // 09:00-09:30, 09:15-09:45 (overlaps both), 09:30-10:00 (adjacent to 09:00-09:30).
  pure val SLOTS: Set[Slot] = Set(
    { start: 540, end: 570 },
    { start: 555, end: 585 },
    { start: 570, end: 600 }
  )

  pure val EMPTY_SLOT: Slot = { start: 0, end: 0 }
  pure val IDLE_STATE: RequestState = { phase: "idle", doctor: "", slot: EMPTY_SLOT }

  pure def overlaps(a: Slot, b: Slot): bool =
    a.start < b.end and b.start < a.end

  pure def hasActiveOverlap(appts: Set[Appointment], doc: Doctor, slot: Slot): bool =
    appts.exists(a => a.status != "cancelled" and a.doctor == doc and overlaps(a.slot, slot))

  // Mutant guard: checks exact slot equality instead of half-open interval overlap.
  pure def hasActiveExactSlot(appts: Set[Appointment], doc: Doctor, slot: Slot): bool =
    appts.exists(a => a.status != "cancelled" and a.doctor == doc and a.slot == slot)

  var appointments: Set[Appointment]
  var receptionists: Receptionist -> RequestState
  var nextId: int
  var conflicts: int

  action init = all {
    appointments' = Set(),
    receptionists' = RECEPTIONISTS.mapBy(_ => IDLE_STATE),
    nextId' = 1,
    conflicts' = 0,
  }

  // Phase 1: receptionist reads active appointments and observes the slot free.
  action checkSlot(r: Receptionist, doc: Doctor, slot: Slot): bool = {
    val st = receptionists.get(r)
    all {
      st.phase == "idle",
      not(hasActiveOverlap(appointments, doc, slot)),
      receptionists' = receptionists.set(r, { phase: "checked", doctor: doc, slot: slot }),
      appointments' = appointments,
      nextId' = nextId,
      conflicts' = conflicts,
    }
  }

  // Phase 2 (guarded): partial exclusion constraint on active appointments
  // (EXCLUDE ... WHERE status <> 'cancelled') checks overlap atomically with insert.
  action confirmGuarded(r: Receptionist): bool = {
    val st = receptionists.get(r)
    val created: Appointment = {
      id: nextId,
      doctor: st.doctor,
      slot: st.slot,
      bookedBy: r,
      status: "confirmed",
    }
    all {
      st.phase == "checked",
      if (not(hasActiveOverlap(appointments, st.doctor, st.slot))) {
        all {
          appointments' = appointments.union(Set(created)),
          receptionists' = receptionists.set(r, { phase: "confirmed", doctor: st.doctor, slot: st.slot }),
          nextId' = nextId + 1,
          conflicts' = conflicts,
        }
      } else {
        all {
          appointments' = appointments,
          receptionists' = receptionists.set(r, { phase: "conflict", doctor: st.doctor, slot: st.slot }),
          nextId' = nextId,
          conflicts' = conflicts + 1,
        }
      },
    }
  }

  // Phase 2 (red mutant): checks only exact slot equality, letting partial overlaps pass.
  action confirmEqualityGuard(r: Receptionist): bool = {
    val st = receptionists.get(r)
    val created: Appointment = {
      id: nextId,
      doctor: st.doctor,
      slot: st.slot,
      bookedBy: r,
      status: "confirmed",
    }
    all {
      st.phase == "checked",
      if (not(hasActiveExactSlot(appointments, st.doctor, st.slot))) {
        all {
          appointments' = appointments.union(Set(created)),
          receptionists' = receptionists.set(r, { phase: "confirmed", doctor: st.doctor, slot: st.slot }),
          nextId' = nextId + 1,
          conflicts' = conflicts,
        }
      } else {
        all {
          appointments' = appointments,
          receptionists' = receptionists.set(r, { phase: "conflict", doctor: st.doctor, slot: st.slot }),
          nextId' = nextId,
          conflicts' = conflicts + 1,
        }
      },
    }
  }

  // Phase 2 (red unguarded): check-then-insert without any database exclusion constraint.
  action confirmUnguarded(r: Receptionist): bool = {
    val st = receptionists.get(r)
    val created: Appointment = {
      id: nextId,
      doctor: st.doctor,
      slot: st.slot,
      bookedBy: r,
      status: "confirmed",
    }
    all {
      st.phase == "checked",
      appointments' = appointments.union(Set(created)),
      receptionists' = receptionists.set(r, { phase: "confirmed", doctor: st.doctor, slot: st.slot }),
      nextId' = nextId + 1,
      conflicts' = conflicts,
    }
  }

  // Cancel keeps the row with status "cancelled" (never deletes it), freeing the slot
  // under the partial exclusion constraint: EXCLUDE ... WHERE (status <> 'cancelled').
  action cancelAppointment: bool = {
    val active = appointments.filter(a => a.status == "confirmed")
    all {
      active.size() > 0,
      nondet target = active.oneOf()
      appointments' = appointments.exclude(Set(target)).union(Set({ ...target, status: "cancelled" })),
      receptionists' = receptionists,
      nextId' = nextId,
      conflicts' = conflicts,
    }
  }

  action reset(r: Receptionist): bool = {
    val st = receptionists.get(r)
    all {
      st.phase == "confirmed" or st.phase == "conflict",
      receptionists' = receptionists.set(r, IDLE_STATE),
      appointments' = appointments,
      nextId' = nextId,
      conflicts' = conflicts,
    }
  }

  // Guarded transition system (default).
  action step = {
    nondet r = RECEPTIONISTS.oneOf()
    any {
      {
        nondet doc = DOCTORS.oneOf()
        nondet slot = SLOTS.oneOf()
        checkSlot(r, doc, slot)
      },
      confirmGuarded(r),
      cancelAppointment,
      reset(r),
    }
  }

  // Named red step: check-then-insert with no exclusion constraint.
  action stepUnguarded = {
    nondet r = RECEPTIONISTS.oneOf()
    any {
      {
        nondet doc = DOCTORS.oneOf()
        nondet slot = SLOTS.oneOf()
        checkSlot(r, doc, slot)
      },
      confirmUnguarded(r),
      cancelAppointment,
      reset(r),
    }
  }

  // Named red step: exact slot equality guard misses partial interval overlaps.
  action stepEqualityGuard = {
    nondet r = RECEPTIONISTS.oneOf()
    any {
      {
        nondet doc = DOCTORS.oneOf()
        nondet slot = SLOTS.oneOf()
        checkSlot(r, doc, slot)
      },
      confirmEqualityGuard(r),
      cancelAppointment,
      reset(r),
    }
  }

  // Independent endpoint check restricted to active (non-cancelled) appointments.
  // Mirrors the partial database constraint:
  //   EXCLUDE USING gist (doctor_id WITH =, slot WITH &&) WHERE (status <> 'cancelled')
  val noDoubleBooking: bool =
    appointments.forall(a =>
      appointments.forall(b =>
        (a.id != b.id
          and a.status != "cancelled"
          and b.status != "cancelled"
          and a.doctor == b.doctor)
        implies (a.slot.end <= b.slot.start or b.slot.end <= a.slot.start)
      )
    )

  // Witness confirming the exclusion constraint triggers conflicts.
  val conflictOccurred: bool = conflicts > 0

  // Witness confirming a cancelled slot can be rebooked while keeping the cancelled row.
  val rebookedAfterCancel: bool =
    appointments.exists(cancelled =>
      cancelled.status == "cancelled"
        and appointments.exists(active =>
          active.status == "confirmed"
            and active.doctor == cancelled.doctor
            and active.slot == cancelled.slot
        )
    )
}
