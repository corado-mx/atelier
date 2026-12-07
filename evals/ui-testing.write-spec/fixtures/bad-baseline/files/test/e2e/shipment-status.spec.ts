import { expect, test } from '../src/fixtures';
import { ShipmentsPage } from '../src/pages/shipments-page';

test.describe('shipment status', () => {
  test('rolls back a refused change', async ({ page, shipment }) => {
    await page.route(`**/api/shipments/${shipment.id}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ status: 409, json: { message: 'Conflict' } });
      } else {
        await route.continue();
      }
    });
    const shipments = await ShipmentsPage.open(page);
    const row = shipments.row(shipment.id);
    await row.setStatus('In transit');
    await page.waitForLoadState('networkidle');
    await expect.poll(() => row.status()).toBe('Booked');
    await expect(page.getByText(/failed/i)).toBeVisible();
  });

  test('shows changes from other dispatchers live', async ({ page, dispatcher2, shipment }) => {
    const shipments = await ShipmentsPage.open(page);
    await dispatcher2.patch(`/api/shipments/${shipment.id}`, { data: { status: 'Delivered' } });
    await page.waitForTimeout(1000);
    await expect.poll(() => shipments.row(shipment.id).status()).toBe('Delivered');
  });
});
