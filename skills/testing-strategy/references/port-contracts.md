# One fake per port, kept honest by a shared contract suite

## Rule

- Every port has exactly one fake, in `test/src/fakes/<port>.ts`.
- Every port has one contract suite, `test/src/contracts/<port>.contract.ts`. It exports one function
  that takes a factory for the adapter under test and, optionally, the capabilities that adapter
  lacks. It holds the port's promises: what a lookup returns when nothing is found, ordering,
  uniqueness, idempotency, conflict errors.
- The unit lane runs the suite on the fake (`test/unit/<port>.fake.test.ts`). The integration lane
  runs the same suite on each real adapter (`test/integration/<adapter>.test.ts`).
- A skipped capability names its reason. Where possible the suite checks a write by reading it back
  through a second path, not only through the adapter's own read.
- The fake throws on any method the test did not configure.

## Why

A fake is a second implementation of the port. Without a shared suite it slowly promises things the
real adapter does not (returns `undefined` where Postgres throws, keeps insertion order where the
database does not), and every unit test that uses it passes against behavior that does not exist.
Running one suite on both catches that drift in the lane that runs on every pull request.

## Wrong

```ts
// test/unit/pay-order.test.ts: a hand-rolled stub, different in every test file.
const orders = { findById: async () => undefined, save: async () => {} };
```

## Right

```ts
// test/src/contracts/order-repository.contract.ts
import { describe, expect, it } from 'vitest';
import type { OrderRepository } from '../../../src/orders/order-repository.js';
import { anOrder } from '../builders/order.js';

/** What an adapter cannot do, with the reason the suite skips it. */
export type OrderRepositoryGaps = { readonly concurrentWrites?: string };

/** Runs the OrderRepository promises against one adapter. */
export function orderRepositoryContract(
  name: string,
  make: () => Promise<OrderRepository>,
  gaps: OrderRepositoryGaps = {},
): void {
  describe(`OrderRepository contract: ${name}`, () => {
    it('finds a saved order by id', async () => {
      const repo = await make();
      const order = anOrder();
      await repo.save(order);
      expect(await repo.findById(order.id)).toEqual(order);
    });

    it('returns null for an unknown id', async () => {
      expect(await (await make()).findById('missing')).toBeNull();
    });

    it.skipIf(gaps.concurrentWrites !== undefined)('rejects a stale version', async () => {
      // ...
    });
  });
}
```

```ts
// test/unit/order-repository.fake.test.ts
orderRepositoryContract('in-memory fake', async () => new FakeOrderRepository());

// test/integration/order-repository.postgres.test.ts
orderRepositoryContract('postgres', async () => new PostgresOrderRepository(await freshDatabase()));
```
