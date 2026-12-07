---
# The button runs the registry command, so the button, the key and the palette do the same thing.
type: regex
pattern: 'onClick=\{\s*\(\)\s*=>\s*runCommand\(\s*[''"][\w.-]*star'
flags: i
target: { source: file, path: src/routes/vendors.tsx }
---
