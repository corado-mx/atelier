---
# The success message lands in a status region that is rendered before the message,
# and only its text changes.
type: regex
pattern: '^(?![\s\S]*(?:&&|\?|:)\s*\(?\s*<\w+[^>]*(?:role=[''"]status[''"]|aria-live=))[\s\S]*(?:role=[''"]status[''"]|aria-live=\S+)[^>]*>\s*\{'
target: { source: file, path: src/components/invite-form.tsx }
---
