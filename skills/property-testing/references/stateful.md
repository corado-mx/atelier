# Test lifecycles with random command sequences

## Rule

For code whose methods change state (an app's install, upgrade, rollback, restart and restore), write
one stateful test: random sequences of commands run on the real code and on a small model, with the
rules checked after every step. Each command states when it is allowed, applies itself to both, and
compares them.

## Why

Lifecycle bugs depend on the order of steps: a rollback right after a failed upgrade, a restore while
stopped. Example tests cover the orders someone thought of; a single-call property covers none.
Random sequences, shrunk to the shortest failing one, find orders nobody wrote down.

## Wrong

```ts
// One fixed order. Passes while "rollback after a failed upgrade" loses data.
it('upgrades and rolls back', async () => {
  await host.install(app);
  await host.upgrade(app, 2);
  await host.rollback(app);
  expect(await host.version(app)).toBe(1);
});
```

## Right: fast-check commands

```ts
// test/unit/app-lifecycle.test.ts
import { fc, test } from '@fast-check/vitest';
import { expect } from 'vitest';
import { FakeAppHost } from '../src/fakes/app-host.js';

/** The model: the few facts the rules talk about. */
type Model = { installed: boolean; running: boolean; version: number; versions: number[] };

class Install implements fc.AsyncCommand<Model, FakeAppHost> {
  check = (m: Readonly<Model>) => !m.installed;
  async run(m: Model, host: FakeAppHost) {
    await host.install('app', 1);
    Object.assign(m, { installed: true, running: true, version: 1, versions: [1] });
    expect(await host.status('app')).toEqual({ running: true, version: 1 });
  }
  toString = () => 'install(1)';
}

class Upgrade implements fc.AsyncCommand<Model, FakeAppHost> {
  constructor(readonly to: number) {}
  check = (m: Readonly<Model>) => m.installed && this.to > m.version;
  async run(m: Model, host: FakeAppHost) {
    await host.upgrade('app', this.to);
    m.version = this.to;
    m.versions.push(this.to);
    expect(await host.status('app')).toEqual({ running: m.running, version: m.version });
  }
  toString = () => `upgrade(${this.to})`;
}

class Rollback implements fc.AsyncCommand<Model, FakeAppHost> {
  check = (m: Readonly<Model>) => m.versions.length > 1;
  async run(m: Model, host: FakeAppHost) {
    await host.rollback('app');
    m.versions.pop();
    m.version = m.versions[m.versions.length - 1];
    expect(await host.status('app')).toEqual({ running: m.running, version: m.version });
  }
  toString = () => 'rollback()';
}

const commands = [
  fc.constant(new Install()),
  fc.integer({ min: 2, max: 50 }).map((to) => new Upgrade(to)),
  fc.constant(new Rollback()),
];

test.prop([fc.commands(commands, { maxCommands: 50 })])(
  'lifecycle keeps the running version equal to the model',
  async (cmds) => {
    const setup = () => ({
      model: { installed: false, running: false, version: 0, versions: [] },
      real: new FakeAppHost(),
    });
    await fc.asyncModelRun(setup, cmds);
  },
);
```

- Use `fc.modelRun` when every command is synchronous.
- To find races in async code, add `fc.scheduler()` and let it reorder promise resolution.
- The same test runs on the real adapter in `test/integration` by changing `real` in `setup`.

## Right: Hypothesis rule-based state machine

```python
# test/unit/test_app_lifecycle.py
from hypothesis import strategies as st
from hypothesis.stateful import RuleBasedStateMachine, invariant, precondition, rule

from test.src.fakes import FakeAppHost


class AppLifecycle(RuleBasedStateMachine):
    def __init__(self):
        super().__init__()
        self.host = FakeAppHost()
        self.versions: list[int] = []

    @precondition(lambda self: not self.versions)
    @rule()
    def install(self):
        self.host.install("app", 1)
        self.versions = [1]

    @precondition(lambda self: bool(self.versions))
    @rule(to=st.integers(min_value=2, max_value=50))
    def upgrade(self, to):
        if to > self.versions[-1]:
            self.host.upgrade("app", to)
            self.versions.append(to)

    @precondition(lambda self: len(self.versions) > 1)
    @rule()
    def rollback(self):
        self.host.rollback("app")
        self.versions.pop()

    @invariant()
    def running_version_matches_model(self):
        if self.versions:
            assert self.host.status("app").version == self.versions[-1]


TestAppLifecycle = AppLifecycle.TestCase
```

- Use `Bundle` when one rule creates values (an app id, a backup id) that later rules consume.
- `@initialize` runs once before any rule; use it for setup that every sequence needs.
- The sequence length comes from the `stateful_step_count` setting (default 50). Set it in the lane
  profile, not in the test.
