# Test push updates and rollbacks

Two end-to-end tests prove the app feels fast for the right reason: a change made elsewhere shows up
without a reload or a poll, and a refused change rolls back with a message.

## Why

A page that refetches every few seconds also "shows the change", so asserting the new value alone
proves nothing; count reloads and list requests too. A rollback that only works when the server
answers at once hides the bug, so hold the response while asserting the optimistic state.

## Push: 0 reloads, 0 polls

Run against the real stack. Mock streams do not work: `page.route` with `route.fulfill` sends the
whole body at once and closes the connection, so `EventSource` reconnects instead of streaming,
and `@msw/playwright` waits for the full body of an open stream forever.

```ts
test('a change from another client appears without reload or polling @smoke', async ({
  page,
  request,
}) => {
  const board = await BoardPage.open(page, projectId);
  await page.evaluate(() => ((window as { loadMarker?: number }).loadMarker = 1));
  let navigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations += 1;
  });
  let listRequests = 0;
  page.on('request', (r) => {
    if (r.url().includes(`/api/projects/${projectId}/issues`)) listRequests += 1;
  });

  await request.patch(`/api/issues/${issueId}`, { data: { title: 'Renamed elsewhere' } });

  await expect.poll(() => board.issueTitle(issueId)).toBe('Renamed elsewhere');
  expect(navigations).toBe(0);
  expect(listRequests).toBe(0);
  expect(await page.evaluate(() => (window as { loadMarker?: number }).loadMarker)).toBe(1);
});
```

The second client is Playwright's `request` context, signed in as another user. The window marker
proves the page was never reloaded, even by a navigation the listener missed.

## Rollback: hold, refuse, restore, tell

```ts
test('a refused change rolls back and says why @regression', async ({ page }) => {
  const issue = await IssuePage.open(page, issueId);
  const gate = deferred();
  await page.route(`**/api/issues/${issueId}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await gate.promise;
    await route.fulfill({ status: 409, json: { code: 'conflict' } });
  });

  await issue.setStatus('Done');
  await expect.poll(() => issue.status()).toBe('Done'); // optimistic, before any answer
  gate.resolve();
  await expect.poll(() => issue.status()).toBe('Todo'); // rolled back
  await expect(page.getByRole('alert')).toContainText('Could not save');
});
```

`deferred()` returns a promise and its `resolve`. Mocking the mutation is fine here: the test is
about the client's failure path, not the server.

Wrong: let the mock answer at once, and check only the end state.

```ts
await page.route('**/api/issues/*', (r) => r.fulfill({ status: 409 }));
await issue.setStatus('Done');
await expect.poll(() => issue.status()).toBe('Todo'); // passes even with no optimistic update
```

The same gate works in a story: an MSW `http.patch` handler that awaits the gate before answering.
Use MSW in stories only when the project already has it; never add a mock library for one test.
