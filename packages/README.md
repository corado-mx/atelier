# Shared configs

The packages that enforce the corado-mx coding guidelines in every repository. atelier lints,
type-checks and tests itself with them.

| Package                                | Import                                               | Gives                                                                                |
| -------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `@corado-mx/eslint-config`             | `base` from `.`; `reactQuery` from `./react-query`   | ESLint flat configs. `reactQuery` is `base` plus the TanStack Query rules            |
| `@corado-mx/tsconfig`                  | `"extends": "@corado-mx/tsconfig/base.json"`         | strict compiler options for Node 26, ES2025, `nodenext`                              |
| `@corado-mx/dependency-cruiser-config` | `depcruiseConfig` (or `forbidden`)                   | no circular imports; `src` never imports `test`; a test kind imports only `test/src` |
| `@corado-mx/prettier-config`           | `"@corado-mx/prettier-config"` in `.prettierrc.json` | the Prettier options                                                                 |
| `@corado-mx/knip-config`               | `knipOptions`, `knipWorkspace`                       | strict knip options and the `src` and `test` entries                                 |
| `@corado-mx/ci-template`               | `src/template/`, `src/package-scripts.json`          | the zero-warning CI workflow and the files that wire up the configs above            |

## Set up a repository

Until `atelier install` does it:

1. Add exact dev dependencies:
   - the five config packages, and `@corado-mx/ci-template` for its `corado-check-workflows`
     command
   - the tools they run, at the versions in atelier's `pnpm-workspace.yaml` catalog
   - `typescript` 6.0, because typescript-eslint does not accept 7 yet
2. Copy `src/template/` from `@corado-mx/ci-template` into the repository root, `.github/` included.
3. Add the scripts in `src/package-scripts.json` to `package.json`, plus a `test` script. Set
   `engines.node` and `packageManager`; the setup action reads both.
4. Use `reactQuery` in `eslint.config.js` in an app that uses TanStack Query.

The template's `tsconfig.json` fits code that Node runs as TypeScript with no build step:

- it type-checks root `*.config.ts` files, which type-aware lint needs
- imports name the `.ts` file
- `erasableSyntaxOnly` bans syntax Node cannot strip, such as parameter properties

Each CI job fails on any warning:

- install fails on a `WARN` line
- each script in `package-scripts.json`, and `test`
- audit, deprecations and duplicate dependencies
- actionlint, zizmor and gitleaks
- the `check` gate fails unless every job passed, and on any warning annotation

## Rules and their checks

Each rule has a fixture that breaks it and a test that expects the failure; files that break
nothing must pass. The table of expected findings is
`eslint-config/test/src/fixtures/project/expected.json`.

| Rule                                                                             | Enforced by                                                                                                   |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| No `enum`                                                                        | `no-restricted-syntax` (`TSEnumDeclaration`)                                                                  |
| No `#private` fields or methods                                                  | `no-restricted-syntax` (`PrivateIdentifier` keys)                                                             |
| No runtime namespaces                                                            | `@typescript-eslint/no-namespace`                                                                             |
| No default exports (tool config files exempt)                                    | `no-restricted-exports` with every `restrictDefaultExports` option                                            |
| No export lists, re-exports or `export *`                                        | `no-restricted-syntax` (`ExportNamedDeclaration[declaration=null]`, `ExportAllDeclaration`)                   |
| JSDoc with a description in `src/`, private members too                          | `jsdoc/require-jsdoc`, `jsdoc/require-description`                                                            |
| No `any`, no unsafe casts in `src/` (`as const` allowed)                         | `strict-type-checked`; `consistent-type-assertions: never`                                                    |
| A reason on every disable; a ticket on every `@ts-` comment                      | `eslint-comments/require-description`; `ban-ts-comment` (`@ts-expect-error COR-1: why`); unused disables fail |
| No circular imports; test code stays out of `src`                                | dependency-cruiser                                                                                            |
| No unused files, exports or dependencies                                         | knip, default and `--production`                                                                              |
| Node globals only; a misspelled global fails (JavaScript)                        | `no-undef` with the `globals` package's Node set                                                              |
| No `refetchInterval` other than `false` (`reactQuery`)                           | `no-restricted-syntax`                                                                                        |
| No `ensureQueryData`, `prefetchQuery`, `fetchQuery`, called or destructured      | `no-restricted-syntax`                                                                                        |
| No `onMutate` without a real `onError` beside it, unless a spread may supply one | `no-restricted-syntax`                                                                                        |

JavaScript files get every rule that needs no type information. Type-aware rules run on TypeScript.

`ci-template/test/functional/scratch-repo.test.js` packs every package with `pnpm pack`, installs
the tarballs into a new repository in a temp folder, and runs the template's CI commands there. They
pass on clean code, fail on each kind of break, and the installed ESLint config reports the same
findings as the fixture table.

## Release

`.github/workflows/release.yml` packs every package and stages each version that is not on npm yet
with `npm stage publish`, through trusted publishing (OIDC). No npm token exists anywhere. Each
staged version waits for an owner's approval on npm with 2FA. npm adds provenance on its own for a
public package built in a public repository.

The `pack` job runs only when the repository variable `NPM_TRUSTED_PUBLISHING` is `true`. That
variable is an on/off switch, not a security gate. The gates are the `npm` environment's required
reviewer, which approves each `publish` run, and npm's stage approval with 2FA. `publish` runs only
when `pack` found a version that is not on npm. A staged version that waits for approval looks new
to `npm view`, so the next run tries it again, and the job treats "already staged" as done.

Done: the environment `npm` exists in `corado-mx/atelier`, with a required reviewer and deployment
branches limited to `main`.

The owner's steps, in order:

1. On npmjs.com, create the `corado-mx` organization, so the `@corado-mx` scope exists.
2. Reserve each of the six names, because npm sets up a trusted publisher on an existing package
   only. In an empty folder, write a `package.json` with the package's `name`, `"version": "0.0.0"`
   and `"license": "MIT"`. Run `npm publish --access public` there, signed in with 2FA.
3. On each package's npm page, add a trusted publisher for GitHub Actions:
   - organization `corado-mx`, repository `atelier`
   - workflow `release.yml`, environment `npm`
   - keep the default, which allows `npm stage publish` only
4. On each package's npm page, set publishing access to "Require two-factor authentication and
   disallow tokens". Sign out of npm on the machine used in step 2.
5. Set the repository variable `NPM_TRUSTED_PUBLISHING` to `true`, then run the workflow by hand.
   A trusted publisher expires unless it publishes within 2 days of step 3.
6. Approve each staged 0.1.0 with `npm stage approve <stage-id>` or on the website. Then run
   `npm deprecate <name>@0.0.0 "placeholder"` for each package.

A version bump is a change to `version` in the package's `package.json`, made in a pull request.
Changesets, which the design names for versioning, is not set up yet.
