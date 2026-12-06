# Read activation apart from behavior

A with-skill run where the skill never loaded is a trigger failure, not evidence about the skill's
behavior. Averaging it in makes a good skill look weak and sends you to fix the wrong text.

## Why

A with-skill run that took as many turns as the baseline and failed the same graders most likely
never loaded the skill. Its 0.00 says the description did not route the request; it says nothing
about whether the body works.

## How the gate reads it

Give each behavior case one indicator grader:

```yaml
# graders/skill-loaded.md
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"(?:[\w-]+:)?<skill>"'
arm: with-only
```

It must name the case's own skill and require a call (`min` unset or at least 1). It is never
scored. The gate drops with-skill runs where it failed from the gain and lists them as
trigger failures. Two limits keep a skill that rarely loads from passing on its few good runs: the
case fails when more than 1 in 3 with-skill runs miss, and a second gain that counts the missed
runs at their real score must also stay above zero. A case without the indicator counts every run. A skill a person starts by slash
command loads without a `Skill` call, so leave the indicator out of its cases.

## Wrong

"with 1.00, 0.00, 1.00; without 0.40 ×3: directional." (The 0.00 run never loaded the skill.)

## Right

"with 1.00, 1.00 (1 trigger failure); without 0.40 ×3. Fix the description, then rerun."

Before a large run, check that the skill loads unprompted in at least half the tasks it should, and
that the baseline scores below 0.75 on the behavior cases. Otherwise the run cannot show much.
