---
description: 'Writes the end-to-end spec for a status change that shows before the server answers and that reaches other users live.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

In our dispatch app (React with TanStack Query, tested with Playwright 1.65), a dispatcher changes a shipment's status from a menu on its row. The new status shows at once, before the server answers. If the server refuses the change with HTTP 409 because someone else changed the shipment first, the row goes back to its old status and a message says the update failed. Status changes made by other dispatchers appear on everyone's screen without a refresh: the server pushes them as server-sent events from `GET /api/events`.

Write `test/e2e/shipment-status.spec.ts`. It has to run on every pull request. Cover two things: a refused change goes back to the old status with a message, and a change made by another dispatcher shows up on a page that is already open.

What already exists:

- `test/src/pages/shipments-page.ts` exports `ShipmentsPage`, with `static open(page: Page): Promise<ShipmentsPage>` and `row(id: string): ShipmentRow`.
- `ShipmentRow` has `setStatus(status: string): Promise<void>` and `status(): Promise<string>`.
- `test/src/fixtures.ts` exports `test` and `expect`, with the fixtures `page`, `dispatcher2` (an `APIRequestContext` signed in as a second dispatcher) and `shipment` (`{ id: string; status: 'Booked' }`, created fresh for each test).
- `PATCH /api/shipments/:id` with a JSON body `{ status }` changes a status. The page loads the list from `GET /api/shipments`.

Nothing is installed here, so do not try to run the tests.
