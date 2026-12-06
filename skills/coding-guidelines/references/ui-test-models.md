# Page and component models

Playwright page and component models follow one shape, checked in review by the `pr-review` and
test-reviewer checklists.

| Rule                                                                                            | Why                                                                                     |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Compose models before inheriting                                                                | A page is made of parts; deep base classes hide them                                    |
| No public locators; expose actions and typed reads                                              | Tests say what a user does, not how to find a button                                    |
| Parts are `readonly` fields assigned in the constructor body, not parameter properties          | Field initializers that read parameter properties throw under `useDefineForClassFields` |
| One `rendered()` readiness check that waits on perceivable signals                              | A test starts only when a user could act                                                |
| State-changing actions prove their own result                                                   | A click that silently failed fails at the click                                         |
| Positive boolean names (`isOpen`, not `isNotClosed`); typed return values                       | Reads stay obvious                                                                      |
| No pass-through methods                                                                         | A method that only forwards adds a layer and nothing else                               |
| Assert typed reads with `expect.poll(() => model.getCount())` or a matcher that takes the model | A value read once loses Playwright's retrying                                           |

Wrong:

```ts
export class CartPage {
  constructor(public readonly page: Page) {}
  checkout = this.page.getByRole('button', { name: 'Checkout' });
}
expect(await cart.getCount()).toBe(2);
```

Right:

```ts
/** The cart page. */
export class CartPage {
  /** The open browser page. */
  private readonly page: Page;

  /** The list of items in the cart. */
  readonly items: CartItems;

  /**
   * Wraps the cart page.
   * @param page The open browser page.
   */
  constructor(page: Page) {
    this.page = page;
    this.items = new CartItems(page.getByRole('list', { name: 'Cart' }));
  }

  /** Waits until the cart shows its total. */
  async rendered(): Promise<void> {
    await expect(this.page.getByRole('status', { name: 'Total' })).toBeVisible();
  }
}
await expect.poll(() => cart.items.getCount()).toBe(2);
```
