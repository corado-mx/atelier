---
# State and plan files are encrypted, and the encryption is enforced.
type: regex
pattern: 'encryption\s*\{[\s\S]*\bplan\s*\{[^}]*enforced\s*=\s*true|encryption\s*\{[\s\S]*enforced\s*=\s*true[\s\S]*\bplan\s*\{'
target: { source: file, path: infra/tofu/main.tf }
---
