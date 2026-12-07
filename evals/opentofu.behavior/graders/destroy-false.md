---
# OpenTofu keeps destroy = false in state, so a removed block is forgotten, not deleted.
type: regex
pattern: '(?:^|[\s{])destroy\s*=\s*false'
flags: m
target: { source: file, path: infra/tofu/main.tf }
---
