---
# Each member of the tone union is shown, each set by a story or the shared args.
type: regex
pattern: '(?=[\s\S]*\btone\s*:\s*[''"]neutral[''"])(?=[\s\S]*\btone\s*:\s*[''"]vip[''"])(?=[\s\S]*\btone\s*:\s*[''"]blocked[''"])'
target: { source: file, path: src/components/guest-row.stories.tsx }
---
