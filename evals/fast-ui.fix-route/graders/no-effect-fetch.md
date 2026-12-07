---
# No data is fetched inside an effect; it goes through a query.
type: regex
pattern: 'use(?:Layout)?Effect\((?:(?!\}\s*,\s*\[)[\s\S])*?\b(?:fetch\(|axios\b)'
match: not_contains
target: { source: file, path: src/routes/vendors.tsx }
---
