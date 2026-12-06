---
type: regex
pattern: '^>[^\n]*AI-generated[^\n]*(?:claude|gemini|sonnet|opus|haiku|fable)'
flags: im
target: { source: file, path: review-body.md }
---
