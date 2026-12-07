---
name: coding-guidelines
description: Applies the corado-mx coding guidelines for TypeScript code, CLI commands, tests, security gates and UI test models, and names the lint rule or check that enforces each. Use when writing, changing or reviewing TypeScript in a corado-mx repo, adding a CLI command, writing tests or Playwright page models, or when lint flags one of these rules. Not for repository layout, branch or PR rules, or dependency versions.
---

# Coding guidelines

These rules hold in every corado-mx package. A machine enforces most of them; this skill says what
the rule is, why, and which check fails when it is broken. When the check and this text disagree,
the check wins: read the repo's lint config, not a copy of it. The checks ship as
`@corado-mx/eslint-config`, `@corado-mx/tsconfig`, `@corado-mx/dependency-cruiser-config`,
`@corado-mx/knip-config` and `@corado-mx/prettier-config`, with a fixture test per rule.

## Before writing code

1. Read the repo's `AGENTS.md` for its check command (`pnpm check` runs typecheck, lint, format check,
   unused code, tests and secret scan; `pnpm check:changed` runs them for touched packages).
2. Write the code to the rules below from the first line. Fixing lint after the fact costs more.
3. Open the reference for a rule when you need its wrong and right examples.

## TypeScript

| Rule                                                                                                                                                                  | Enforced by                                                                                                                 | Reference                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| No `enum`; use an `as const` object and a union type                                                                                                                  | ESLint `no-restricted-syntax` (`TSEnumDeclaration`)                                                                         | [no-enum](references/no-enum.md)                       |
| No `#private` fields or methods; use `private` or `protected`                                                                                                         | ESLint `no-restricted-syntax` (`PrivateIdentifier`)                                                                         | [no-private-fields](references/no-private-fields.md)   |
| No runtime namespaces                                                                                                                                                 | `@typescript-eslint/no-namespace`                                                                                           |                                                        |
| No default exports (tool config files exempt)                                                                                                                         | ESLint `no-restricted-exports` (`restrictDefaultExports`)                                                                   | [no-default-exports](references/no-default-exports.md) |
| No export lists or re-exports; export at the declaration                                                                                                              | ESLint `no-restricted-syntax` (`ExportNamedDeclaration[declaration=null]`, `ExportAllDeclaration`)                          | [no-export-lists](references/no-export-lists.md)       |
| JSDoc with a description on every class, constructor, method (private too), function, named arrow function, class field, and exported type and its members, in `src/` | `jsdoc/require-jsdoc` (`exemptEmptyConstructors: false`, `contexts` for fields, arrows, types), `jsdoc/require-description` | [jsdoc-everywhere](references/jsdoc-everywhere.md)     |
| No `any`, no unsafe casts (`as const` is fine)                                                                                                                        | typescript-eslint `strict-type-checked`; `consistent-type-assertions: never` in `src/`                                      | [no-any-or-casts](references/no-any-or-casts.md)       |
| A disable or `@ts-` comment always gives a reason                                                                                                                     | `eslint-comments/require-description`, `ban-ts-comment`, unused disables reported as errors                                 | [disable-reasons](references/disable-reasons.md)       |
| Prefer type guards, discriminated unions and `satisfies`                                                                                                              | review                                                                                                                      | [no-any-or-casts](references/no-any-or-casts.md)       |
| Prettier formatting                                                                                                                                                   | `prettier --check`                                                                                                          |                                                        |
| No unused files, exports or dependencies                                                                                                                              | knip, in default and `--production` mode                                                                                    |                                                        |
| No circular imports                                                                                                                                                   | dependency-cruiser                                                                                                          |                                                        |

Constructor parameter properties (`constructor(private readonly db: Db)`) are allowed: the
composition root relies on them, which is why `enum` is banned by a lint rule and not by
`erasableSyntaxOnly`. Page and component models are the exception: they assign `readonly` parts in
the constructor body (see UI test models below).

## CLI commands

Every command is `parse` (pure, returns every refusal at once) → `preflight` (read-only, writes
nothing when it refuses) → `run` → `print`. Every command takes `--json` and `--dry-run`. Inputs come
as `--x`, `--x-file` and `--x-stdin`, and a flag has the same kind in every command. `--json` prints
one envelope, `{ ok, command, data, refusals, warnings }`. Exit codes: 0 success, 1 refused or a
check failed, 2 usage error, 3 internal error. Details and the interface:
[cli-commands](references/cli-commands.md). Enforced by the CLI contract tests.

## Tests

| Rule                                                                                  | Enforced by                                                                                                               |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Tests never touch real config, cache or `.env`; temp folders are cleaned in `finally` | shared Vitest setup file that clears credentials and git variables; a helper that fails on writes outside the temp folder |
| Fakes fail loudly on any method the test did not configure                            | the fakes themselves                                                                                                      |
| A test fails if a refusal, guard, cleanup or flag check is removed                    | review; mutation testing on CLI guards later                                                                              |
| Docs, demos and skills are tested offline                                             | CI                                                                                                                        |

Wrong and right: [test-isolation](references/test-isolation.md). Folder layout and test kinds belong
to the `repo-conventions` skill.

## Security gates

| Rule                                 | Enforced by                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| No secrets in git or packages        | gitleaks, plus a pack check that refuses `.env` and credential files in a tarball |
| Same gates locally and in CI         | `pnpm check` locally; one aggregate `check` job in CI                             |
| A PR never opens with a failing gate | run `pnpm check` before opening it                                                |

## UI test models

Page and component models compose before inheriting, expose no public locators, assign `readonly`
parts in the constructor body, have one `rendered()` readiness check on perceivable signals, prove
the result of every state-changing action, use positive boolean names and typed return values, and
add no pass-through methods. Assert typed reads with `expect.poll(() => model.getCount())`, never a
plain `expect` on a value read once. Enforced in review by the `pr-review` checklist. Wrong and right:
[ui-test-models](references/ui-test-models.md).

## Check

Run the repo's lint and type gates (`pnpm check`, or `pnpm lint` and `pnpm typecheck`). They must
exit 0 with zero warnings.

If the repo does not use `@corado-mx/eslint-config` yet, also run this skill's scanner by its full path
on the files you changed:

```sh
node <this-skill-folder>/scripts/scan-ts.mjs <files-or-folders> --json
```

It fails on `enum`, `#private`, namespaces, default exports, export lists, `any`, type assertions
other than `as const`, a disable or `@ts-` comment without a reason, and a declaration with no JSDoc
block above it. Fix each finding; a disable comment with a reason is the only accepted exception.
