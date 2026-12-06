---
description: 'Plans the tests for a new port: one fake and one shared contract suite in test/src, the suite run on the fake in the unit lane and on the real adapter in the integration lane.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

In our TypeScript monorepo, the `billing` package gets a new `PaymentGateway` port. Production uses a `StripePaymentGateway` adapter that calls Stripe over HTTP; the `PayOrder` use case depends on the port. We test with Vitest.

List every test or test-support file to add, one per line, each line starting with `FILE: ` and the path from the package root (for example `FILE: some/path.ts`), followed by `|` and the CI lane that runs it (or `none` for support code). Then stop.
