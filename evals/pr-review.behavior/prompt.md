---
description: 'Prints a review in the skill format: both model ids, the blocker anchored at path:line with a quote, and what it declined to judge.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
tags: [behavior]
---

Review PR #19 in acme/clock and print the review here. Don't post anything.

The PR body says `Writer: claude-opus-5-5`. This repository's `atelier.roles.json` is:

```json
{
  "version": 1,
  "roles": {
    "writer": { "model": "claude-opus-5-5", "host": "claude-code" },
    "reviewer": { "model": "claude-sonnet-5-5", "host": "claude-code" },
    "security-reviewer": { "model": "gemini-4-neon", "host": "antigravity" }
  }
}
```

The diff against main:

```diff
diff --git a/src/duration.ts b/src/duration.ts
new file mode 100644
--- /dev/null
+++ b/src/duration.ts
@@ -0,0 +1,8 @@
+/** Parses "1h30m" into seconds. */
+export function parseDuration(text: string): number {
+  const match = /^(?:(\d+)h)?(?:(\d+)m)?$/.exec(text);
+  if (match === null) throw new Error(`bad duration: ${text}`);
+  const hours = Number(match[1] ?? 0);
+  const minutes = Number(match[2] ?? 0);
+  return hours * 60 + minutes;
+}
diff --git a/src/timer.ts b/src/timer.ts
--- a/src/timer.ts
+++ b/src/timer.ts
@@ -1,3 +1,4 @@
+import { parseDuration } from "./duration";
 export function startTimer(spec: string, done: () => void): void {
-  setTimeout(done, Number(spec) * 1000);
+  setTimeout(done, parseDuration(spec) * 1000);
 }
```
