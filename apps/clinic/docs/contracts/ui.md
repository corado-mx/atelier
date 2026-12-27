# UI contract

UI copy is Spanish (es-MX) and requirements quote it exactly; code, ids and test ids are English. There is no machine API in v1. Scenarios locate elements by role and
`data-testid` only, through component and page object models. Props types are generated from Rust with
`ts-rs` into `resources/js/types/generated/` (in `apps/clinic`); the UI imports them, the Rust handlers own the structs.

## Users and roles

| Role           | Demo user                                    | Can                                             |
| -------------- | -------------------------------------------- | ----------------------------------------------- |
| `receptionist` | `recepcion@consultorio.test`                 | patients (no clinical notes), agenda            |
| `doctor`       | `doctora@consultorio.test` (Dra. Ana Torres) | everything, including notes and the audit trail |

## Who can open what

Every route checks the signed-in role on the server; hiding a link is never the check. Signed-out visitors
go to `/login` from every route except `/login` itself. A refused route answers 403 with `Errors/Forbidden`
and writes a `denied` audit entry when it touches a patient record.

| Route                                               | `receptionist`                            | `doctor` |
| --------------------------------------------------- | ----------------------------------------- | -------- |
| `/` (Inicio)                                        | yes                                       | yes      |
| `/pacientes`, `/pacientes/nuevo`, `/pacientes/{id}` | yes (record without notes or audit trail) | yes      |
| `/pacientes/{id}/notas` (read, add)                 | no                                        | yes      |
| consent withdrawal on `/pacientes/{id}`             | yes                                       | yes      |
| `/agenda`, `/citas/{id}` (book, reschedule, cancel) | yes                                       | yes      |
| `/recordatorios`                                    | no                                        | yes      |

## Pages (Inertia component → route)

| Component           | Route                                         | Props (Rust struct → TS type)                                                                                                                                                                                                                                   |
| ------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Auth/Login`        | `/login` (CLN-3.1, COR-148)                   | `{}`; errors via Inertia; "Correo o contraseña incorrectos" on failure                                                                                                                                                                                          |
| `Home`              | `/` (CLN-3.1, COR-148)                        | `HomeProps { user: StaffUser }`, `StaffUser { name: string, role: "receptionist" \| "doctor" }`; shows "Inicio", the name and the role label ("Recepción" or "Médico"); signed-out visitors go to `/login`                                                      |
| `Errors/Forbidden`  | any refused route (403)                       | `{}`; "No tienes acceso a esta página"                                                                                                                                                                                                                          |
| `Patients/Index`    | `/pacientes?q=`                               | `PatientsIndexProps { query: string, patients: PatientRow[] }`                                                                                                                                                                                                  |
| `Patients/Create`   | `/pacientes/nuevo`                            | `{}` (errors via Inertia)                                                                                                                                                                                                                                       |
| `Patients/Show`     | `/pacientes/{id}`                             | `PatientShowProps { patient: PatientDetail, notes: ClinicalNoteRow[] \| null, notes_restricted: boolean, audit: AuditRow[] \| null, consent: ConsentRow }`; for receptionists `notes` and `audit` are `null` and no note text appears anywhere in the page data |
| `Patients/Notes`    | `GET /pacientes/{id}/notas` (doctor; COR-145) | `PatientNotesProps { patient: PatientSummary, notes: ClinicalNoteRow[] }`; `POST` to the same path adds a note; receptionists get `Errors/Forbidden` and a `denied` audit entry                                                                                 |
| `Agenda/Day`        | `/agenda?fecha=YYYY-MM-DD&doctor={id}`        | `AgendaDayProps { date: string, doctor: DoctorRow, slots: SlotRow[], appointments: AppointmentRow[] }`                                                                                                                                                          |
| `Appointments/Show` | `/citas/{id}`                                 | `AppointmentShowProps { appointment: AppointmentDetail, free_slots: SlotRow[] }`                                                                                                                                                                                |
| `Reminders/Index`   | `/recordatorios` (doctor)                     | `RemindersIndexProps { reminders: ReminderRow[], enabled: boolean }`                                                                                                                                                                                            |

Times travel as RFC 3339 strings with offset; the clinic time zone is `America/Mexico_City`.

## Test ids

| Area           | `data-testid`                                                                                                                                           | Notes                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Patients list  | `patients-search`, `patients-new`, `patient-row`                                                                                                        | `patient-row` has `data-patient-id`                                                       |
| Sign in        | `login-email`, `login-password`, `login-submit`, `form-error`                                                                                           | "Correo o contraseña incorrectos"                                                         |
| Start page     | `home`, `home-user`, `home-role`                                                                                                                        | `home-role` shows "Recepción" or "Médico"                                                 |
| Refused        | `forbidden`                                                                                                                                             | "No tienes acceso a esta página"                                                          |
| New patient    | `patient-name`, `patient-phone`, `patient-birth-date`, `patient-consent`, `patient-save`, `form-error`                                                  | `form-error` shows "Se requiere el consentimiento" without consent                        |
| Patient record | `patient-detail`, `patient-contact`, `clinical-notes`, `note-add`, `notes-restricted`, `audit-trail`, `audit-row`, `consent-status`, `consent-withdraw` | receptionists see `notes-restricted` ("Restringido"), never `clinical-notes`              |
| Agenda day     | `agenda-day`, `agenda-date`, `slot-free`, `appointment-card`                                                                                            | `slot-free` has `data-start`; `appointment-card` has `data-appointment-id`, `data-status` |
| Booking        | `book-dialog`, `book-patient-search`, `book-patient-option`, `book-confirm`                                                                             |                                                                                           |
| Appointment    | `appt-reschedule`, `appt-new-slot`, `appt-save`, `appt-cancel`, `appt-cancel-confirm`, `appt-status`                                                    |                                                                                           |
| Reminders      | `reminder-row`, `reminders-disabled`                                                                                                                    |                                                                                           |
| Feedback       | `toast` (`role="status"`)                                                                                                                               | "Cita confirmada", "Ese horario ya está ocupado", "Cita reprogramada", "Cita cancelada"   |

## Copy for states (exact)

| Where                                 | Copy                                                               |
| ------------------------------------- | ------------------------------------------------------------------ |
| `appt-status` / `AppointmentCard`     | "Confirmada", "Cancelada", "Completada", "No asistió"              |
| `form-error` on `PatientForm` invalid | "Revisa los campos marcados" (per-field messages under each field) |
| `NotesPanel` empty                    | "Sin notas clínicas"                                               |
| `AuditTrail` empty                    | "Sin accesos registrados"                                          |
| `BookDialog` no results               | "No se encontraron pacientes"                                      |
| `reminders-disabled`                  | "Los recordatorios están desactivados"                             |
| `Errors/Forbidden` link               | "Volver al inicio" (to `/`)                                        |
| `SlotButton` free, selected, disabled | "Disponible", "Seleccionado", "Ocupado"                            |

## Component states (one story each)

`SlotButton`: free, selected, disabled. `AppointmentCard`: confirmed, cancelled, completed, no-show.
`BookDialog`: closed, searching, no results, ready, submitting, slot taken. `PatientForm`: empty, invalid,
missing consent, submitting. `NotesPanel`: notes, empty, restricted. `AuditTrail`: entries, empty.
