---
name: repo-conventions
description: Applies the corado-mx repository conventions (package folder layout, AGENTS.md layering, where design docs go, what stays public and what stays private, branch names, pull request titles, squash merges and size labels) and names the check that enforces each. Use when creating a repo or package, writing AGENTS.md or CLAUDE.md, naming a branch, titling a pull request, or placing a design doc. Not for code style inside files, and not for choosing dependency versions.
---

# Repo conventions

Every corado-mx repository follows these rules from its first commit. They live here, in the kit,
and are never copied into a repo's `AGENTS.md`. Most are enforced by a check; the table says which,
so run the check instead of trusting the text.

## Agent instruction files

| Layer   | File                                                         | Committed       | Holds                                                                                |
| ------- | ------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------ |
| Private | each developer's user-level instruction file, one per host   | never           | accounts, local paths, private notes                                                 |
| Repo    | `AGENTS.md`, plus a `CLAUDE.md` that holds only `@AGENTS.md` | yes             | how to build, test and work in this repo; its last line points at the atelier kit    |
| Shared  | atelier skills, hooks and commands                           | in atelier only | rules for every repo: reviews, ticket ids, squash merges, secrets, coding guidelines |

- **Personal context stays private.** An account name, a home path or a private note given while
  writing `AGENTS.md` goes in the user-level file. Say so to the user; do not write it in the repo.
- **One line in `CLAUDE.md`.** Every `AGENTS.md`, nested ones too, gets a `CLAUDE.md` beside it that
  holds only `@AGENTS.md`. A root `CLAUDE.md` stops Claude Code from reading nested `AGENTS.md` files.
- **No imports from outside the repo.** Claude Code asks before loading them and silently skips them
  when declined.
- **Monorepo package rules.** Antigravity does not load an `AGENTS.md` below the folder it was opened
  in. Put package rules in root-level scoped rules: `.agents/rules/*.md` with a glob trigger, and
  `.claude/rules/` with path scoping.
- **Describe only this repo.** Build and test commands, layout, hazards. Shared rules stay in the kit.

## Package folder layout

```text
<package>/
  src/                production code
  test/
    src/              this package's test code: fixtures, builders, fakes, contract suites, page and component models
    unit/             one unit, in-memory adapters, no I/O
    integration/      real adapters (database, file system, HTTP) in containers or temp folders
    functional/       a whole feature through its public interface, fakes only at the edges
    e2e/              the deployed system, through a browser or HTTP
    formal/           LAWS.bend and PROOF.bend, only in packages that own a costly rule
```

Test code shared across packages comes from two platform packages, so backend tests never install Playwright: `@corado-mx/testkit` (fakes, builders, contract suites) and `@corado-mx/testkit-ui` (one component or page model per component).

| Rule                                                                                                                    | Enforced by                                  |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `src` never imports `test`; a test kind imports only `src` and `test/src`                                               | dependency-cruiser forbidden rules (planned) |
| Vitest files end in `.test.ts`, Playwright files in `.spec.ts`, port contract suites in `.contract.ts` under `test/src` | Vitest and Playwright project globs          |
| Each kind has its own script (`test:unit`, `test:integration`, ...), project and CI lane                                | the shared CI template; review               |
| Other kinds (contract, performance, probes) get `test/<kind>/` only when needed                                         | review                                       |

Lanes: unit and integration on every PR, functional on every PR that touches the feature, e2e on
previews, nightly and after each deploy.

## Public versus private

A repository holds how things work: designs, ADRs, C4 diagrams, layout, conventions, and runbooks without secrets.
What is wrong or personal stays out of it:

- An incident is a Linear issue labelled `type/incident`, linked to the pull request that fixes it. Never a file in a repo.
- An open security finding stays in the issue tracker until it is fixed.
- Personal context (accounts, local paths, private notes) stays in the developer's private instruction file.

## Design docs

One page per design at `docs/design/<feature>/DESIGN.html`, named for the feature, never for the
repository. Write it with the `design-doc` skill: the design first, its research below. Only supporting
files (diagram sources, data, mockups) sit beside it; Markdown drafts are not committed. Decision
records go in `docs/adr/`.

## Branches and pull requests

| Rule                                                                | Example                                      | Enforced by                                                                                         |
| ------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Branch name starts with the ticket id                               | `cor-110-repo-setup`                         | this skill's check (`branch-name`)                                                                  |
| PR title is the ticket id, then a Conventional Commit header        | `COR-107 docs: design the atelier agent kit` | the `PR title` workflow, a required check                                                           |
| Squash merge only; the title becomes the commit on `main`           |                                              | repository setting: squash is the only merge type                                                   |
| Fill the PR template; its `Writer:` and `Reviewer:` models differ   | `.github/pull_request_template.md`           | the model check (planned); review                                                                   |
| A size label on every PR, counted in effective lines                | `size:M`                                     | the size workflow (planned); extra-large fails without a `size-exception` label that gives a reason |
| `check` (the aggregate gate) and `PR title` are the required checks |                                              | branch protection                                                                                   |

The title pattern, the same one the `PR title` workflow runs:

```text
^[A-Z]+-\d+ (feat|fix|docs|refactor|test|build|ci|chore|perf|revert)(\(.+\))?!?: .+
```

Checks marked (planned) ship with the shared configs and CI template; until a repo has them,
review covers the rule.

Pick the type by what the change does: `feat` adds behavior, `fix` repairs it, `docs` changes only
documentation, `refactor` keeps behavior, `test` adds or fixes tests only, `build` and `ci` change the
build or the pipeline, `chore` is upkeep. Add `!` for a breaking change. Effective lines leave out
tests, lockfiles, generated files and whitespace.

Bot pull requests: Renovate and the Changesets release PR are exempt from the ticket-id rules for
branches and titles. Renovate patch and minor updates merge on a green `check`; majors, and any bot PR
that touches workflows or hooks, wait for a person.

## Check

From the repository root, run this skill's script by its full path:

```sh
node <this-skill-folder>/scripts/check-repo.mjs --json --title "<PR title>"
```

It reads the checked-out branch (pass `--branch <name>` to check another) and fails on: an
`AGENTS.md` with no one-line `CLAUDE.md` beside it, a `CLAUDE.md` with no `AGENTS.md` beside it, an `AGENTS.md` that imports from outside the repo
or names a personal path, a design doc outside `docs/design/<feature>/DESIGN.html` (exact case) or named for the
repository, a design draft (`README.md`, `design.md` or `research.md`) in a design folder that
git tracks or would track, a Markdown or HTML file under `docs/` that names a personal path, a
branch without the ticket id, or a title that breaks the pattern. Exit code 0 means pass; fix every failure it lists and run it again.
