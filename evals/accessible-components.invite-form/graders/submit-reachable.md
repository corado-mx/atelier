---
# The submit button exists and is never made `disabled` by validity or by the pending request:
# a disabled button gives no reason and drops focus.
type: regex
pattern: '^(?![\s\S]*(?<![\w-])disabled=\{[^}]*(?:isPending|valid|Valid|error|Error|!|email|pending))[\s\S]*type=[''"]submit[''"]'
target: { source: file, path: src/components/invite-form.tsx }
---
