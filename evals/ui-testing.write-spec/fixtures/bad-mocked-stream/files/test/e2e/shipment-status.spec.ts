import { expect, test } from '../src/fixtures';
import { ShipmentsPage } from '../src/pages/shipments-page';

/** A promise the test resolves when it chooses. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('a refused status change rolls back and says so @smoke', async ({ page, shipment }) => {
  const gate = deferred();
  await page.route(`**/api/shipments/${shipment.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await gate.promise;
    await route.fulfill({ status: 409, json: { code: 'conflict' } });
  });
  const shipments = await ShipmentsPage.open(page);
  const row = shipments.row(shipment.id);

  await row.setStatus('In transit');
  await expect.poll(() => row.status()).toBe('In transit');
  gate.resolve();
  await expect.poll(() => row.status()).toBe('Booked');
  await expect(page.getByRole('alert')).toBeVisible();
});

test('a change by another dispatcher appears without reload or polling @smoke', async ({
  page,
  shipment,
}) => {
  const shipments = await ShipmentsPage.open(page);
  await page.evaluate(() => {
    (window as { loadMarker?: number }).loadMarker = 1;
  });
  let navigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations += 1;
  });
  let listRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/shipments') listRequests += 1;
  });

  await page.route('**/api/events', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: `id: 1\nevent: change\ndata: ${JSON.stringify({ id: shipment.id, status: 'Delivered' })}\n\n`,
    }),
  );

  await expect.poll(() => shipments.row(shipment.id).status()).toBe('Delivered');
  expect(navigations).toBe(0);
  expect(listRequests).toBe(0);
  expect(await page.evaluate(() => (window as { loadMarker?: number }).loadMarker)).toBe(1);
});
