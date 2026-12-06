# Planning and agent workflow

We read ten public collections for how they plan work, write tickets, delegate to subagents, route models, review code, hand work over, and test their own skills. The strong collections agree on one shape. Planning is a chain of small skills (interview, spec, tickets, implement, review) whose state lives in the issue tracker and in files, not in the chat. Work moves between agents as written briefs, never as session history. Reviewers get a fresh context, ideally a different model provider, and must prove each finding. Model choice sits in one per-role config file, not in skill text. "Done" is a declared list of outputs that a hook can check. The best of them also measure outcomes: gstack dropped a routing rule that made agents follow its steps far more often but fixed no more bugs. None of the collections ships a real Linear adapter, and Linear publishes no `SKILL.md` collection of its own: its official Claude Code plugin is one MCP server entry, and the "skills" in its docs are an in-product feature of Linear Agent. That adapter is the main thing atelier must write.

## Collections examined

| Collection | What it has for this area | License | What we read |
|---|---|---|---|
| [mattpocock/skills][mp] (Matt Pocock) | Router with phase boundaries, interview, spec, tickets, multi-session decision maps, triage, implement, two-axis review, retro, handoff, a guide to writing skills | MIT | `ask-matt` + `PHASE-BOUNDARIES.md`, `grilling`, `to-spec`, `to-tickets`, `wayfinder`, `triage` + `AGENT-BRIEF.md`, `code-review`, `implement`, `implement-spec`, `retro`, `handoff`, `research`, `writing-for-agents` (both files), `setup-matt-pocock-skills` + tracker templates, `in-progress/chief-of-staff`, `CLAUDE.md`, `SCOPE.md`, `.agents/invocation.md`, ADR 0001, several `.out-of-scope` records, `scripts/check-frontmatter.mjs` |
| [garrytan/gstack][gs] (Garry Tan) | Plan reviews by role, pre-landing review with specialist subagents, skill contracts checked by a Stop hook, a driver file for unattended shipping, a skill-writing skill | MIT, plus `NOTICE.md` for derived parts | `review/SKILL.md` and `.tmpl`, `review/sections/review-army.md`, `review/gate-integrity.md`, `plan-eng-review/SKILL.md`, `write-skill/SKILL.md`, `ship/DRIVER.md.tmpl`, `docs/skill-routing-and-contracts.md`, `hosts/agy.ts`, `model-overlays/claude.md`. `codex/SKILL.md` only in outline. |
| [cursor/plugins][cp]: pstack (Lauren Tan), advisor, orchestrate, thermos (Cursor) | Per-role model config, worker contract, multi-model review and design panels, advisor with hooks, handoff and verifier formats | MIT per plugin; no root `LICENSE` file, so root `scripts/` are learn-only | pstack `setup-pstack`, `poteto-mode` + `worker.md` + playbooks, `interrogate`, `arena`, `swarm`, `architect`, `show-me-your-work`, `agents/poteto-agent.md`, `docs/harness/claude-code.md`; advisor skill, agent, hooks and briefing template; orchestrate `handoffs.md`, `verifier.md`, `failure-handoff.md`; thermos review skills and agent |
| [t3dotgg/tstack][ts] (Theo Browne) | Cross-provider review loops, PR filing and comments, autonomous ship with escalation, stale-PR rebasing, credit-preserving takeover | MIT | All ten skills: `council`, `sol-loop`, `file-pr`, `leaving-pr-comments`, `babysit-pr`, `full-send`, `full-stop`, `modernize`, `catch-up`, `takeover`; README |
| [pingdotgg/t3code][t3] | Five skills (one shipped, four repo-internal), a short root `AGENTS.md`, three budgeted review agents, eval suites for agent-facing text | MIT | `AGENTS.md`, `CLAUDE.md`, `.macroscope/` agents and `approvability.md`, `evals/README.md` and two suite READMEs, `skills/t3-workflows/SKILL.md` (first part) |
| [obra/superpowers][sp] (Jesse Vincent) | Design gate, plans, subagent-driven execution with a ledger, a fix loop, requesting and receiving review, writing and testing skills | MIT | `brainstorming`, `writing-plans`, `subagent-driven-development` (skill, prompts, `references/`, `scripts/`), `requesting-code-review` + `code-reviewer.md`, `receiving-code-review`, `writing-skills` + `testing-skills-with-subagents.md`, `tests/skill-size`, `docs/testing.md`, `RELEASE-NOTES.md`, two design specs, the Antigravity tool map |
| [citypaul/.dotfiles][cpd] (Paul Hammond) | Multi-lens panel review, independent cross-provider review, path-classified PR readiness, a learnings router | MIT, with nested notices in some skill folders (none in the ones cited here) | `panel-review` + `references/pr-readiness.md`, `double-check`, `agents/learn.md`, root `LICENSE` |
| [anthropics/skills][as] | `skill-creator`: write, test and tune a skill | Apache-2.0 (per skill) | `skill-creator/SKILL.md`, `scripts/quick_validate.py`, file list |
| [anthropics/claude-plugins-official][cpo] | `code-review` and `feature-dev` commands, `pr-review-toolkit` agents, the Linear plugin | Apache-2.0 | `code-review` command and README, `feature-dev` command (first phases) and agents, `pr-review-toolkit` command and agents, `.github/scripts/validate-frontmatter.ts`, `external_plugins/linear/*` |
| [microsoft/playwright][pw] | Planner, generator and healer test agents | Apache-2.0 | The three `*.agent.md` files |
| Linear documentation | MCP setup, example prompts, advice on writing issues for agents | Not open licensed: link and learn only | [MCP server][lin-mcp], [Linear Agent][lin-agent], [cloud coding agent][lin-code] |

## Best patterns

1. **Build the workflow as a chain of small skills, and give people one router that knows the boundaries.** Each step (interview, spec, tickets, implement, review) is its own short skill. Skills that only a person should start are user-invoked, so their descriptions cost no context. One router maps the flow. `ask-matt` keeps interview, spec and tickets in one unbroken planning window so each step reads the earlier thinking first-hand, then runs each ticket in a fresh window. At every boundary it walks one ordered list: continue, clear, hand off, subagent, compact. Compacting comes last because it swaps a primary source for a lossy summary. See [`ask-matt`][mp-ask], [`PHASE-BOUNDARIES.md`][mp-phase], [`invocation.md`][mp-inv].

2. **Keep the tracker behind one adapter file.** Skills say "publish to the issue tracker". A setup skill writes `docs/agents/issue-tracker.md` once per repo, and that file says how to create, read, link and close. Swapping trackers touches one file. Only skills whose output would be wrong without the config carry an explicit pointer to setup; the rest degrade quietly. See [`setup-matt-pocock-skills`][mp-setup], [the GitHub template][mp-gh], [ADR 0001][mp-adr1].

3. **Ask only questions that change what gets built, and look facts up instead of asking.** `grilling` asks the whole unblocked frontier of questions in one numbered round, words each so that "yes" accepts the recommendation, and sends a fresh subagent to look up environment facts. superpowers' `brainstorming` asks only when "the answer would change what gets built", offers two or three approaches, and blocks building until the design is approved. A fresh subagent then reads the design "as the builder" and lists what it would still need to ask. See [`grilling`][mp-grill], [`brainstorming`][sp-brain].

4. **Tickets are vertical slices with blocking edges; long efforts get a decision map.** Each ticket is a thin end-to-end path, sized for one fresh context window, and names the tickets that block it. An orchestrator works the frontier of unblocked tickets in parallel. Wide mechanical refactors are the stated exception and use expand, migrate, contract. For work spanning many sessions, `wayfinder` builds a map issue with child decision tickets (research, prototype, grilling, task), native blocking edges, a "Not yet specified" section for what is still unknown, and the assignee field as a lock for parallel sessions. It produces decisions, never code, then hands off to `to-spec`. See [`to-tickets`][mp-tickets], [`implement-spec`][mp-ispec], [`wayfinder`][mp-way].

5. **Write a brief for how long it will wait.** A ticket that may sit for weeks describes behaviour, interfaces, acceptance criteria and what is out of scope, and avoids file paths and line numbers because they go stale ([`AGENT-BRIEF.md`][mp-brief]). A plan executed at once does the opposite. `writing-plans` records decisions, not code: a `Global Constraints` block copied verbatim from the spec, a `Review Focus` list of up to five inputs no test covers, and per task an `Interfaces` block with exact signatures, because "a task's implementer sees only their own task". The superpowers release notes report plans in a quarter of the time and a third of the tokens after this change ([`writing-plans`][sp-plans], [release notes][sp-rn]). Linear's advice sits between the two: state outcome, scope and constraints, and point at the relevant code ([cloud coding agent][lin-code]).

6. **Hand work over as files, keep a ledger, and make rulings.** superpowers extracts one task from the plan into a brief file ([`task-brief`][sp-brief]) and writes the review package (commits, stat and `git diff -U10`) from a base commit recorded before dispatch, "never `HEAD~1`" ([`review-package`][sp-pkg]). A ledger with one line per task is the recovery map after compaction. The controller decides conflicts itself and logs `Ruling: <what> — <why> — <cost if wrong>` instead of stalling ([`subagent-driven-development`][sp-sdd]). pstack opens every subagent kickoff with "Read `<path>/worker.md` before anything else", because skills hidden from the model are also hidden from subagents; `worker.md` says "The bar in your kickoff is the whole bar" ([`poteto-mode`][ps-mode], [`worker.md`][ps-worker]).

7. **Put model choice in one per-role file, never in skill bodies.** pstack's setup skill detects the models available, asks for a budget, and writes one line per role (feature work, review panel, cross-judge, workers). Skills read their role's line and follow a fallback ladder ([`setup-pstack`][ps-setup]). superpowers adds two rules: always name the model when dispatching, because an omitted model inherits the session's model, often the most expensive; and "turn count beats token price", because cheap models take two to three times the turns ([`subagent-driven-development`][sp-sdd]). tstack keeps personal reviewer rosters in `CLAUDE.md` or `AGENTS.md` so updates do not erase them, and `sol-loop` says not to hardcode a model id ([README][ts-readme]).

8. **Give the reviewer a fresh context and a different provider, and never substitute silently.** The reviewer gets a crafted package (requirements, base and head commits, the diff), never the author's session, and treats the author's report as unverified claims ([`task-reviewer-prompt.md`][sp-taskrev]). `double-check` prefers a read-only reviewer from a different provider, may fall back to a fresh same-provider agent only under the label `same-provider fresh-context fallback`, and notes that different executable names do not make reviewers independent if they reach the same provider ([`double-check`][cpd-dc]). `arena` counts two models from one vendor as one vendor ([`arena`][ps-arena]). `council` and `sol-loop` report a missing provider and stop, and treat a timeout or no reply as non-approval ([`council`][ts-council], [`sol-loop`][ts-sol]).

9. **A finding counts only with evidence.** pstack's adversaries must prove each finding with a rerun command; unproven ones are dropped and counted per adversary ([`interrogate`][ps-int]). gstack requires an exact path and line, a verbatim quote, a reachable trigger and checked callers before a finding blocks. After merging specialist output the lead applies named filters (nit gravity, hypothetical versus actual, "a different design is not a defect", missing context), and `NO FINDINGS` is a valid result ([gstack `review`][gs-review], [`review-army.md`][gs-army]). The official `code-review` command first asks a cheap model whether to review at all, then sends each finding to a fresh subagent that must confirm it ([`code-review.md`][cpo-cr]). `double-check` tags evidence as `executed`, `read` or `inferred`, and a finding cannot close on confident pushback alone.

10. **Keep review axes apart, and choose reviewers by what changed.** Matt Pocock's review runs "follows our standards" and "matches the spec" as two parallel subagents and forbids merging or re-ranking the results; the standards axis always carries a baseline of Fowler code smells, labelled as judgement calls ([`code-review`][mp-cr]). superpowers went the other way after measuring: since v6 one task reviewer reads the diff once and returns two verdicts, spec and quality, to save cost ([`task-reviewer-prompt.md`][sp-taskrev], [design spec][sp-spec-rev]). gstack picks specialists from the changed paths and diff size and skips them on small diffs ([`review-army.md`][gs-army]). citypaul's `panel-review` runs one subagent per installed skill as a lens, adds an adversarial refutation step, and surfaces conflicts between lenses ([`panel-review`][cpd-panel]).

11. **Review checks scope and tests, not just code.** `double-check` will not return a clean verdict until the reviewer has audited unrequested additions, unrequested removals, and every deleted, skipped or loosened test ([`double-check`][cpd-dc]). citypaul classifies each changed path (behaviour, refactor, reduction, docs, config, CI, ops), so a refactor never has to fake a failing test while a behaviour change must show one ([`pr-readiness.md`][cpd-ready]). gstack catalogs the reward hacks review must catch: tests skipped or deleted, snapshots regenerated without their test, placeholders committed, the spec edited to match the work ([`gate-integrity.md`][gs-gate]).

12. **Review loops need a budget, a ledger and permission to disagree.** `sol-loop` defaults to three rounds and allows five only for security, permissions, auth, data loss or concurrency with an open, evidenced finding. Findings carry stable ids (`S1 [blocker|should|nit] <file>:<line>`) and a ledger of fixed, disagreed and declined. It exits early on nit-only rounds, checks `git diff --shortstat` ("If review grew the diff, cut first"), does not edit files under review or push during the loop, and says "Budget end is not approval" ([`sol-loop`][ts-sol]). superpowers' fix loop resumes the same implementer for rounds one to three, switches to a fresh one on a stronger model for rounds four and five, then has the controller rule on each open finding in writing ([`fix-loop.md`][sp-fix]). `receiving-code-review` tells the agent to verify feedback against the code before acting ([`receiving-code-review`][sp-recv]).

13. **Declare what "done" means, then check it with a hook.** gstack's `review` declares a `contract:` in frontmatter: specialists dispatched, edge-case pass, outside voice, report labels ([`SKILL.md.tmpl`][gs-review-tmpl]). A Stop hook reads the transcript and blocks at most once per run. It never blocks a turn that ends on a question, waits while subagents run, and fails open on any state error. gstack reports that all 66 measured `/review` sessions ran the specialists with the hook, 42 of them only after its one block, against 0 of 66 without it ([routing and contracts doc][gs-route]). The advisor plugin's Stop hook likewise skips its nudge when the last character is `?` and fires once per batch of edits ([`stop-hook.sh`][adv-stop]).

14. **Handoffs are fixed-format files with honest status.** orchestrate workers end with one structured message, and a synthetic postmortem is written when a worker dies silently (cap hit, out of memory, network drop, tool error) ([`handoffs.md`][or-hand], [`failure-handoff.md`][or-fail]). Verifiers must label their evidence: `live-ui-verified`, `unit-test-verified`, `type-check-only`, `verifier-blocked`, `verifier-failed` ([`verifier.md`][or-ver]). Matt Pocock's `handoff` opens with a timestamp, tells the reader to re-check state, and links to artifacts instead of copying them ([`handoff`][mp-hand]). tstack's `takeover` treats earlier handoffs "as context, not proof", refuses to defend bad prior code, and imports the original commits so git authorship survives: "Model attribution is not a substitute for contributor credit" ([`takeover`][ts-takeover]).

15. **Unattended runs need their own exit and their own script.** Questions asked in chat go unseen when nobody is watching. `full-send` must use the host's structured question tool with the PR link, the blocker and a recommended option first; without one it leaves the PR unmerged and opens its final reply with the question ([`full-send`][ts-send]). `full-stop` reuses `full-send` by link and overrides its merge grant ([`full-stop`][ts-stop]). gstack swaps the skill for a separate driver file in unattended sessions: eight phases, each ending in `STOP:` and `NEXT:` lines ([`DRIVER.md.tmpl`][gs-driver]).

16. **Classify aging work before touching it.** `modernize` sorts an old PR into modernize, rework or close using six conceptual checks, checks intent with `git range-diff`, and pushes with `--force-with-lease` pinned to the pre-rebase head ([`modernize`][ts-mod]). `catch-up` splits stale threads into drop or continue ([`catch-up`][ts-catch]).

17. **Keep the root guide a map, and send learnings to their owner.** T3 Code has one 157-line root `AGENTS.md` (no nested ones) ending in a table from code area to internal doc; `CLAUDE.md` is just `@AGENTS.md`, and it bans committed plans and scratch notes ([`AGENTS.md`][t3-agents]). Matt Pocock's `retro` notes that implementers carry heavy context while reviewers see only the diff, so coding standards live in a review-only file, mechanical rules become linters, and `CLAUDE.md` stays navigation ([`retro`][mp-retro]). citypaul's `learn` agent routes each durable fact to source, tests, glossary, ADR or plan, and refuses to use `CLAUDE.md` as a dump ([`learn.md`][cpd-learn]).

18. **Test skills like code, and measure outcomes, not compliance.** Run the same prompts with and without the skill. Tune the description against about 20 trigger queries, half of them near-misses that should not trigger, with a held-out split ([`skill-creator`][as-sc]). Add an eval case from a real failure before the fix, paired with controls, and compare against a same-model baseline ([t3code evals][t3-evals]). Watch an agent fail without the skill before writing it ([superpowers][sp-test]). Keep cheap static gates in CI: frontmatter parses ([`check-frontmatter.mjs`][mp-fm]) and `SKILL.md` stays under 20,000 bytes, which mirrors Claude Code's truncation of skills at 20,000 characters after compaction ([`test-skill-size.sh`][sp-size]). Then check the result that matters: in gstack's test on 183 real bugs, a routing hook raised how often the bug-fix skill's steps were followed from 3% to 80%, with no more bugs fixed, so the rule was dropped ([routing and contracts doc][gs-route], [`write-skill`][gs-write]).

## Reuse (with credit)

All MIT unless noted. Keep the copyright line and name the source in the skill's `metadata.credits`, as Matt Pocock does for [`pr`][mp-pr].

- **[`to-tickets`][mp-tickets], [`to-spec`][mp-spec] and [`AGENT-BRIEF.md`][mp-brief]** (Matt Pocock). The templates, slicing rules and brief examples are tracker-neutral. Rename the setup pointer.
- **[`grilling`][mp-grill], [`handoff`][mp-hand] and [`retro`][mp-retro]** (Matt Pocock). Short and stack-neutral.
- **[`modernize`][ts-mod] and [`takeover`][ts-takeover]** (Theo Browne). Nearly as written; swap T3-specific tool names for actions.
- **[`leaving-pr-comments`][ts-comments]** (Theo Browne). Keep the attribution callout, conclusion-first prose, secret scrub, and post, verify the returned URL, then resolve. Make the model-attribution line follow repository policy.
- **[`check-frontmatter.mjs`][mp-fm]** (Matt Pocock) and **[`test-skill-size.sh`][sp-size]** (Jesse Vincent). Two small CI gates.
- **[`skill-creator`][as-sc]** (Anthropic, Apache-2.0). Use it as a development tool, not as a file in the collection. Vendoring any part needs the license text and change notices.

## Adapt

- **Tracker adapter for Linear.** Copy the structure of [the GitHub template][mp-gh]: one section per operation and a "when a skill says publish" mapping. Replace `gh` commands with Linear MCP calls, including the operations [`wayfinder`][mp-way] needs (map issue, blocking edges, assignee as claim). The source collection declines to ship this ([record][mp-oos]).
- **Router with phase boundaries.** Adapt [`ask-matt`][mp-ask] and [`PHASE-BOUNDARIES.md`][mp-phase] into atelier's entry skill, with the boundary list written as actions both harnesses can perform.
- **Model routing.** atelier's proposed conventions already include a `model-routing` skill with a role table. Adopt pstack's split: the skill holds the rules, a per-project file holds role-to-model lines. Add the explicit-model rule, a fallback ladder, and "report, do not substitute". Do not copy pstack's model slugs or its write to a home-directory rules file.
- **Code review.** Take the two axes from [`code-review`][mp-cr], the evidence gate from [`interrogate`][ps-int], the lead's filters from [`review-army.md`][gs-army], the review-or-skip gate and per-finding validation from [`code-review.md`][cpo-cr], and the scope and weakened-test audit from [`double-check`][cpd-dc]. Rewrite specialists for our stack: API contract (zod, OpenAPI, oasdiff), migrations (Drizzle), port and adapter boundaries, feature-flag gating. [`silent-failure-hunter`][cpo-sfh] and `type-design-analyzer` fit a typed codebase, but the toolkit's prompts embed another project's rules (`silent-failure-hunter` names `logForDebugging` and Statsig; `code-simplifier` prefers the `function` keyword over arrow functions), so rewrite rather than copy. Drop gstack's helper binaries and telemetry.
- **Review loop.** Merge [`sol-loop`][ts-sol]'s budget, ledger, shrink check, edit lock and no-push rule with [`council`][ts-council]'s optional multi-provider panel and the escalation step of superpowers' [fix loop][sp-fix]. Read reviewer models from the routing file.
- **PR readiness and PR body.** Use citypaul's path classes ([`pr-readiness.md`][cpd-ready]) to decide what evidence a PR needs. Merge [`file-pr`][ts-pr] (lead with the problem, a `Verification` section, ready rather than draft, REST fallback when `gh pr create` hits rate limits), [`pr`][mp-pr] (before and after evidence, one-way or two-way door) and pstack's [`opening-a-pr`][ps-pr] headings. Add a line for the flag that gates the change.
- **Orchestrated implementation.** Adapt [`implement-spec`][mp-ispec], the superpowers [implementer prompt][sp-impl], its brief and review-package scripts, the ledger and rulings, and pstack's worker contract. Claude Code and Antigravity dispatch subagents differently, so describe roles and briefs, and keep tool names in a small per-harness mapping like pstack's [Claude Code adapter][ps-cc].
- **Contributing guide for skills.** Combine [`writing-for-agents`][mp-wfa] (context load, completion criteria, pruning), gstack's [edit ladder][gs-write] (fix it below the skill first: a clearer error, a flag, a test), and the eval rules in [t3code's README][t3-evals].

## Write ourselves

- **`linear` tracker conventions.** How agents use the Linear MCP server: look up a team's statuses and labels before setting them, search for duplicates before creating, use native blocking relations and sub-issues for ticket edges, write descriptions for people and put agent detail in a collapsed notes section, and give review-only agents the read-only endpoint. These come from Linear's [MCP docs][lin-mcp] and from the usage instructions the server sends to connected clients.
- **Cross-harness handoff.** A brief format for passing work between Claude Code and Antigravity, which share no subagent tool. It must be a file, self-contained, with goal, pointers, ruled-out options, limits and a done check. superpowers' brief and review-package files show the shape, but superpowers only changes model tier inside one host.
- **Write/review provenance.** A check, run before merge, that the PR records which model wrote and which reviewed, and that they come from different providers. No collection enforces this; tstack, pstack and citypaul only record it.
- **Plan review for hexagonal services.** A plan is ready when it names the ports and adapters touched, composition-root changes, the OpenAPI diff, the migration, the flag and the test seams. Generic plan reviews do not ask these.
- **Project setup skill.** Writes the tracker doc, the routing file and an `## Agent skills` block into the project's existing `AGENTS.md` or `CLAUDE.md`, using only project-relative paths.
- **Trigger evals on two harnesses.** `skill-creator` tunes descriptions for Claude only. We need the same should-trigger and should-not-trigger sets run in Antigravity.

## Agents, hooks and commands

**What the collections ship**

- **Reviewer agents.** Anthropic's `pr-review-toolkit` ships six agent files and a [`/review-pr`][cpo-rp] command that picks agents by what changed. Its [`code-reviewer`][cpo-prt] sets `model: opus` and no tool list. `feature-dev`'s [`code-reviewer`][cpo-fd] sets `model: sonnet` and a tool list without edit tools. Both report only issues they score 80 or more out of 100.
- **One command, no agent files.** The `code-review` plugin's [command][cpo-cr] launches Haiku, Sonnet and Opus subagents inline and validates each finding with another subagent. Its [README][cpo-cr-readme] still describes 0 to 100 scoring with a threshold of 80 and a git-blame agent; the command has neither.
- **Budgeted review agents.** T3 Code's three [Macroscope check-run agents][t3-macro] each declare file globs, a budget per run and per PR, a neutral conclusion, and a one-line "All clear" when silent. [`approvability.md`][t3-approve] blocks auto-approval on product-default changes or new suppressions.
- **Thin agent, rubric in a skill.** The thermos [review subagent][th-agent] loads the review skill and follows it, so the rubric has one home.
- **Advisor agent with hooks.** [`advisor-subagent`][adv-agent] is `readonly: true`, pins a model, forbids spawning subagents, and returns a fixed block: verdict, why, recommendations, risks, answers, confidence. Its [hooks][adv-hooks] track unreviewed edits and nudge a consult at stop. pstack's [`poteto-agent`][ps-agent] also pins a model but is a writing agent, and its workers may start nested subagents.
- **Test agents.** Playwright's planner, generator and healer all pin `model: sonnet`; the healer has edit tools with no path limit ([generator][pw-gen]).
- **Hooks.** superpowers ships one [SessionStart hook][sp-hooks] that injects its entry skill (on Antigravity it relies on the skill description instead), and no agent or command files; its one named agent was removed on purpose in favour of prompt templates ([release notes][sp-rn]). gstack registers three hooks: skill contracts (Stop) and a destructive-command check (PreToolUse) are on by default, prompt routing is off by default ([doc][gs-route]). Matt Pocock's [git guardrails skill][mp-guard] installs a PreToolUse hook, but the skill is frozen with known bypasses: `git -C <dir> push` slips through and the hook fails open without `jq` ([record][mp-frozen]).
- **MCP config.** Linear's plugin is one [`.mcp.json`][cpo-lin] holding the server URL.
- **Antigravity.** gstack's [host file][gs-agy] keeps only `name` and `description` in Antigravity frontmatter. superpowers' [tool map][sp-agy] covers two actions (dispatch a subagent, track tasks) and uses file tool names that current Antigravity docs call retired.

**What atelier should have**

- **`reviewer` agent (adapt** from `feature-dev`, advisor, thermos**).**
  - *Tools:* Read, Grep, Glob, and Bash for read-only git and checks. No Edit, Write or subagent tool. Linear through the read-only endpoint.
  - *Model:* a Claude alias, as a default only. The caller passes the routing file's model on every dispatch. An agent file cannot name another vendor's model, so when Claude wrote the change the review runs in the other harness. That is why the rubric lives in the `pr-review` skill, not the agent body.
  - *Inputs:* base and head commits, the ticket or spec, the standards files, the writer's model, and the author's report marked as unverified.
  - *Output:* `Verdict: approve | changes`. Then findings, each with a stable id, `blocker | should | nit`, `path:line`, a verbatim quote, evidence tagged `executed | read | inferred`, and a fix. Then the scope and weakened-test audit, "Declined to judge", the reviewer's model and whether it was a cross-provider or same-provider review. "No findings" is valid.
- **`pr-review` skill and `/pr-review` command (adapt** from [`review-pr`][cpo-rp] and [`code-review`][cpo-cr]**).** The command is a thin wrapper. The skill decides whether to review, pins the diff, picks specialists by changed paths, dispatches `reviewer`, validates each finding, and posts comments only on an explicit flag.
- **Review-done Stop hook (adapt** from gstack's contract hook, MIT**).** Blocks once when work is declared done with no review record. Never blocks a turn that ends on a question, waits for running subagents, fails open, and accepts a waiver with a reason.
- **Linear MCP config (reuse).** [Linear's][cpo-lin] shape, plus a read-only entry for review.
- **Guard hook (write).** Learn the installer pattern from Matt Pocock's skill, but write the hook fresh in TypeScript, bundled to one zero-dependency `.mjs` file: parse git's global options, make deny-class rules fail closed (deny on a parse error, timeout or crash) and ask-class rules fail to ask, and keep it project-scoped.
- **Antigravity tool mapping and agent and hook files (write).** Derive tool names from a live Antigravity session. We found nothing current to copy.

## Anti-patterns seen

- **Paths into a global install.** gstack skills call `~/.claude/skills/gstack/bin/...` throughout ([example][gs-review]). pstack writes its model file under the home directory. Both break a per-project install.
- **Runtime machinery in every skill.** gstack's `review` loads a shared preamble, session ids and telemetry before any review step. It is hard to audit and hard to port.
- **Model ids in skill text.** pstack's setup skill carries migration rules for three generations of old defaults ([`setup-pstack`][ps-setup]). `sol-loop` says not to hardcode an id for this reason.
- **Shouting instead of gates.** [`thermo-nuclear-review`][th-review] leans on "EXTREMELY thorough" and "NOTHING can slip through", and `skill-creator` calls all-caps rules a yellow flag. The same plugin does have real gates worth taking: a fresh-eyes pass before reading PR comments, feature-flag leak and developer-experience checklists, and the [code-quality review][th-quality]'s blockers on very large files.
- **Frontmatter only one tool reads.** gstack's `triggers` and `contract` are read by no host at all, only by gstack's own hooks ("No host but gstack reads that field"). `skill-creator`'s validator accepts six keys and is stricter than Claude Code itself: by one count, 32 of 56 first-party plugin skills would fail it, while that repo's own [validator][cpo-vf] requires only a description. Check every key against both harnesses' current docs.
- **Unbounded loops and copied steps.** `council` has no round cap ("Continue this process until all delegates are satisfied"). `catch-up` copies `modernize`'s rebase steps inline instead of calling it, so the two can drift.
- **Prompts that carry another project's rules.** `pr-review-toolkit` agents name another codebase's logging helpers, error-id file and analytics service.
- **Docs that promise more than the code.** The `code-review` README describes scoring and a git-blame agent the command lacks; the superpowers README still says "two-stage" review after the merge into one reviewer.
- **Recursion rules in many places.** superpowers repeats a "You Do Not Dispatch Subagents" section in every prompt template, for a measured reason: worker-spawned reviewers duplicated the scheduled review. Matt Pocock treats the same limit as the harness's job ([record][mp-recur]). Decide once, in one place.

## Sources

Commits: mattpocock/skills `c31e169`, garrytan/gstack `1775e39`, cursor/plugins `ab87fbc`, t3dotgg/tstack `1a1d7b0`, pingdotgg/t3code `80526eb`, obra/superpowers `22f0b46`, citypaul/.dotfiles `67d1b74`, anthropics/skills `c82f95b`, anthropics/claude-plugins-official `6690391`, microsoft/playwright `2cfa0bc`. Measured results quoted above (gstack's 66 sessions and 183 bugs, superpowers' plan timings) are the collections' own claims; we did not rerun them.

[mp]: https://github.com/mattpocock/skills/tree/c31e1691f9d22911b0819d8bf8e4624fdf190a9f
[mp-ask]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/ask-matt/SKILL.md
[mp-phase]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/ask-matt/PHASE-BOUNDARIES.md
[mp-inv]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/.agents/invocation.md
[mp-wfa]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/productivity/writing-for-agents/SKILL.md
[mp-setup]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/setup-matt-pocock-skills/SKILL.md
[mp-gh]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/setup-matt-pocock-skills/issue-tracker-github.md
[mp-adr1]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/.agents/adr/0001-explicit-setup-pointer-only-for-hard-dependencies.md
[mp-oos]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/.out-of-scope/mainstream-issue-trackers-only.md
[mp-recur]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/.out-of-scope/subagent-recursion.md
[mp-frozen]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/.out-of-scope/frozen-misc-skills.md
[mp-spec]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/to-spec/SKILL.md
[mp-tickets]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/to-tickets/SKILL.md
[mp-way]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/wayfinder/SKILL.md
[mp-brief]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/triage/AGENT-BRIEF.md
[mp-cr]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/code-review/SKILL.md
[mp-ispec]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/implement-spec/SKILL.md
[mp-retro]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/retro/SKILL.md
[mp-hand]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/productivity/handoff/SKILL.md
[mp-grill]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/productivity/grilling/SKILL.md
[mp-pr]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/pr/SKILL.md
[mp-fm]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/scripts/check-frontmatter.mjs
[mp-guard]: https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/misc/git-guardrails-claude-code/SKILL.md
[gs]: https://github.com/garrytan/gstack/tree/1775e399369b33258e4d9e2a0798c368931ce859
[gs-review]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/review/SKILL.md
[gs-review-tmpl]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/review/SKILL.md.tmpl
[gs-army]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/review/sections/review-army.md
[gs-gate]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/review/gate-integrity.md
[gs-write]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/write-skill/SKILL.md
[gs-route]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/docs/skill-routing-and-contracts.md
[gs-driver]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/ship/DRIVER.md.tmpl
[gs-agy]: https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/hosts/agy.ts
[cp]: https://github.com/cursor/plugins/tree/ab87fbc2134ca71833bfb23e44ac4cb398960053
[ps-setup]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/setup-pstack/SKILL.md
[ps-mode]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/poteto-mode/SKILL.md
[ps-worker]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/poteto-mode/worker.md
[ps-int]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/interrogate/SKILL.md
[ps-arena]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/arena/SKILL.md
[ps-pr]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/poteto-mode/playbooks/opening-a-pr.md
[ps-cc]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/docs/harness/claude-code.md
[ps-agent]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/agents/poteto-agent.md
[adv-brief]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/advisor/skills/advisor/references/briefing-template.md
[adv-agent]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/advisor/agents/advisor-subagent.md
[adv-hooks]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/advisor/hooks/hooks.json
[adv-stop]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/advisor/hooks/stop-hook.sh
[or-hand]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/orchestrate/skills/orchestrate/references/handoffs.md
[or-fail]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/orchestrate/skills/orchestrate/prompts/failure-handoff.md
[or-ver]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/orchestrate/skills/orchestrate/prompts/verifier.md
[th-review]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/thermos/skills/thermo-nuclear-review/SKILL.md
[th-quality]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/thermos/skills/thermo-nuclear-code-quality-review/SKILL.md
[th-agent]: https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/thermos/agents/thermo-nuclear-review-subagent.md
[ts]: https://github.com/t3dotgg/tstack/tree/1a1d7b076a633d31a33b2f3b984b7f9a9351246d
[ts-readme]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/README.md
[ts-council]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/council/SKILL.md
[ts-sol]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/sol-loop/SKILL.md
[ts-pr]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/file-pr/SKILL.md
[ts-comments]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/leaving-pr-comments/SKILL.md
[ts-send]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/full-send/SKILL.md
[ts-stop]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/full-stop/SKILL.md
[ts-mod]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/modernize/SKILL.md
[ts-catch]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/catch-up/SKILL.md
[ts-takeover]: https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/takeover/SKILL.md
[t3]: https://github.com/pingdotgg/t3code/tree/80526ebf1c3539bb0d8fc80a23be769b01622aef
[t3-agents]: https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/AGENTS.md
[t3-evals]: https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/evals/README.md
[t3-macro]: https://github.com/pingdotgg/t3code/tree/80526ebf1c3539bb0d8fc80a23be769b01622aef/.macroscope/check-run-agents
[t3-approve]: https://github.com/pingdotgg/t3code/blob/80526ebf1c3539bb0d8fc80a23be769b01622aef/.macroscope/approvability.md
[sp]: https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7
[sp-brain]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/brainstorming/SKILL.md
[sp-plans]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-plans/SKILL.md
[sp-rn]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md
[sp-sdd]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/SKILL.md
[sp-brief]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/scripts/task-brief
[sp-pkg]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/scripts/review-package
[sp-impl]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/implementer-prompt.md
[sp-taskrev]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/task-reviewer-prompt.md
[sp-fix]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/references/fix-loop.md
[sp-spec-rev]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/docs/superpowers/specs/2026-06-09-sdd-task-scoped-review-dispatch-design.md
[sp-recv]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/receiving-code-review/SKILL.md
[sp-test]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-skills/references/testing-skills-with-subagents.md
[sp-size]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/tests/skill-size/test-skill-size.sh
[sp-hooks]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/hooks/hooks.json
[sp-agy]: https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/using-superpowers/references/antigravity-tools.md
[cpd]: https://github.com/citypaul/.dotfiles/tree/67d1b74409be1023016e2e6bc8731a33ce0ed4a9
[cpd-panel]: https://github.com/citypaul/.dotfiles/blob/67d1b74409be1023016e2e6bc8731a33ce0ed4a9/claude/.claude/skills/panel-review/SKILL.md
[cpd-ready]: https://github.com/citypaul/.dotfiles/blob/67d1b74409be1023016e2e6bc8731a33ce0ed4a9/claude/.claude/skills/panel-review/references/pr-readiness.md
[cpd-dc]: https://github.com/citypaul/.dotfiles/blob/67d1b74409be1023016e2e6bc8731a33ce0ed4a9/claude/.claude/skills/double-check/SKILL.md
[cpd-learn]: https://github.com/citypaul/.dotfiles/blob/67d1b74409be1023016e2e6bc8731a33ce0ed4a9/claude/.claude/agents/learn.md
[as]: https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0
[as-sc]: https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/skill-creator/SKILL.md
[cpo]: https://github.com/anthropics/claude-plugins-official/tree/669039194fe272fe458c3c112cb6441b6dcc25a2
[cpo-cr]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/code-review/commands/code-review.md
[cpo-cr-readme]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/code-review/README.md
[cpo-rp]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/pr-review-toolkit/commands/review-pr.md
[cpo-prt]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/pr-review-toolkit/agents/code-reviewer.md
[cpo-sfh]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/pr-review-toolkit/agents/silent-failure-hunter.md
[cpo-fd]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/feature-dev/agents/code-reviewer.md
[cpo-vf]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/.github/scripts/validate-frontmatter.ts
[cpo-lin]: https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/external_plugins/linear/.mcp.json
[pw]: https://github.com/microsoft/playwright/tree/2cfa0bc6777a4b385a39d02c398738c850f03602
[pw-gen]: https://github.com/microsoft/playwright/blob/2cfa0bc6777a4b385a39d02c398738c850f03602/packages/playwright/src/agents/playwright-test-generator.agent.md
[lin-mcp]: https://linear.app/docs/mcp
[lin-agent]: https://linear.app/docs/linear-agent
[lin-code]: https://linear.app/docs/linear-cloud-coding-agent

Also read, not linked above: [`triage`](https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/engineering/triage/SKILL.md), [`SCOPE.md`](https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/SCOPE.md), [`writing-for-agents/SKILL-MECHANICS.md`](https://github.com/mattpocock/skills/blob/c31e1691f9d22911b0819d8bf8e4624fdf190a9f/skills/productivity/writing-for-agents/SKILL-MECHANICS.md), [gstack `plan-eng-review`](https://github.com/garrytan/gstack/blob/1775e399369b33258e4d9e2a0798c368931ce859/plan-eng-review/SKILL.md), [pstack `swarm`](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/swarm/SKILL.md), [pstack `show-me-your-work`](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/show-me-your-work/SKILL.md), [advisor briefing template][adv-brief], [superpowers `requesting-code-review`](https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/requesting-code-review/SKILL.md), [`quick_validate.py`](https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/skill-creator/scripts/quick_validate.py), [`feature-dev.md`](https://github.com/anthropics/claude-plugins-official/blob/669039194fe272fe458c3c112cb6441b6dcc25a2/plugins/feature-dev/commands/feature-dev.md).
