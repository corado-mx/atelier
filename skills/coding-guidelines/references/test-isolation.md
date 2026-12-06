# Tests never touch real config, cache or `.env`

Each test works in its own temp folder, with credentials and git variables cleared from the
environment, and cleans up in `finally` (or with `using` and a disposable helper).

**Why.** A test that reads the developer's real config passes on one machine and fails in CI, and a
test that writes there can destroy real data or leak a secret into a snapshot.

**Enforced by** a shared Vitest setup file that clears credentials and git variables before every
test, a helper that fails when a test writes outside its temp folder, and fakes that fail loudly on
any method the test did not configure.

| Also required                                                                      | Enforced by                                  |
| ---------------------------------------------------------------------------------- | -------------------------------------------- |
| A test fails if a refusal, guard, cleanup or flag check is removed                 | review; mutation testing on CLI guards later |
| Docs, demos and skills are tested offline                                          | CI                                           |
| A bug fix starts with a test that fails without the fix (the PR's regression line) | the PR template; review                      |

Wrong:

```ts
it('saves the token', () => {
  saveToken('abc');
  expect(readFileSync(join(homedir(), '.config/app/token'), 'utf8')).toBe('abc');
});
```

Right:

```ts
it('saves the token in the config folder it is given', () => {
  const dir = mkdtempSync(join(tmpdir(), 'token-'));
  try {
    saveToken('abc', { configDir: dir });
    expect(readFileSync(join(dir, 'token'), 'utf8')).toBe('abc');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
```
