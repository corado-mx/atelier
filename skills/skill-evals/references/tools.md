# Give a case only the tools the skill needs

A grant changes what both arms can do. Too many tools add noise and risk; too few hide the skill's
real gain.

## Why

- `allowed_tools` pre-approves read-only tools. File writes, edits and shell come from `--allow-tools`,
  which covers every case in the run, so a shell grant for one case is a shell grant for all.
- A skill that works by running its own checker gains only when the run may run it. If CI does not
  grant that, CI measures the memory-only skill.
- Cases that need network or a shell they don't use give the agent ways to wander and burn turns.

## Wrong

```yaml
allowed_tools: [Read, Glob, Grep, Skill, Write, Bash, WebFetch] # the skill only writes a file
```

## Right

```yaml
allowed_tools: [Read, Glob, Grep, Skill, Write]
```

For a skill that runs its checker, scope the shell to that command and run those cases as their own
group: `--allow-tools 'Write(*)' 'Bash(node *slop-check.mjs*)'`. Write the grant beside the number
in the ledger.
