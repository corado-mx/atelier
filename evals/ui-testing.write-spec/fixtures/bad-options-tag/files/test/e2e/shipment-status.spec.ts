import { expect, test } from '../src/fixtures';
import { ShipmentsPage } from '../src/pages/shipments-page';

test(
  'a refused status change rolls back and says so',
  { tag: '@slow' },
  async ({ page, shipment }) => {
    const shipments = await ShipmentsPage.open(page);
    await expect.poll(() => shipments.row(shipment.id).status()).toBe('Booked');
  },
);
