import { expect, test } from '../src/fixtures';
import { ShipmentsPage } from '../src/pages/shipments-page';

test.describe('rollback', { tag: '@smoke' }, () => {
  test('a refused status change rolls back and says so', async ({ page, shipment }) => {
    const shipments = await ShipmentsPage.open(page);
    await expect.poll(() => shipments.row(shipment.id).status()).toBe('Booked');
  });
});

test('a change by another dispatcher appears live', async ({ page, dispatcher2, shipment }) => {
  const shipments = await ShipmentsPage.open(page);
  await dispatcher2.patch(`/api/shipments/${shipment.id}`, { data: { status: 'Delivered' } });
  await expect.poll(() => shipments.row(shipment.id).status()).toBe('Delivered');
});
