---
# Activation indicator: unscored in both arms; the gate reads it to drop runs where the skill
# never loaded.
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"(?:[\w-]+:)?accessible-components"'
arm: with-only
---
