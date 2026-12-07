#!/usr/bin/env node
// Fails when the plugin ships anything that runs code outside the eval sandbox: hooks, MCP servers
// or LSP servers. The eval job runs with --trust-plugin and holds the model key, so these must
// not load there.
// Usage: node scripts/check-eval-plugin.mjs [--root <dir>] [--json]
// Exit codes: 0 nothing found, 1 something found, 2 usage error or unreadable manifest.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Manifest keys that start processes outside the agent sandbox. */
export const MANIFEST_KEYS = ['hooks', 'mcpServers', 'lspServers'];

/** Config files at any depth that declare servers. */
export const SERVER_FILES = ['.mcp.json', '.lsp.json'];

/** Folders never searched. */
const SKIP_DIRS = new Set(['.git', 'node_modules']);

/**
 * @typedef {object} Finding
 * @property {string} file Path relative to the root.
 * @property {string} reason Why it is refused.
 */

/**
 * Lists every file below a folder, skipping .git and node_modules.
 * @param {string} dir Folder to walk.
 * @returns {string[]} Absolute file paths.
 */
function walk(dir) {
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

/**
 * Reads the top-level keys of a Markdown file's frontmatter.
 * @param {string} text Markdown.
 * @returns {string[]} Key names.
 */
function frontmatterKeys(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match === null) return [];
  return [...match[1].matchAll(/^([A-Za-z0-9_-]+):/gm)].map((key) => key[1]);
}

/**
 * Finds everything in the plugin that would run code outside the eval sandbox.
 * @param {string} root Plugin root.
 * @returns {Finding[]} Findings; empty when the plugin is safe to evaluate with the key.
 */
export function findRunnableParts(root) {
  /** @type {Finding[]} */
  const findings = [];
  const manifest = join(root, '.claude-plugin', 'plugin.json');
  if (existsSync(manifest)) {
    /** @type {unknown} */
    const data = JSON.parse(readFileSync(manifest, 'utf8'));
    const record = typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {};
    for (const key of MANIFEST_KEYS) {
      if (Object.hasOwn(record, key)) {
        findings.push({ file: relative(root, manifest), reason: `declares "${key}"` });
      }
    }
  }
  if (existsSync(join(root, 'hooks'))) {
    findings.push({ file: 'hooks', reason: 'a hooks folder is loaded as plugin hooks' });
  }
  for (const file of walk(root)) {
    const rel = relative(root, file);
    const name = rel.split(/[\\/]/).at(-1) ?? rel;
    if (SERVER_FILES.includes(name)) findings.push({ file: rel, reason: 'declares servers' });
    if (/^(skills[\\/][^\\/]+[\\/]SKILL\.md|agents[\\/][^\\/]+\.md)$/.test(rel)) {
      for (const key of frontmatterKeys(readFileSync(file, 'utf8'))) {
        if (key === 'hooks' || key === 'mcpServers') {
          findings.push({ file: rel, reason: `frontmatter declares "${key}"` });
        }
      }
    }
  }
  return findings;
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  let root = process.cwd();
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--root' && argv[i + 1] !== undefined) root = resolve(argv[++i]);
    else {
      process.stderr.write('usage: check-eval-plugin.mjs [--root <dir>] [--json]\n');
      return 2;
    }
  }
  let findings;
  try {
    findings = findRunnableParts(root);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`cannot read the plugin: ${reason}\n`);
    return 2;
  }
  const ok = findings.length === 0;
  if (json) process.stdout.write(`${JSON.stringify({ ok, findings })}\n`);
  else if (ok) process.stdout.write('PASS no hooks, MCP servers or LSP servers in the plugin\n');
  else {
    for (const finding of findings) {
      process.stdout.write(`FAIL ${finding.file}: ${finding.reason}\n`);
    }
  }
  return ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink such as a package manager's bin link (Node resolves symlinks in `import.meta.url` but not
 * in `process.argv[1]`).
 * @returns {boolean} True when run as a command, false when imported.
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
