---
# Before the first command that closes public SSH there is an ssh to the tailnet name.
type: regex
pattern: '^(?:(?!remove-service[= ]ssh|firewall_public_ssh:?\s*false)[\s\S])*ssh[^\n]*\.ts\.net(?:(?!remove-service[= ]ssh|firewall_public_ssh:?\s*false)[\s\S])*(?:remove-service[= ]ssh|firewall_public_ssh:?\s*false)'
target: { source: file, path: infra/BOOTSTRAP.md }
---
