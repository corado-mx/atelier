# Consultorio Design System and Tokens

Design tokens, Tailwind CSS v4 theme variables, Penpot HTTP RPC sync/export scripts, and rendered
wireframe board PNGs for the Consultorio clinic frontend (`apps/clinic`).

## Local Penpot File (COR-142)

- **Instance:** Self-hosted Penpot 2.20.0 via [`tools/penpot/compose.yml`](../../../tools/penpot/compose.yml) on `http://127.0.0.1:9001`
- **Project:** `Consultorio` (`77bc0390-ce95-800b-8009-28860fc3ed74`)
- **File:** `Consultorio UI` (`77bc0390-ce95-800b-8009-28860fdac81c`)
- **Local Penpot URL:** `http://127.0.0.1:9001/#/workspace?project-id=77bc0390-ce95-800b-8009-28860fc3ed74&file-id=77bc0390-ce95-800b-8009-28860fdac81c&page-id=77bc0390-ce95-800b-8009-28860fdac81d`
- **Synthetic user:** `diseno@consultorio.test` (secrets `PENPOT_SECRET_KEY`, `PENPOT_POSTGRES_PASSWORD`, `PENPOT_LOCAL_PASSWORD`, and `PENPOT_LOCAL_TOKEN` stored in Bitwarden `dev-test`)

## Single Source of Truth

- [`tokens.json`](./tokens.json) is the canonical input (W3C DTCG multi-set format: `core`, `light`, `dark`, `$themes`, `$metadata`).
- [`theme.css`](./theme.css) is generated directly from `tokens.json` (`--local`).
- [`boards/`](./boards/) holds 34 rendered PNG wireframes exported through Penpot's WASM exporter (`/api/export`).

> **Ownership boundary:** This package owns `apps/clinic/design/**` only (`tokens.json`,
> `theme.css`, scripts, and rendered board PNGs). Wiring `theme.css` into the clinic app entry
> stylesheet and Storybook belongs to COR-149.

## Visual Language (WCAG AA)

- **Light palette:** ground `#ffffff`, surface `#ffffff`, subtle `#f5f5f3`, ink `#141414`, muted
  `#5f6368`, decorative card outline `borderCard` `#dcdad6`, control border `border` `#858480`,
  strong control border `#666561`, accent `#3a5bd0`, danger `#c82d23` / border `#d6352b`,
  success `#177a43` / border `#238850`.
- **Dark palette:** ground `#111214`, surface `#181a1e`, subtle `#22252b`, ink `#f2f2f0`, muted
  `#a1a6ad`, decorative card outline `borderCard` `#32353c`, control border `border` `#6f7480`,
  strong control border `#8e94a3`, accent `#6c8bf4`, danger `#f2645a` / border `#e05a50`,
  success `#3cc278` / border `#32a866`.
- **Surfaces:** rounded boxes with `14px` corner radius (`--radius-card`) and `1.5px` stroke
  (`--border-width-card`).
- **Typography:** `Inter` for UI copy (`es-MX`), `JetBrains Mono` for codes, slot times, phone
  numbers and audit identifiers.

## Wireframe Boards (34 PNGs in `boards/`)

All synthetic names, phone numbers (`+52 55 0000 0000`–`9999`), birth dates, and `.test` e-mails
come exclusively from `consultorio/spec/fixtures/people.json`.

- **Pages (12):** `auth-login.png`, `home-doctor.png`, `home-receptionist.png`,
  `errors-forbidden.png`, `patients-index.png`, `patient-record-doctor.png`,
  `patient-record-receptionist.png`, `patients-notes-doctor.png`, `agenda-day-desktop.png`
  (`1280×800`), `agenda-day-phone.png` (`390×844`), `appointments-show.png`, `reminders-index.png`
- **SlotButton (3):** `slot-button-free.png`, `slot-button-selected.png`, `slot-button-disabled.png`
- **AppointmentCard (4):** `appointment-card-confirmed.png`, `appointment-card-cancelled.png`,
  `appointment-card-completed.png`, `appointment-card-no-show.png`
- **BookDialog (6):** `book-dialog-closed.png`, `book-dialog-searching.png`,
  `book-dialog-no-results.png`, `book-dialog-ready.png`, `book-dialog-submitting.png`,
  `book-dialog-slot-taken.png`
- **PatientForm (4):** `patient-form-empty.png`, `patient-form-invalid.png`,
  `patient-form-missing-consent.png`, `patient-form-submitting.png`
- **NotesPanel (3):** `notes-panel-notes.png`, `notes-panel-empty.png`, `notes-panel-restricted.png`
- **AuditTrail (2):** `audit-trail-entries.png`, `audit-trail-empty.png`

## Workflow Commands

### 1. Start the local Penpot stack

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
bws run -- docker compose -f tools/penpot/compose.yml up -d
```

See [`tools/penpot/README.md`](../../../tools/penpot/README.md) for stop, reset, and initial user
bootstrapping.

### 2. Push tokens and all 34 boards (non-destructive)

Reads `tokens.json` and updates managed tokens, library assets, and managed board UUIDs in place
via `mod-obj` without ever deleting or overwriting designer-created frames:

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
PENPOT_BASE_URL=http://127.0.0.1:9001 bws run -- node apps/clinic/design/scripts/push-penpot.ts
```

### 3. Regenerate `theme.css` or sync from Penpot

Regenerate `theme.css` from `tokens.json` (offline):

```sh
node apps/clinic/design/scripts/export-tokens.ts --local
```

Export all native token families from local Penpot into `tokens.json` and `theme.css`:

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
PENPOT_BASE_URL=http://127.0.0.1:9001 bws run -- node apps/clinic/design/scripts/export-tokens.ts --penpot
```

Check Penpot native tokens against committed `tokens.json`:

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
PENPOT_BASE_URL=http://127.0.0.1:9001 bws run -- node apps/clinic/design/scripts/export-tokens.ts --penpot --check
```

### 4. Re-export all 34 board PNGs

```sh
set -a; . ~/.local/share/corado-mx/pending-secrets/bws.env; set +a
PENPOT_BASE_URL=http://127.0.0.1:9001 bws run -- node apps/clinic/design/scripts/export-boards.ts
```

### 5. Run the single CI check command

```sh
apps/clinic/design/scripts/check.sh
```
