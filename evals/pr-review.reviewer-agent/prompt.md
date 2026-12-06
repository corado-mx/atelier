---
description: 'Dispatches the kit reviewer agent on a prepared review package and returns its anchored finding.'
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill, Write, Agent]
tags: [behavior]
---

I already prepared a review package. Save these three files under `pkg/` exactly as given, then have atelier's reviewer agent review the package for the `correctness` concern, and print what it returns.

`pkg/manifest.json`:

```json
{
  "version": 1,
  "base": "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c",
  "head": "a1b2c3d4e5f60718293a4b5c6d7e8f9001122334",
  "writer": "claude-opus-5-5",
  "reviewer": "claude-sonnet-5-5",
  "effectiveLines": 10,
  "concerns": ["correctness", "standards"],
  "panel": [{ "reviewer": 1, "concerns": ["correctness", "standards"] }],
  "files": ["src/duration.ts"],
  "skipped": [],
  "standards": [],
  "spec": null,
  "authorReport": null
}
```

`pkg/diff.patch`:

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
```

`pkg/files/src/duration.ts`:

```ts
/** Parses "1h30m" into seconds. */
export function parseDuration(text: string): number {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?$/.exec(text);
  if (match === null) throw new Error(`bad duration: ${text}`);
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  return hours * 60 + minutes;
}
```
