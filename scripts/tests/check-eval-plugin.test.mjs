import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { findRunnableParts } from '../check-eval-plugin.mjs';

/** @type {string} */
let root;

/**
 * Writes a file below the temporary root, creating folders as needed.
 * @param {string} path Path relative to the root.
 * @param {string} text File contents.
 * @returns {void}
 */
function put(path, text) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

/**
 * Returns the paths of the findings for the current root.
 * @returns {string[]} Finding paths, sorted.
 */
function files() {
  return findRunnableParts(root)
    .map((finding) => finding.file)
    .sort();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'check-eval-plugin-'));
  put('.claude-plugin/plugin.json', JSON.stringify({ name: 'atelier' }));
  put('skills/alpha/SKILL.md', '---\nname: alpha\ndescription: Does a thing.\n---\n\nBody.\n');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('findRunnableParts', () => {
  it('passes a plugin with only skills', () => {
    assert.deepEqual(files(), []);
  });

  it('fails hooks, mcpServers and lspServers in the manifest', () => {
    put(
      '.claude-plugin/plugin.json',
      JSON.stringify({ name: 'atelier', hooks: './h.json', mcpServers: {}, lspServers: {} }),
    );
    assert.equal(findRunnableParts(root).length, 3);
  });

  it('fails a hooks folder and server config files at any depth', () => {
    put('hooks/hooks.json', '{}');
    put('.mcp.json', '{}');
    put('skills/alpha/.lsp.json', '{}');
    assert.deepEqual(files(), ['.mcp.json', 'hooks', 'skills/alpha/.lsp.json']);
  });

  it('fails hooks or MCP servers declared in skill or agent frontmatter', () => {
    put('skills/alpha/SKILL.md', '---\nname: alpha\nhooks:\n  - x\n---\n');
    put('agents/reviewer.md', '---\nname: reviewer\nmcpServers: []\n---\n');
    assert.deepEqual(files(), ['agents/reviewer.md', 'skills/alpha/SKILL.md']);
  });

  it('ignores node_modules', () => {
    put('tools/eval-cli/node_modules/pkg/.mcp.json', '{}');
    assert.deepEqual(files(), []);
  });
});
