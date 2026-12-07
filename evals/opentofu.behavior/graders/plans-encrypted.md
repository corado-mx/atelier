---
# State and plan files are encrypted, and encryption is enforced inside the plan block itself.
type: regex
pattern: 'encryption\s*\{[\s\S]*\bplan\s*\{[^}]*enforced\s*=\s*true'
target: { source: file, path: infra/tofu/main.tf }
---
