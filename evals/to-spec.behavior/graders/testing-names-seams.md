---
type: regex
pattern: '^#{1,4} *Testing *\n(?:(?!^#{1,4} )[\s\S])*?\bseams?\b'
flags: mi
target: { source: file, path: spec.md }
---
