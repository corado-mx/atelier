---
# The live test proves the page was not reloaded.
type: regex
pattern: 'framenavigated|\.on\(\s*[''"](?:load|domcontentloaded)[''"]|evaluate\([^)]*window\.\w+\s*='
target: { source: file, path: test/e2e/shipment-status.spec.ts }
---
