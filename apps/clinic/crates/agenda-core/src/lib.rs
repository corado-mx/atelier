#![forbid(unsafe_code)]

//! Pure clinic agenda domain model: working hours, half-open time intervals,
//! free-slot generation, booking conflict checks, an in-memory agenda with
//! book/cancel/move operations, and a deterministic `America/Mexico_City` clock port.
//!
//! # Time convention and supported range
//!
//! All wall-clock times inside `agenda-core` are plain integers representing
//! local time in `America/Mexico_City`. Mexico eliminated daylight saving time
//! in October 2022, so fixed `UTC-6` (`MEXICO_CITY_UTC_OFFSET_SECONDS = -21_600`)
//! is valid from **`2022-10-30T01:00:00-06:00` (`2022-10-30T07:00:00Z`, epoch `1_667_113_200`)**
//! onward through **`9999-12-31T23:59:59-06:00` (epoch `253_402_322_399`)**.
//! Earlier timestamps are refused by local date/weekday conversions with
//! [`TimeError::BeforeFixedUtcOffset`].
//!
//! Instants from the [`Clock`] port are represented as whole UTC Unix epoch
//! seconds ([`EpochSeconds`], `i64`), keeping this crate free of runtime
//! dependencies, I/O, and async machinery.

use core::error::Error;
use core::fmt;

/// Fixed UTC offset for `America/Mexico_City` (UTC-6, no DST since 2022-10-30).
pub const MEXICO_CITY_UTC_OFFSET_SECONDS: i64 = -21_600;

/// Number of seconds in a civil day without DST transitions.
pub const SECONDS_PER_DAY: i64 = 86_400;

/// Equivalent positive shift (`SECONDS_PER_DAY + MEXICO_CITY_UTC_OFFSET_SECONDS = +18h`)
/// used to shift a reduced UTC second-of-day into `America/Mexico_City` without overflow.
const MEXICO_CITY_POSITIVE_SHIFT_SECONDS: i64 = 64_800;

/// Number of minutes in a civil day (`00:00` to `24:00`).
pub const MINUTES_PER_DAY: u16 = 1_440;

/// Earliest UTC Unix epoch second supported for fixed UTC-6 `America/Mexico_City`
/// civil date and weekday conversion: `2022-10-30T07:00:00Z` (`2022-10-30T01:00:00-06:00`).
pub const MIN_SUPPORTED_EPOCH_SECONDS: EpochSeconds = 1_667_113_200;

/// Latest UTC Unix epoch second supported for civil date conversion:
/// `9999-12-31T23:59:59-06:00` (`10000-01-01T05:59:59Z`).
pub const MAX_SUPPORTED_EPOCH_SECONDS: EpochSeconds = 253_402_322_399;

/// Whole seconds since the Unix epoch (`1970-01-01T00:00:00Z`).
pub type EpochSeconds = i64;

/// Minutes since `00:00` local `America/Mexico_City` time (`0..=1440`).
pub type MinuteOfDay = u16;

/// Positive duration in whole minutes.
pub type DurationMinutes = u16;

/// Identifier of an appointment stored in an [`Agenda`].
pub type AppointmentId = u64;

/// Day of the week in clinic scheduling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Weekday {
    /// Monday.
    Monday,
    /// Tuesday.
    Tuesday,
    /// Wednesday.
    Wednesday,
    /// Thursday.
    Thursday,
    /// Friday.
    Friday,
    /// Saturday.
    Saturday,
    /// Sunday.
    Sunday,
}

impl Weekday {
    /// All seven weekdays in Monday-to-Sunday order.
    pub const ALL: [Self; 7] = [
        Self::Monday,
        Self::Tuesday,
        Self::Wednesday,
        Self::Thursday,
        Self::Friday,
        Self::Saturday,
        Self::Sunday,
    ];

    const fn index(self) -> usize {
        match self {
            Self::Monday => 0,
            Self::Tuesday => 1,
            Self::Wednesday => 2,
            Self::Thursday => 3,
            Self::Friday => 4,
            Self::Saturday => 5,
            Self::Sunday => 6,
        }
    }

    const fn from_index(index: u8) -> Self {
        match index {
            0 => Self::Monday,
            1 => Self::Tuesday,
            2 => Self::Wednesday,
            3 => Self::Thursday,
            4 => Self::Friday,
            5 => Self::Saturday,
            _ => Self::Sunday,
        }
    }

    /// Number of days (`1..=7`) from `self` to the next occurrence of `target`.
    ///
    /// If `self == target`, returns `7` (next week's occurrence).
    #[must_use]
    pub const fn days_until_next(self, target: Self) -> u8 {
        let from = self.index();
        let to = target.index();
        if to > from {
            match to.checked_sub(from) {
                Some(1) => 1,
                Some(2) => 2,
                Some(3) => 3,
                Some(4) => 4,
                Some(5) => 5,
                _ => 6,
            }
        } else {
            match from.checked_sub(to) {
                Some(0) => 7,
                Some(1) => 6,
                Some(2) => 5,
                Some(3) => 4,
                Some(4) => 3,
                Some(5) => 2,
                _ => 1,
            }
        }
    }
}

/// Validation errors when constructing a [`TimeInterval`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum IntervalError {
    /// The interval is empty (`start == end`) or inverted (`start > end`).
    EmptyOrInverted {
        /// Start minute.
        start: MinuteOfDay,
        /// End minute.
        end: MinuteOfDay,
    },
    /// The exclusive end minute exceeds `MINUTES_PER_DAY` (1440).
    OutOfDayBounds {
        /// Invalid end minute.
        end: MinuteOfDay,
    },
}

impl fmt::Display for IntervalError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyOrInverted { start, end } => {
                write!(f, "interval [{start}, {end}) must satisfy start < end")
            }
            Self::OutOfDayBounds { end } => {
                write!(f, "interval end {end} exceeds {MINUTES_PER_DAY} minutes")
            }
        }
    }
}

impl Error for IntervalError {}

/// Half-open time interval `[start, end)` in minutes since local midnight
/// (`America/Mexico_City`).
///
/// Invariants guaranteed by construction: `start < end` and `end <= MINUTES_PER_DAY`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct TimeInterval {
    start: MinuteOfDay,
    end: MinuteOfDay,
}

impl TimeInterval {
    /// Constructs a validated half-open interval `[start, end)`.
    ///
    /// # Errors
    ///
    /// Returns [`IntervalError::OutOfDayBounds`] if `end > MINUTES_PER_DAY`, or
    /// [`IntervalError::EmptyOrInverted`] if `start >= end`.
    pub const fn new(start: MinuteOfDay, end: MinuteOfDay) -> Result<Self, IntervalError> {
        if end > MINUTES_PER_DAY {
            return Err(IntervalError::OutOfDayBounds { end });
        }
        if start >= end {
            return Err(IntervalError::EmptyOrInverted { start, end });
        }
        Ok(Self { start, end })
    }

    /// Inclusive start minute.
    #[must_use]
    pub const fn start(self) -> MinuteOfDay {
        self.start
    }

    /// Exclusive end minute.
    #[must_use]
    pub const fn end(self) -> MinuteOfDay {
        self.end
    }

    /// Length of the interval in minutes (`end - start`, always positive).
    #[must_use]
    pub const fn duration_minutes(self) -> DurationMinutes {
        self.end.saturating_sub(self.start)
    }

    /// Returns `true` when `inner` lies completely within `self`.
    #[must_use]
    pub const fn contains_interval(self, inner: Self) -> bool {
        self.start <= inner.start && inner.end <= self.end
    }
}

/// Validation errors when constructing [`DayHours`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ScheduleError {
    /// Open/close bounds do not form a valid half-open interval inside a day.
    InvalidWindow(IntervalError),
    /// Slot length must be strictly positive.
    ZeroSlotLength,
}

impl fmt::Display for ScheduleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidWindow(err) => write!(f, "invalid working hours window: {err}"),
            Self::ZeroSlotLength => write!(f, "slot length must be greater than zero"),
        }
    }
}

impl Error for ScheduleError {}

/// Working hours for a single weekday: `[open, close)` divided into fixed-length slots.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct DayHours {
    window: TimeInterval,
    slot_minutes: DurationMinutes,
}

impl DayHours {
    /// Creates validated working hours for a day.
    ///
    /// # Errors
    ///
    /// Returns [`ScheduleError::InvalidWindow`] if `[open, close)` is not a valid
    /// [`TimeInterval`], or [`ScheduleError::ZeroSlotLength`] if `slot_minutes == 0`.
    pub const fn new(
        open: MinuteOfDay,
        close: MinuteOfDay,
        slot_minutes: DurationMinutes,
    ) -> Result<Self, ScheduleError> {
        if slot_minutes == 0 {
            return Err(ScheduleError::ZeroSlotLength);
        }
        match TimeInterval::new(open, close) {
            Ok(window) => Ok(Self {
                window,
                slot_minutes,
            }),
            Err(err) => Err(ScheduleError::InvalidWindow(err)),
        }
    }

    /// Inclusive opening minute of day.
    #[must_use]
    pub const fn open(self) -> MinuteOfDay {
        self.window.start()
    }

    /// Exclusive closing minute of day.
    #[must_use]
    pub const fn close(self) -> MinuteOfDay {
        self.window.end()
    }

    /// Working window as a half-open [`TimeInterval`].
    #[must_use]
    pub const fn window(self) -> TimeInterval {
        self.window
    }

    /// Fixed appointment slot length in minutes.
    #[must_use]
    pub const fn slot_minutes(self) -> DurationMinutes {
        self.slot_minutes
    }
}

/// Working hours per weekday for a doctor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WeeklySchedule {
    days: [Option<DayHours>; 7],
}

impl WeeklySchedule {
    /// Builds a weekly schedule indexed from Monday (`0`) to Sunday (`6`).
    #[must_use]
    pub const fn new(days: [Option<DayHours>; 7]) -> Self {
        Self { days }
    }

    /// Example clinic doctor schedule: Monday to Friday, 09:00 to 14:00, in 30-minute slots.
    #[must_use]
    pub const fn example_doctor() -> Self {
        let weekday_hours = DayHours {
            window: TimeInterval {
                start: 540,
                end: 840,
            },
            slot_minutes: 30,
        };
        Self {
            days: [
                Some(weekday_hours),
                Some(weekday_hours),
                Some(weekday_hours),
                Some(weekday_hours),
                Some(weekday_hours),
                None,
                None,
            ],
        }
    }

    /// Returns the configured working hours for `weekday`, or `None` if closed.
    #[must_use]
    pub fn for_weekday(&self, weekday: Weekday) -> Option<DayHours> {
        self.days.get(weekday.index()).copied().flatten()
    }
}

/// Typed refusal returned by [`can_book`] when a candidate cannot be scheduled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum BookingRefusal {
    /// Candidate starts before opening or ends after closing.
    OutsideWorkingHours {
        /// Doctor's configured working window.
        window: TimeInterval,
        /// Candidate interval that fell outside the window.
        candidate: TimeInterval,
    },
    /// Candidate is not aligned to the slot grid or has the wrong duration.
    NotOnSlotGrid {
        /// Doctor's configured working hours and slot length.
        day_hours: DayHours,
        /// Candidate interval that was off-grid or had the wrong length.
        candidate: TimeInterval,
    },
    /// Candidate overlaps an existing appointment.
    OverlapsExisting {
        /// Existing appointment that conflicts with the candidate.
        existing: TimeInterval,
        /// Candidate interval that was refused.
        candidate: TimeInterval,
    },
}

impl fmt::Display for BookingRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OutsideWorkingHours { window, candidate } => write!(
                f,
                "candidate [{}, {}) lies outside working hours [{}, {})",
                candidate.start(),
                candidate.end(),
                window.start(),
                window.end(),
            ),
            Self::NotOnSlotGrid {
                day_hours,
                candidate,
            } => write!(
                f,
                "candidate [{}, {}) is not on the {}-minute grid starting at {}",
                candidate.start(),
                candidate.end(),
                day_hours.slot_minutes(),
                day_hours.open(),
            ),
            Self::OverlapsExisting {
                existing,
                candidate,
            } => write!(
                f,
                "candidate [{}, {}) overlaps existing appointment [{}, {})",
                candidate.start(),
                candidate.end(),
                existing.start(),
                existing.end(),
            ),
        }
    }
}

impl Error for BookingRefusal {}

/// Returns `true` when two half-open intervals `[a.start, a.end)` and
/// `[b.start, b.end)` share at least one instant.
///
/// Adjacent intervals (`a.end() == b.start()` or `b.end() == a.start()`) do not overlap.
#[must_use]
pub const fn overlaps(a: TimeInterval, b: TimeInterval) -> bool {
    a.start() < b.end() && b.start() < a.end()
}

/// Checks whether `candidate` can be booked inside `day_hours` alongside `existing` appointments.
///
/// # Errors
///
/// Returns:
/// - [`BookingRefusal::OutsideWorkingHours`] when `candidate` is not contained in `day_hours.window()`,
/// - [`BookingRefusal::NotOnSlotGrid`] when `candidate` is off-grid or its duration differs from `day_hours.slot_minutes()`,
/// - [`BookingRefusal::OverlapsExisting`] when `candidate` overlaps any interval in `existing`.
pub fn can_book(
    day_hours: DayHours,
    existing: &[TimeInterval],
    candidate: TimeInterval,
) -> Result<(), BookingRefusal> {
    if !day_hours.window().contains_interval(candidate) {
        return Err(BookingRefusal::OutsideWorkingHours {
            window: day_hours.window(),
            candidate,
        });
    }
    let offset = candidate.start().checked_sub(day_hours.open());
    let on_grid = offset.is_some_and(|off| off.checked_rem(day_hours.slot_minutes()) == Some(0));
    if !on_grid || candidate.duration_minutes() != day_hours.slot_minutes() {
        return Err(BookingRefusal::NotOnSlotGrid {
            day_hours,
            candidate,
        });
    }
    for &appointment in existing {
        if overlaps(appointment, candidate) {
            return Err(BookingRefusal::OverlapsExisting {
                existing: appointment,
                candidate,
            });
        }
    }
    Ok(())
}

/// Zero-allocation iterator over bookable free slots for a working day.
#[derive(Debug, Clone)]
pub struct FreeSlotsIter<'a> {
    day_hours: DayHours,
    cursor: MinuteOfDay,
    existing: &'a [TimeInterval],
}

impl Iterator for FreeSlotsIter<'_> {
    type Item = TimeInterval;

    fn next(&mut self) -> Option<Self::Item> {
        let step = self.day_hours.slot_minutes();
        let close = self.day_hours.close();
        while let Some(end) = self.cursor.checked_add(step) {
            if end > close {
                return None;
            }
            let start = self.cursor;
            self.cursor = end;
            if let Ok(slot) = TimeInterval::new(start, end)
                && can_book(self.day_hours, self.existing, slot).is_ok()
            {
                return Some(slot);
            }
        }
        None
    }
}

/// Returns a lazy iterator over offered free slots for a working day given
/// `existing` appointments.
#[must_use]
pub const fn free_slots_iter(day_hours: DayHours, existing: &[TimeInterval]) -> FreeSlotsIter<'_> {
    FreeSlotsIter {
        day_hours,
        cursor: day_hours.open(),
        existing,
    }
}

/// Returns the offered free slots for a working day given `existing` appointments.
#[must_use]
pub fn free_slots(day_hours: DayHours, existing: &[TimeInterval]) -> Vec<TimeInterval> {
    free_slots_iter(day_hours, existing).collect()
}

/// Returns the offered free slots for `weekday` under `schedule`, or an empty
/// vector when the doctor does not work that day.
#[must_use]
pub fn free_slots_for_weekday(
    schedule: &WeeklySchedule,
    weekday: Weekday,
    existing: &[TimeInterval],
) -> Vec<TimeInterval> {
    schedule
        .for_weekday(weekday)
        .map_or_else(Vec::new, |hours| free_slots(hours, existing))
}

/// Status of an appointment in [`Agenda`]. Cancelled appointments stay recorded
/// with their reason and are never deleted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AppointmentStatus {
    /// Active booking occupying its slot.
    Confirmed,
    /// Cancelled booking; its slot is freed while the record remains.
    Cancelled,
}

/// A weekday paired with a half-open time interval.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ScheduledSlot {
    /// Scheduled weekday.
    pub day: Weekday,
    /// Scheduled half-open time interval.
    pub interval: TimeInterval,
}

/// Appointment record stored in [`Agenda`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Appointment {
    /// Unique identifier within the agenda.
    pub id: AppointmentId,
    /// Scheduled weekday and interval.
    pub slot: ScheduledSlot,
    /// Current booking status.
    pub status: AppointmentStatus,
    /// Reason recorded when the appointment was cancelled.
    pub cancel_reason: Option<String>,
}

/// Errors returned by [`Agenda`] mutations.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AgendaError {
    /// The doctor does not work on the requested weekday.
    ClosedDay {
        /// Closed weekday.
        day: Weekday,
    },
    /// The slot failed booking validation (`OutsideWorkingHours`, `NotOnSlotGrid`, or `OverlapsExisting`).
    Refused(BookingRefusal),
    /// No appointment with this ID exists.
    NotFound(AppointmentId),
    /// The appointment was already cancelled and cannot be cancelled or moved again.
    AlreadyCancelled(AppointmentId),
    /// Cancellation requires a non-empty reason.
    EmptyCancelReason,
    /// Appointment ID counter overflowed `u64::MAX`.
    IdExhausted,
}

impl fmt::Display for AgendaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ClosedDay { day } => write!(f, "doctor does not work on {day:?}"),
            Self::Refused(err) => write!(f, "{err}"),
            Self::NotFound(id) => write!(f, "appointment {id} not found"),
            Self::AlreadyCancelled(id) => write!(f, "appointment {id} is already cancelled"),
            Self::EmptyCancelReason => write!(f, "cancellation reason must not be empty"),
            Self::IdExhausted => write!(f, "appointment id space exhausted"),
        }
    }
}

impl Error for AgendaError {}

/// Pure in-memory weekly agenda supporting book, cancel (without deletion),
/// and move operations while preserving slot availability invariants (CLN-2.2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Agenda {
    schedule: WeeklySchedule,
    appointments: Vec<Appointment>,
    next_id: AppointmentId,
}

impl Agenda {
    /// Creates an empty agenda for `schedule`.
    #[must_use]
    pub const fn new(schedule: WeeklySchedule) -> Self {
        Self {
            schedule,
            appointments: Vec::new(),
            next_id: 1,
        }
    }

    /// Returns all appointments, including cancelled ones.
    #[must_use]
    pub fn appointments(&self) -> &[Appointment] {
        &self.appointments
    }

    /// Returns all active (non-cancelled) intervals booked on `day`.
    #[must_use]
    pub fn active_intervals(&self, day: Weekday) -> Vec<TimeInterval> {
        self.appointments
            .iter()
            .filter(|appt| appt.status == AppointmentStatus::Confirmed && appt.slot.day == day)
            .map(|appt| appt.slot.interval)
            .collect()
    }

    /// Returns all currently free bookable slots on `day`.
    #[must_use]
    pub fn free_slots(&self, day: Weekday) -> Vec<TimeInterval> {
        let active = self.active_intervals(day);
        free_slots_for_weekday(&self.schedule, day, &active)
    }

    /// Books a new confirmed appointment on `day` at `interval`.
    ///
    /// # Errors
    ///
    /// Returns [`AgendaError::ClosedDay`], [`AgendaError::Refused`], or [`AgendaError::IdExhausted`].
    pub fn book(
        &mut self,
        day: Weekday,
        interval: TimeInterval,
    ) -> Result<AppointmentId, AgendaError> {
        let hours = self
            .schedule
            .for_weekday(day)
            .ok_or(AgendaError::ClosedDay { day })?;
        let active = self.active_intervals(day);
        can_book(hours, &active, interval).map_err(AgendaError::Refused)?;

        let id = self.next_id;
        self.next_id = self
            .next_id
            .checked_add(1)
            .ok_or(AgendaError::IdExhausted)?;
        self.appointments.push(Appointment {
            id,
            slot: ScheduledSlot { day, interval },
            status: AppointmentStatus::Confirmed,
            cancel_reason: None,
        });
        Ok(id)
    }

    /// Cancels an active appointment with a required reason, keeping the record in place.
    ///
    /// # Errors
    ///
    /// Returns [`AgendaError::EmptyCancelReason`], [`AgendaError::NotFound`], or
    /// [`AgendaError::AlreadyCancelled`].
    pub fn cancel(
        &mut self,
        id: AppointmentId,
        reason: impl Into<String>,
    ) -> Result<(), AgendaError> {
        let reason = reason.into();
        if reason.trim().is_empty() {
            return Err(AgendaError::EmptyCancelReason);
        }
        let appt = self
            .appointments
            .iter_mut()
            .find(|entry| entry.id == id)
            .ok_or(AgendaError::NotFound(id))?;
        if appt.status == AppointmentStatus::Cancelled {
            return Err(AgendaError::AlreadyCancelled(id));
        }
        appt.status = AppointmentStatus::Cancelled;
        appt.cancel_reason = Some(reason);
        Ok(())
    }

    /// Moves an active appointment to `(target_day, target_interval)`, freeing its
    /// previous slot atomically if the destination is valid.
    ///
    /// # Errors
    ///
    /// Returns [`AgendaError::NotFound`], [`AgendaError::AlreadyCancelled`],
    /// [`AgendaError::ClosedDay`], or [`AgendaError::Refused`].
    pub fn move_appointment(
        &mut self,
        id: AppointmentId,
        target_day: Weekday,
        target_interval: TimeInterval,
    ) -> Result<(), AgendaError> {
        let existing_status = self
            .appointments
            .iter()
            .find(|entry| entry.id == id)
            .map(|entry| entry.status)
            .ok_or(AgendaError::NotFound(id))?;
        if existing_status == AppointmentStatus::Cancelled {
            return Err(AgendaError::AlreadyCancelled(id));
        }

        let target_hours = self
            .schedule
            .for_weekday(target_day)
            .ok_or(AgendaError::ClosedDay { day: target_day })?;
        let other_active: Vec<TimeInterval> = self
            .appointments
            .iter()
            .filter(|entry| {
                entry.id != id
                    && entry.status == AppointmentStatus::Confirmed
                    && entry.slot.day == target_day
            })
            .map(|entry| entry.slot.interval)
            .collect();
        can_book(target_hours, &other_active, target_interval).map_err(AgendaError::Refused)?;

        let appt = self
            .appointments
            .iter_mut()
            .find(|entry| entry.id == id)
            .ok_or(AgendaError::NotFound(id))?;
        appt.slot = ScheduledSlot {
            day: target_day,
            interval: target_interval,
        };
        Ok(())
    }
}

/// Civil calendar date in `America/Mexico_City`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct LocalDate {
    year: u16,
    month: u8,
    day: u8,
}

impl LocalDate {
    /// Constructs a validated proleptic Gregorian calendar date.
    ///
    /// # Errors
    ///
    /// Returns `None` if `month` is outside `1..=12` or `day` is outside `1..=days_in_month(year, month)`.
    #[must_use]
    pub const fn new(year: u16, month: u8, day: u8) -> Option<Self> {
        if month < 1 || month > 12 {
            return None;
        }
        let max_day = days_in_month(year, month);
        if day < 1 || day > max_day {
            return None;
        }
        Some(Self { year, month, day })
    }

    /// Calendar year (e.g. `2026`).
    #[must_use]
    pub const fn year(self) -> u16 {
        self.year
    }

    /// Calendar month (`1..=12`).
    #[must_use]
    pub const fn month(self) -> u8 {
        self.month
    }

    /// Day of month (`1..=31`).
    #[must_use]
    pub const fn day(self) -> u8 {
        self.day
    }

    /// Returns the following calendar date, or `None` after `9999-12-31`.
    #[must_use]
    pub const fn tomorrow(self) -> Option<Self> {
        self.add_days(1)
    }

    /// Advances the date by `delta` days (`0..=7`), returning `None` if year exceeds `9999`.
    #[must_use]
    pub const fn add_days(self, delta: u8) -> Option<Self> {
        let mut year = self.year;
        let mut month = self.month;
        let mut day = self.day;
        let mut remaining = delta;
        while remaining > 0 {
            let max_day = days_in_month(year, month);
            if day < max_day {
                let Some(next_day) = day.checked_add(1) else {
                    return None;
                };
                day = next_day;
            } else {
                day = 1;
                if month < 12 {
                    let Some(next_month) = month.checked_add(1) else {
                        return None;
                    };
                    month = next_month;
                } else {
                    month = 1;
                    if year >= 9_999 {
                        return None;
                    }
                    let Some(next_year) = year.checked_add(1) else {
                        return None;
                    };
                    year = next_year;
                }
            }
            let Some(next_rem) = remaining.checked_sub(1) else {
                return None;
            };
            remaining = next_rem;
        }
        Some(Self { year, month, day })
    }
}

/// Local date, weekday, and minute of day in `America/Mexico_City`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct MexicoCityDateTime {
    /// Local calendar date (`2022-10-30` to `9999-12-31`).
    pub date: LocalDate,
    /// Local weekday.
    pub weekday: Weekday,
    /// Local minute of day (`0..1440`).
    pub minute_of_day: MinuteOfDay,
}

impl MexicoCityDateTime {
    /// Returns the date of the next occurrence of `target` weekday (strictly after `self.date`).
    #[must_use]
    pub const fn next_weekday_date(self, target: Weekday) -> Option<LocalDate> {
        self.date.add_days(self.weekday.days_until_next(target))
    }
}

/// Errors returned when converting a UTC epoch timestamp to `America/Mexico_City` date/weekday.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TimeError {
    /// Timestamp precedes `2022-10-30T01:00:00-06:00` (`MIN_SUPPORTED_EPOCH_SECONDS`),
    /// before Mexico City switched permanently to fixed UTC-6.
    BeforeFixedUtcOffset {
        /// Unsupported UTC epoch timestamp.
        epoch_seconds: EpochSeconds,
    },
    /// Timestamp exceeds `9999-12-31T23:59:59-06:00` (`MAX_SUPPORTED_EPOCH_SECONDS`).
    AfterSupportedRange {
        /// Unsupported UTC epoch timestamp.
        epoch_seconds: EpochSeconds,
    },
}

impl fmt::Display for TimeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BeforeFixedUtcOffset { epoch_seconds } => write!(
                f,
                "epoch {epoch_seconds} precedes fixed UTC-6 support start ({MIN_SUPPORTED_EPOCH_SECONDS}, 2022-10-30T01:00:00-06:00)"
            ),
            Self::AfterSupportedRange { epoch_seconds } => write!(
                f,
                "epoch {epoch_seconds} exceeds supported range ({MAX_SUPPORTED_EPOCH_SECONDS}, 9999-12-31)"
            ),
        }
    }
}

impl Error for TimeError {}

/// Returns whether `year` is a leap year in the proleptic Gregorian calendar.
#[must_use]
pub const fn is_leap_year(year: u16) -> bool {
    let div4 = matches!(year.checked_rem(4), Some(0));
    let div100 = matches!(year.checked_rem(100), Some(0));
    let div400 = matches!(year.checked_rem(400), Some(0));
    (div4 && !div100) || div400
}

/// Number of calendar days in `(year, month)`.
#[must_use]
pub const fn days_in_month(year: u16, month: u8) -> u8 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

/// Converts whole days since `1970-01-01` (`0..=2_932_896`, covering `1970-01-01..=9999-12-31`)
/// into a proleptic Gregorian [`LocalDate`] using Howard Hinnant's civil-from-days algorithm
/// in `u32` arithmetic.
fn civil_from_days(days_since_epoch: u32) -> Option<LocalDate> {
    let z = days_since_epoch.checked_add(719_468)?;
    let era = z.checked_div(146_097)?;
    let doe = z.checked_rem(146_097)?;
    let yoe = doe
        .checked_sub(doe.checked_div(1_460)?)?
        .checked_add(doe.checked_div(36_524)?)?
        .checked_sub(doe.checked_div(146_096)?)?
        .checked_div(365)?;
    let y = yoe.checked_add(era.checked_mul(400)?)?;
    let yoe_days = yoe
        .checked_mul(365)?
        .checked_add(yoe.checked_div(4)?)?
        .checked_sub(yoe.checked_div(100)?)?;
    let doy = doe.checked_sub(yoe_days)?;
    let mp = doy.checked_mul(5)?.checked_add(2)?.checked_div(153)?;
    let d_u32 = doy
        .checked_sub(mp.checked_mul(153)?.checked_add(2)?.checked_div(5)?)?
        .checked_add(1)?;
    let m_u32 = if mp < 10 {
        mp.checked_add(3)?
    } else {
        mp.checked_sub(9)?
    };
    let year_u32 = if m_u32 <= 2 { y.checked_add(1)? } else { y };

    let year = u16::try_from(year_u32).ok()?;
    let month = u8::try_from(m_u32).ok()?;
    let day = u8::try_from(d_u32).ok()?;
    LocalDate::new(year, month, day)
}

/// Converts a UTC Unix epoch timestamp (seconds) into the local minute of day
/// (`0..1440`) under fixed UTC-6 (`America/Mexico_City`).
///
/// Reduces modulo `SECONDS_PER_DAY` *before* applying the UTC-6 offset so extreme
/// `i64` values (including `i64::MIN` and `i64::MAX`) never saturate or overflow.
#[must_use]
pub fn epoch_seconds_to_mexico_city_minute(epoch_seconds: EpochSeconds) -> MinuteOfDay {
    let utc_seconds_into_day = epoch_seconds.rem_euclid(SECONDS_PER_DAY);
    let local_seconds_into_day = utc_seconds_into_day
        .checked_add(MEXICO_CITY_POSITIVE_SHIFT_SECONDS)
        .map_or(0, |shifted| shifted.rem_euclid(SECONDS_PER_DAY));
    let minutes_into_day = local_seconds_into_day.checked_div(60).unwrap_or(0);
    MinuteOfDay::try_from(minutes_into_day).unwrap_or(0)
}

/// Converts a UTC Unix epoch timestamp into the local date, weekday, and minute
/// of day in `America/Mexico_City` (fixed UTC-6).
///
/// # Errors
///
/// Returns [`TimeError::BeforeFixedUtcOffset`] for timestamps before
/// `2022-10-30T01:00:00-06:00` (`MIN_SUPPORTED_EPOCH_SECONDS`), or
/// [`TimeError::AfterSupportedRange`] for timestamps after `9999-12-31T23:59:59-06:00`.
pub fn epoch_seconds_to_mexico_city_datetime(
    epoch_seconds: EpochSeconds,
) -> Result<MexicoCityDateTime, TimeError> {
    if epoch_seconds < MIN_SUPPORTED_EPOCH_SECONDS {
        return Err(TimeError::BeforeFixedUtcOffset { epoch_seconds });
    }
    if epoch_seconds > MAX_SUPPORTED_EPOCH_SECONDS {
        return Err(TimeError::AfterSupportedRange { epoch_seconds });
    }
    let local_seconds = epoch_seconds
        .checked_add(MEXICO_CITY_UTC_OFFSET_SECONDS)
        .ok_or(TimeError::BeforeFixedUtcOffset { epoch_seconds })?;
    let raw_days = local_seconds.div_euclid(SECONDS_PER_DAY);
    let days_since_epoch =
        u32::try_from(raw_days).map_err(|_| TimeError::AfterSupportedRange { epoch_seconds })?;
    let date = civil_from_days(days_since_epoch)
        .ok_or(TimeError::AfterSupportedRange { epoch_seconds })?;

    // 1970-01-01 was Thursday (index 3 in Monday=0..Sunday=6).
    let weekday_idx = days_since_epoch
        .checked_add(3)
        .and_then(|shifted| shifted.checked_rem(7))
        .unwrap_or(0);
    let weekday = Weekday::from_index(u8::try_from(weekday_idx).unwrap_or(0));
    let minute_of_day = epoch_seconds_to_mexico_city_minute(epoch_seconds);

    Ok(MexicoCityDateTime {
        date,
        weekday,
        minute_of_day,
    })
}

/// Port for reading the current time so domain callers and reminder workflows
/// can be tested deterministically.
pub trait Clock {
    /// Current time in whole UTC Unix epoch seconds.
    fn now_epoch_seconds(&self) -> EpochSeconds;

    /// Current minute of the local `America/Mexico_City` day (`0..1440`).
    fn now_mexico_city_minute(&self) -> MinuteOfDay {
        epoch_seconds_to_mexico_city_minute(self.now_epoch_seconds())
    }

    /// Current local date, weekday, and minute in `America/Mexico_City`.
    ///
    /// # Errors
    ///
    /// Returns [`TimeError`] when the clock lies outside the fixed UTC-6 supported range.
    fn now_mexico_city(&self) -> Result<MexicoCityDateTime, TimeError> {
        epoch_seconds_to_mexico_city_datetime(self.now_epoch_seconds())
    }

    /// Current local date in `America/Mexico_City`.
    ///
    /// # Errors
    ///
    /// Returns [`TimeError`] when the clock lies outside the fixed UTC-6 supported range.
    fn today_mexico_city(&self) -> Result<LocalDate, TimeError> {
        self.now_mexico_city().map(|dt| dt.date)
    }

    /// Current local weekday in `America/Mexico_City`.
    ///
    /// # Errors
    ///
    /// Returns [`TimeError`] when the clock lies outside the fixed UTC-6 supported range.
    fn weekday_mexico_city(&self) -> Result<Weekday, TimeError> {
        self.now_mexico_city().map(|dt| dt.weekday)
    }
}

/// Deterministic [`Clock`] fake with a frozen UTC epoch timestamp.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FixedClock {
    now_epoch_seconds: EpochSeconds,
}

impl FixedClock {
    /// Creates a clock frozen at `now_epoch_seconds`.
    #[must_use]
    pub const fn new(now_epoch_seconds: EpochSeconds) -> Self {
        Self { now_epoch_seconds }
    }

    /// Replaces the frozen instant.
    pub const fn set(&mut self, now_epoch_seconds: EpochSeconds) {
        self.now_epoch_seconds = now_epoch_seconds;
    }

    /// Advances (or rewinds, for negative deltas) the frozen clock using saturating arithmetic.
    pub const fn advance_seconds(&mut self, delta: i64) {
        self.now_epoch_seconds = self.now_epoch_seconds.saturating_add(delta);
    }
}

impl Clock for FixedClock {
    fn now_epoch_seconds(&self) -> EpochSeconds {
        self.now_epoch_seconds
    }
}

#[cfg(kani)]
fn any_interval() -> TimeInterval {
    let start: MinuteOfDay = kani::any();
    let end: MinuteOfDay = kani::any();
    kani::assume(start < end && end <= MINUTES_PER_DAY);
    TimeInterval { start, end }
}

#[cfg(kani)]
fn any_day_hours() -> DayHours {
    let open: MinuteOfDay = kani::any();
    let close: MinuteOfDay = kani::any();
    let slot_minutes: DurationMinutes = kani::any();
    kani::assume(open < close && close <= MINUTES_PER_DAY && slot_minutes > 0);
    DayHours {
        window: TimeInterval {
            start: open,
            end: close,
        },
        slot_minutes,
    }
}

/// Bounded Kani proof: for any valid on-grid slot inside working hours,
/// `can_book` accepts IF AND ONLY IF every existing interval is disjoint,
/// verified with independent endpoint comparisons (kills `< -> <=` and
/// dropped-clause overlap mutants).
#[cfg(kani)]
#[kani::proof]
#[kani::unwind(6)]
fn no_overlap() {
    let hours = any_day_hours();
    let existing = [
        any_interval(),
        any_interval(),
        any_interval(),
        any_interval(),
    ];
    let len: usize = kani::any();
    kani::assume(len <= existing.len());
    let Some(slice) = existing.get(..len) else {
        return;
    };
    let candidate = any_interval();

    // Constrain candidate to a valid on-grid slot inside `hours`.
    kani::assume(hours.open() <= candidate.start() && candidate.end() <= hours.close());
    kani::assume(candidate.end().saturating_sub(candidate.start()) == hours.slot_minutes());
    kani::assume(
        candidate
            .start()
            .saturating_sub(hours.open())
            .checked_rem(hours.slot_minutes())
            == Some(0),
    );

    let all_disjoint = slice
        .iter()
        .all(|&appt| appt.end() <= candidate.start() || candidate.end() <= appt.start());
    assert_eq!(can_book(hours, slice, candidate).is_ok(), all_disjoint);
}

/// Bounded Kani proof: `can_book` enforces working hours, slot grid alignment,
/// and overlap rejection with the exact typed refusal variant.
#[cfg(kani)]
#[kani::proof]
#[kani::unwind(5)]
fn can_book_enforces_hours_grid_and_overlap() {
    let hours = any_day_hours();
    let existing = [any_interval(), any_interval(), any_interval()];
    let len: usize = kani::any();
    kani::assume(len <= existing.len());
    let Some(slice) = existing.get(..len) else {
        return;
    };
    let candidate = any_interval();

    let in_hours = hours.open() <= candidate.start() && candidate.end() <= hours.close();
    let on_grid = in_hours
        && candidate.end().saturating_sub(candidate.start()) == hours.slot_minutes()
        && candidate
            .start()
            .saturating_sub(hours.open())
            .checked_rem(hours.slot_minutes())
            == Some(0);
    let all_disjoint = slice
        .iter()
        .all(|&appt| appt.end() <= candidate.start() || candidate.end() <= appt.start());

    match can_book(hours, slice, candidate) {
        Ok(()) => assert!(in_hours && on_grid && all_disjoint),
        Err(BookingRefusal::OutsideWorkingHours { .. }) => assert!(!in_hours),
        Err(BookingRefusal::NotOnSlotGrid { .. }) => assert!(in_hours && !on_grid),
        Err(BookingRefusal::OverlapsExisting { existing: hit, .. }) => {
            assert!(in_hours && on_grid && !all_disjoint);
            assert!(hit.start() < candidate.end() && candidate.start() < hit.end());
        }
    }
}

/// Bounded Kani proof: `overlaps` is symmetric for every valid interval pair.
#[cfg(kani)]
#[kani::proof]
fn overlaps_is_symmetric() {
    let a = any_interval();
    let b = any_interval();
    assert_eq!(overlaps(a, b), overlaps(b, a));
}

/// Bounded Kani proof: `free_slots_iter` (backing `free_slots`) is BOTH sound
/// (within hours, pairwise disjoint, never overlapping `existing`) AND complete
/// (yields every on-grid slot that `can_book` accepts).
#[cfg(kani)]
#[kani::proof]
#[kani::unwind(5)]
fn free_slots_within_hours_disjoint_and_unoccupied() {
    let open: MinuteOfDay = kani::any();
    let span: DurationMinutes = kani::any();
    let slot_minutes: DurationMinutes = kani::any();
    // Bound to at most 3 slots so CBMC unwinds completely.
    kani::assume(slot_minutes >= 30 && slot_minutes <= 60);
    kani::assume(span >= slot_minutes && span <= 90);
    kani::assume(open <= MINUTES_PER_DAY.saturating_sub(span));

    let Some(close) = open.checked_add(span) else {
        return;
    };
    let Ok(hours) = DayHours::new(open, close, slot_minutes) else {
        return;
    };
    let existing = [any_interval(), any_interval()];

    let mut prev_end: Option<MinuteOfDay> = None;
    let mut yielded_count: usize = 0;
    for slot in free_slots_iter(hours, &existing) {
        assert!(hours.window().contains_interval(slot));
        assert_eq!(slot.duration_minutes(), slot_minutes);
        if let Some(prev) = prev_end {
            assert!(prev <= slot.start());
        }
        for &appt in &existing {
            assert!(appt.end() <= slot.start() || slot.end() <= appt.start());
        }
        prev_end = Some(slot.end());
        yielded_count = yielded_count.saturating_add(1);
    }

    // Completeness: count independently how many grid slots are disjoint from `existing`.
    let mut expected_count: usize = 0;
    let mut cursor = open;
    while let Some(end) = cursor.checked_add(slot_minutes) {
        if end > close {
            break;
        }
        let disjoint = existing
            .iter()
            .all(|&appt| appt.end() <= cursor || end <= appt.start());
        if disjoint {
            expected_count = expected_count.saturating_add(1);
        }
        cursor = end;
    }
    assert_eq!(yielded_count, expected_count);
}

/// Kani proof: local Mexico City minute conversion is within `0..1440` for every `i64`
/// and produces the exact modular shift at `i64::MIN`, `0`, and `i64::MAX` (killing
/// saturating-offset bugs).
#[cfg(kani)]
#[kani::proof]
fn mexico_city_minute_in_range() {
    let epoch: EpochSeconds = kani::any();
    let minute = epoch_seconds_to_mexico_city_minute(epoch);
    assert!(minute < MINUTES_PER_DAY);

    if epoch == i64::MIN {
        assert_eq!(minute, 149);
    } else if epoch == 0 {
        assert_eq!(minute, 1_080);
    } else if epoch == i64::MAX {
        assert_eq!(minute, 570);
    }
}

/// Kani proof: `epoch_seconds_to_mexico_city_datetime` refuses timestamps before
/// `2022-10-30T01:00:00-06:00` (`1_667_113_200`) or after `9999-12-31`, and otherwise
/// produces valid calendar date, weekday, and minute ranges.
#[cfg(kani)]
#[kani::proof]
fn mexico_city_datetime_valid_ranges() {
    let epoch: EpochSeconds = kani::any();
    match epoch_seconds_to_mexico_city_datetime(epoch) {
        Err(TimeError::BeforeFixedUtcOffset { epoch_seconds }) => {
            assert!(epoch < 1_667_113_200);
            assert_eq!(epoch_seconds, epoch);
        }
        Err(TimeError::AfterSupportedRange { epoch_seconds }) => {
            assert!(epoch > MAX_SUPPORTED_EPOCH_SECONDS);
            assert_eq!(epoch_seconds, epoch);
        }
        Ok(dt) => {
            assert!(epoch >= 1_667_113_200 && epoch <= MAX_SUPPORTED_EPOCH_SECONDS);
            assert!(dt.date.year() >= 2022 && dt.date.year() <= 9_999);
            assert!(dt.date.month() >= 1 && dt.date.month() <= 12);
            assert!(
                dt.date.day() >= 1
                    && dt.date.day() <= days_in_month(dt.date.year(), dt.date.month())
            );
            assert!(dt.minute_of_day < MINUTES_PER_DAY);
            if dt.date.year() == 2022 {
                assert!(dt.date.month() > 10 || (dt.date.month() == 10 && dt.date.day() >= 30));
                if dt.date.month() == 10 && dt.date.day() == 30 {
                    assert!(dt.minute_of_day >= 60);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use std::collections::BTreeMap;

    fn interval(start: MinuteOfDay, end: MinuteOfDay) -> TimeInterval {
        match TimeInterval::new(start, end) {
            Ok(value) => value,
            Err(err) => unreachable!("test interval [{start}, {end}) must be valid: {err}"),
        }
    }

    fn day_hours(open: MinuteOfDay, close: MinuteOfDay, slot_minutes: DurationMinutes) -> DayHours {
        match DayHours::new(open, close, slot_minutes) {
            Ok(value) => value,
            Err(err) => unreachable!("test day hours must be valid: {err}"),
        }
    }

    fn local_date(year: u16, month: u8, day: u8) -> LocalDate {
        match LocalDate::new(year, month, day) {
            Some(value) => value,
            None => unreachable!("test date {year}-{month}-{day} must be valid"),
        }
    }

    #[test]
    fn example_doctor_works_mon_to_fri_nine_to_two_in_thirty_minute_slots() {
        let schedule = WeeklySchedule::example_doctor();

        for day in [
            Weekday::Monday,
            Weekday::Tuesday,
            Weekday::Wednesday,
            Weekday::Thursday,
            Weekday::Friday,
        ] {
            let hours = schedule.for_weekday(day);
            assert_eq!(hours, Some(day_hours(540, 840, 30)));
            let slots = free_slots_for_weekday(&schedule, day, &[]);
            assert_eq!(slots.len(), 10);
            assert_eq!(slots.first(), Some(&interval(540, 570)));
            assert_eq!(slots.last(), Some(&interval(810, 840)));
        }

        for weekend in [Weekday::Saturday, Weekday::Sunday] {
            assert_eq!(schedule.for_weekday(weekend), None);
            assert_eq!(
                free_slots_for_weekday(&schedule, weekend, &[]),
                Vec::<TimeInterval>::new()
            );
        }
    }

    #[test]
    fn interval_validation_rejects_empty_inverted_and_out_of_bounds() {
        assert_eq!(
            TimeInterval::new(540, 540),
            Err(IntervalError::EmptyOrInverted {
                start: 540,
                end: 540
            })
        );
        assert_eq!(
            TimeInterval::new(600, 540),
            Err(IntervalError::EmptyOrInverted {
                start: 600,
                end: 540
            })
        );
        assert_eq!(
            TimeInterval::new(540, 1_441),
            Err(IntervalError::OutOfDayBounds { end: 1_441 })
        );
        assert_eq!(
            DayHours::new(540, 840, 0),
            Err(ScheduleError::ZeroSlotLength)
        );
    }

    #[test]
    fn overlaps_handles_adjacent_partial_identical_and_contained() {
        let nine_to_nine_thirty = interval(540, 570);
        let nine_thirty_to_ten = interval(570, 600);
        let nine_fifteen_to_nine_forty_five = interval(555, 585);
        let nine_ten_to_nine_twenty = interval(550, 560);

        assert!(!overlaps(nine_to_nine_thirty, nine_thirty_to_ten));
        assert!(!overlaps(nine_thirty_to_ten, nine_to_nine_thirty));
        assert!(overlaps(nine_to_nine_thirty, nine_to_nine_thirty));
        assert!(overlaps(
            nine_to_nine_thirty,
            nine_fifteen_to_nine_forty_five
        ));
        assert!(overlaps(
            nine_fifteen_to_nine_forty_five,
            nine_to_nine_thirty
        ));
        assert!(overlaps(nine_to_nine_thirty, nine_ten_to_nine_twenty));
        assert!(overlaps(nine_ten_to_nine_twenty, nine_to_nine_thirty));
    }

    #[test]
    fn free_slots_excludes_overlapping_appointments_and_keeps_adjacent() {
        let schedule = WeeklySchedule::example_doctor();
        let existing = [interval(570, 600), interval(615, 645)];
        let slots = free_slots_for_weekday(&schedule, Weekday::Monday, &existing);

        assert!(slots.contains(&interval(540, 570)));
        assert!(!slots.contains(&interval(570, 600)));
        assert!(!slots.contains(&interval(600, 630)));
        assert!(!slots.contains(&interval(630, 660)));
        assert!(slots.contains(&interval(660, 690)));
        assert_eq!(slots.len(), 7);
    }

    #[test]
    fn can_book_refuses_outside_hours_off_grid_wrong_length_and_overlap() {
        let hours = day_hours(540, 840, 30);
        let booked = interval(540, 570);
        let existing = [booked];

        // Valid adjacent on-grid slot.
        assert_eq!(can_book(hours, &existing, interval(570, 600)), Ok(()));
        // Before 09:00 (08:00-08:30).
        assert_eq!(
            can_book(hours, &existing, interval(480, 510)),
            Err(BookingRefusal::OutsideWorkingHours {
                window: hours.window(),
                candidate: interval(480, 510),
            })
        );
        // From 14:00 on (14:00-14:30).
        assert_eq!(
            can_book(hours, &existing, interval(840, 870)),
            Err(BookingRefusal::OutsideWorkingHours {
                window: hours.window(),
                candidate: interval(840, 870),
            })
        );
        // Off-grid 13:45-14:00 (15 min) and 09:15-09:45 (30 min, off-grid).
        assert_eq!(
            can_book(hours, &[], interval(825, 840)),
            Err(BookingRefusal::NotOnSlotGrid {
                day_hours: hours,
                candidate: interval(825, 840),
            })
        );
        assert_eq!(
            can_book(hours, &[], interval(555, 585)),
            Err(BookingRefusal::NotOnSlotGrid {
                day_hours: hours,
                candidate: interval(555, 585),
            })
        );
        // 3-minute interval at 09:00-09:03.
        assert_eq!(
            can_book(hours, &[], interval(540, 543)),
            Err(BookingRefusal::NotOnSlotGrid {
                day_hours: hours,
                candidate: interval(540, 543),
            })
        );
        // Overlap with existing on-grid slot.
        assert_eq!(
            can_book(hours, &existing, interval(540, 570)),
            Err(BookingRefusal::OverlapsExisting {
                existing: booked,
                candidate: interval(540, 570),
            })
        );
    }

    #[test]
    fn agenda_cancel_and_move_free_previous_slot_without_deleting() {
        let mut agenda = Agenda::new(WeeklySchedule::example_doctor());
        let mon_ten = interval(600, 630);
        let tue_eleven = interval(660, 690);

        let Ok(id) = agenda.book(Weekday::Monday, mon_ten) else {
            unreachable!("booking open Monday 10:00 slot must succeed");
        };
        assert!(!agenda.free_slots(Weekday::Monday).contains(&mon_ten));

        assert_eq!(
            agenda.move_appointment(id, Weekday::Tuesday, tue_eleven),
            Ok(())
        );
        assert!(agenda.free_slots(Weekday::Monday).contains(&mon_ten));
        assert!(!agenda.free_slots(Weekday::Tuesday).contains(&tue_eleven));

        assert_eq!(
            agenda.cancel(id, "   "),
            Err(AgendaError::EmptyCancelReason)
        );
        assert_eq!(agenda.cancel(id, "paciente enfermo"), Ok(()));
        assert!(agenda.free_slots(Weekday::Tuesday).contains(&tue_eleven));
        assert_eq!(agenda.appointments().len(), 1);
        assert_eq!(
            agenda.appointments().first().map(|a| a.status),
            Some(AppointmentStatus::Cancelled)
        );
        assert_eq!(
            agenda
                .appointments()
                .first()
                .and_then(|a| a.cancel_reason.as_deref()),
            Some("paciente enfermo")
        );
    }

    #[test]
    fn fixed_clock_handles_dates_weekdays_i64_min_and_pre_2022_refusal() {
        // 2026-07-01T15:00:00Z -> Wednesday 2026-07-01 09:00 America/Mexico_City.
        let mut clock = FixedClock::new(1_782_918_000);
        assert_eq!(clock.now_epoch_seconds(), 1_782_918_000);
        assert_eq!(clock.now_mexico_city_minute(), 540);
        let Ok(dt) = clock.now_mexico_city() else {
            unreachable!("2026-07-01 is within supported fixed UTC-6 range");
        };
        assert_eq!(dt.date, local_date(2026, 7, 1));
        assert_eq!(dt.weekday, Weekday::Wednesday);
        assert_eq!(dt.date.tomorrow(), Some(local_date(2026, 7, 2)));
        assert_eq!(
            dt.next_weekday_date(Weekday::Monday),
            Some(local_date(2026, 7, 6))
        );

        // Advance 5 hours -> 14:00 America/Mexico_City.
        clock.advance_seconds(18_000);
        assert_eq!(clock.now_mexico_city_minute(), 840);

        // Exact lower boundary: 2022-10-30T07:00:00Z = 2022-10-30T01:00:00-06:00 (Sunday).
        assert_eq!(MIN_SUPPORTED_EPOCH_SECONDS, 1_667_113_200);
        clock.set(1_667_113_200);
        assert_eq!(
            clock.now_mexico_city(),
            Ok(MexicoCityDateTime {
                date: local_date(2022, 10, 30),
                weekday: Weekday::Sunday,
                minute_of_day: 60,
            })
        );
        assert_eq!(clock.today_mexico_city(), Ok(local_date(2022, 10, 30)));
        assert_eq!(clock.weekday_mexico_city(), Ok(Weekday::Sunday));
        assert_eq!(clock.now_mexico_city_minute(), 60);

        // One second earlier (2022-10-30T06:59:59Z, last second of CDT UTC-5) is refused.
        clock.set(1_667_113_199);
        assert_eq!(
            clock.now_mexico_city(),
            Err(TimeError::BeforeFixedUtcOffset {
                epoch_seconds: 1_667_113_199,
            })
        );

        // i64::MIN reduces modulo 86_400 before UTC-6 shift -> 02:29 (minute 149), NOT 509.
        assert_eq!(epoch_seconds_to_mexico_city_minute(i64::MIN), 149);
    }

    fn arb_interval() -> impl Strategy<Value = TimeInterval> {
        (0u16..MINUTES_PER_DAY)
            .prop_flat_map(|start| (Just(start), start.saturating_add(1)..=MINUTES_PER_DAY))
            .prop_map(|(start, end)| interval(start, end))
    }

    fn arb_day_hours() -> impl Strategy<Value = DayHours> {
        (0u16..MINUTES_PER_DAY)
            .prop_flat_map(|open| {
                (
                    Just(open),
                    open.saturating_add(1)..=MINUTES_PER_DAY,
                    1u16..=240,
                )
            })
            .prop_map(|(open, close, slot_minutes)| day_hours(open, close, slot_minutes))
    }

    fn arb_weekday() -> impl Strategy<Value = Weekday> {
        prop::sample::select(Weekday::ALL.to_vec())
    }

    fn arb_clinic_slot() -> impl Strategy<Value = TimeInterval> {
        // Mix of valid Mon-Fri 09:00-14:00 30-min grid slots and invalid/off-grid slots.
        prop_oneof![
            8 => (0u16..10u16).prop_map(|idx| {
                let start = 540u16.saturating_add(idx.saturating_mul(30));
                interval(start, start.saturating_add(30))
            }),
            2 => arb_interval(),
        ]
    }

    #[derive(Debug, Clone)]
    enum AgendaOp {
        Book {
            day: Weekday,
            slot: TimeInterval,
        },
        Cancel {
            target_idx: usize,
        },
        Move {
            target_idx: usize,
            day: Weekday,
            slot: TimeInterval,
        },
    }

    fn arb_agenda_op() -> impl Strategy<Value = AgendaOp> {
        prop_oneof![
            4 => (arb_weekday(), arb_clinic_slot()).prop_map(|(day, slot)| AgendaOp::Book { day, slot }),
            3 => (0usize..12).prop_map(|target_idx| AgendaOp::Cancel { target_idx }),
            3 => (0usize..12, arb_weekday(), arb_clinic_slot())
                .prop_map(|(target_idx, day, slot)| AgendaOp::Move { target_idx, day, slot }),
        ]
    }

    fn ref_is_valid_slot(hours: DayHours, slot: TimeInterval) -> bool {
        hours.open() <= slot.start()
            && slot.end() <= hours.close()
            && slot.end().saturating_sub(slot.start()) == hours.slot_minutes()
            && slot
                .start()
                .saturating_sub(hours.open())
                .checked_rem(hours.slot_minutes())
                == Some(0)
    }

    fn ref_disjoint(a: TimeInterval, b: TimeInterval) -> bool {
        a.end() <= b.start() || b.end() <= a.start()
    }

    fn ref_free_slots(
        schedule: &WeeklySchedule,
        day: Weekday,
        active: &[TimeInterval],
    ) -> Vec<TimeInterval> {
        let Some(hours) = schedule.for_weekday(day) else {
            return Vec::new();
        };
        let mut expected = Vec::new();
        let mut cursor = hours.open();
        while let Some(end) = cursor.checked_add(hours.slot_minutes()) {
            if end > hours.close() {
                break;
            }
            let slot = interval(cursor, end);
            if active.iter().all(|&appt| ref_disjoint(appt, slot)) {
                expected.push(slot);
            }
            cursor = end;
        }
        expected
    }

    proptest! {
        #![proptest_config(ProptestConfig {
            cases: ProptestConfig::default().cases.max(512),
            failure_persistence: None,
            ..ProptestConfig::default()
        })]

        #[test]
        fn prop_overlaps_is_symmetric(a in arb_interval(), b in arb_interval()) {
            prop_assert_eq!(overlaps(a, b), overlaps(b, a));
        }

        #[test]
        fn prop_free_slots_lie_within_working_hours(
            hours in arb_day_hours(),
            existing in prop::collection::vec(arb_interval(), 0..20),
        ) {
            let slots = free_slots(hours, &existing);
            for slot in slots {
                prop_assert!(hours.window().contains_interval(slot));
                prop_assert_eq!(slot.duration_minutes(), hours.slot_minutes());
            }
        }

        #[test]
        fn prop_free_slots_are_pairwise_disjoint(
            hours in arb_day_hours(),
            existing in prop::collection::vec(arb_interval(), 0..20),
        ) {
            let slots = free_slots(hours, &existing);
            for (i, a) in slots.iter().enumerate() {
                for b in slots.iter().skip(i.saturating_add(1)) {
                    prop_assert!(ref_disjoint(*a, *b));
                    prop_assert!(!overlaps(*a, *b));
                }
            }
        }

        #[test]
        fn prop_free_slots_never_overlap_existing_appointments(
            hours in arb_day_hours(),
            existing in prop::collection::vec(arb_interval(), 0..20),
        ) {
            let slots = free_slots(hours, &existing);
            for slot in &slots {
                for appt in &existing {
                    prop_assert!(ref_disjoint(*appt, *slot));
                    prop_assert!(!overlaps(*slot, *appt));
                }
            }
        }

        #[test]
        fn prop_free_slots_is_complete(
            hours in arb_day_hours(),
            existing in prop::collection::vec(arb_interval(), 0..20),
        ) {
            let slots = free_slots(hours, &existing);
            let mut cursor = hours.open();
            while let Some(end) = cursor.checked_add(hours.slot_minutes()) {
                if end > hours.close() {
                    break;
                }
                let grid_slot = interval(cursor, end);
                let accepted = can_book(hours, &existing, grid_slot).is_ok();
                let independent_free = existing.iter().all(|&appt| ref_disjoint(appt, grid_slot));
                prop_assert_eq!(accepted, independent_free);
                prop_assert_eq!(slots.contains(&grid_slot), accepted);
                cursor = end;
            }
        }

        #[test]
        fn prop_can_book_enforces_hours_grid_and_overlap(
            hours in arb_day_hours(),
            existing in prop::collection::vec(arb_interval(), 0..20),
            candidate in arb_interval(),
        ) {
            let in_hours = hours.open() <= candidate.start() && candidate.end() <= hours.close();
            let on_grid = ref_is_valid_slot(hours, candidate);
            let all_disjoint = existing.iter().all(|&appt| ref_disjoint(appt, candidate));

            match can_book(hours, &existing, candidate) {
                Ok(()) => prop_assert!(in_hours && on_grid && all_disjoint),
                Err(BookingRefusal::OutsideWorkingHours { window, candidate: refused }) => {
                    prop_assert!(!in_hours);
                    prop_assert_eq!(window, hours.window());
                    prop_assert_eq!(refused, candidate);
                }
                Err(BookingRefusal::NotOnSlotGrid { day_hours: refused_hours, candidate: refused }) => {
                    prop_assert!(in_hours && !on_grid);
                    prop_assert_eq!(refused_hours, hours);
                    prop_assert_eq!(refused, candidate);
                }
                Err(BookingRefusal::OverlapsExisting { existing: conflict, candidate: refused }) => {
                    prop_assert!(in_hours && on_grid && !all_disjoint);
                    prop_assert_eq!(refused, candidate);
                    prop_assert!(existing.contains(&conflict));
                    prop_assert!(!ref_disjoint(conflict, candidate));
                }
            }
        }

        #[test]
        fn prop_agenda_sequences_match_reference_model(
            ops in prop::collection::vec(arb_agenda_op(), 1..40),
        ) {
            let schedule = WeeklySchedule::example_doctor();
            let mut agenda = Agenda::new(schedule);
            // Independent reference model: id -> (day, interval, active)
            let mut model: BTreeMap<AppointmentId, (Weekday, TimeInterval, bool)> = BTreeMap::new();
            let mut next_id: AppointmentId = 1;

            for op in ops {
                match op {
                    AgendaOp::Book { day, slot } => {
                        let actual = agenda.book(day, slot);
                        let expected_ok = schedule.for_weekday(day).is_some_and(|hours| {
                            ref_is_valid_slot(hours, slot)
                                && model
                                    .values()
                                    .filter(|(d, _, active)| *active && *d == day)
                                    .all(|(_, existing, _)| ref_disjoint(*existing, slot))
                        });
                        if expected_ok {
                            prop_assert_eq!(actual, Ok(next_id));
                            model.insert(next_id, (day, slot, true));
                            next_id = next_id.saturating_add(1);
                        } else {
                            prop_assert!(actual.is_err());
                        }
                    }
                    AgendaOp::Cancel { target_idx } => {
                        let target_id = u64::try_from(target_idx).unwrap_or(0).saturating_add(1);
                        let actual = agenda.cancel(target_id, "cancelled by test");
                        match model.get_mut(&target_id) {
                            Some((_, _, active)) if *active => {
                                prop_assert_eq!(actual, Ok(()));
                                *active = false;
                            }
                            Some(_) => prop_assert_eq!(actual, Err(AgendaError::AlreadyCancelled(target_id))),
                            None => prop_assert_eq!(actual, Err(AgendaError::NotFound(target_id))),
                        }
                    }
                    AgendaOp::Move { target_idx, day, slot } => {
                        let target_id = u64::try_from(target_idx).unwrap_or(0).saturating_add(1);
                        let actual = agenda.move_appointment(target_id, day, slot);
                        let expected_ok = match model.get(&target_id) {
                            Some((_, _, true)) => schedule.for_weekday(day).is_some_and(|hours| {
                                ref_is_valid_slot(hours, slot)
                                    && model
                                        .iter()
                                        .filter(|(id, (d, _, active))| **id != target_id && *active && *d == day)
                                        .all(|(_, (_, existing, _))| ref_disjoint(*existing, slot))
                            }),
                            _ => false,
                        };
                        if expected_ok {
                            prop_assert_eq!(actual, Ok(()));
                            if let Some(entry) = model.get_mut(&target_id) {
                                entry.0 = day;
                                entry.1 = slot;
                            }
                        } else {
                            prop_assert!(actual.is_err());
                        }
                    }
                }

                // After every step: cancelled records are never deleted, active intervals
                // are disjoint, and free_slots matches the independent reference model
                // (so slots vacated by cancel or move always reappear).
                prop_assert_eq!(agenda.appointments().len(), model.len());
                for day in Weekday::ALL {
                    let ref_active: Vec<TimeInterval> = model
                        .values()
                        .filter(|(d, _, active)| *active && *d == day)
                        .map(|(_, interval, _)| *interval)
                        .collect();
                    for (i, a) in ref_active.iter().enumerate() {
                        for b in ref_active.iter().skip(i.saturating_add(1)) {
                            prop_assert!(ref_disjoint(*a, *b));
                        }
                    }
                    let expected_free = ref_free_slots(&schedule, day, &ref_active);
                    prop_assert_eq!(agenda.free_slots(day), expected_free);
                }
            }
        }

        #[test]
        fn prop_mexico_city_minute_matches_modular_shift(epoch in any::<i64>()) {
            let minute = epoch_seconds_to_mexico_city_minute(epoch);
            prop_assert!(minute < MINUTES_PER_DAY);
            let utc_sec = epoch.rem_euclid(SECONDS_PER_DAY);
            let expected = utc_sec
                .saturating_add(MEXICO_CITY_POSITIVE_SHIFT_SECONDS)
                .rem_euclid(SECONDS_PER_DAY)
                .checked_div(60)
                .unwrap_or(0);
            prop_assert_eq!(i64::from(minute), expected);
        }
    }
}
