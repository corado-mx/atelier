// Which paths the guard protects from writes, and which files hold secrets by name.

import { isAbsolute, resolve } from 'node:path';

/**
 * Splits a path into lower-case segments, with either slash.
 * @param path A path.
 * @returns Its segments.
 */
function segments(path: string): string[] {
  return path
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .map((part) => part.toLowerCase());
}

/**
 * Names the guard file a path is, or is inside: the files that register and run the guards.
 * A changed settings file reloads mid-session, so these protect every other rule.
 * @param path A path, absolute or relative.
 * @param root The repository root, when known. Files known by name alone (the lock, the config,
 *   the MCP list) count only inside it, so a copy in `/tmp` is not one.
 * @returns What the path is, such as "hook settings", or undefined for any other path.
 */
export function guardFileKind(path: string, root?: string): string | undefined {
  const parts = segments(path);
  const name = parts.at(-1) ?? '';
  const parent = parts.at(-2);
  const rootParts = root === undefined ? undefined : segments(root);
  const inRepo =
    rootParts === undefined || !isAbsolute(path) || rootParts.every((part, i) => parts[i] === part);
  if (parts.includes('.atelier')) return 'the bundled guard';
  if (inRepo && name === 'atelier.lock.json') return 'the kit lock file';
  if (inRepo && name === 'atelier.config.json') return 'the kit config file';
  if (inRepo && name === '.mcp.json') return 'the MCP server list';
  if (parent === '.claude' && /^settings.*\.json$/.test(name)) return 'hook settings';
  // Codex reads hooks from `.codex/hooks.json` or `[hooks]` in `.codex/config.toml`.
  if (parent === '.codex' && (name === 'hooks.json' || name === 'config.toml')) {
    return 'hook settings';
  }
  for (let i = 0; i < parts.length - 1; i += 1) {
    const here = parts[i];
    const next = parts[i + 1];
    if (here === '.agents' && next === 'hooks.json' && i === parts.length - 2) {
      return 'hook settings';
    }
    if (here === '.agents' && next === 'plugins') return 'the installed kit';
    if (
      (here === '.claude' || here === '.codex') &&
      next === 'skills' &&
      parts[i + 2] === 'atelier'
    ) {
      return 'the installed kit';
    }
  }
  return undefined;
}

/**
 * Tells whether a path is a folder that is or holds guard files, such as `.claude`,
 * `.claude/skills` or the repository root, so removing or moving it removes them.
 * @param path An absolute path.
 * @param root The repository root, when known.
 * @returns True for such a folder.
 */
export function holdsGuardFiles(path: string, root: string | undefined): boolean {
  const parts = segments(path);
  const name = parts.at(-1);
  const parent = parts.at(-2);
  if (root !== undefined && segments(root).join('/') === parts.join('/')) return true;
  if (name === '.claude' || name === '.agents' || name === '.atelier' || name === '.codex') {
    return true;
  }
  return (
    ((parent === '.claude' || parent === '.codex') && name === 'skills') ||
    (parent === '.agents' && name === 'plugins')
  );
}

/**
 * Folders whose files hold secrets when they sit in the home folder. A project's own `.docker` or
 * `.aws` folder usually holds config, not keys; `.ssh` counts anywhere.
 */
const HOME_SECRET_FOLDERS = new Set(['.gnupg', '.aws', '.kube', '.docker']);

/**
 * Names the kind of secrets folder a path is: `.ssh` anywhere, or `.gnupg`, `.aws`, `.kube` or
 * `.docker` in the home folder.
 * @param path An absolute path.
 * @param home The home folder, when known.
 * @returns The kind, or undefined for any other path.
 */
function secretFolderKind(path: string, home: string | undefined): string | undefined {
  const parts = segments(path);
  const name = parts.at(-1) ?? '';
  if (name === '.ssh') return 'the .ssh folder';
  if (!HOME_SECRET_FOLDERS.has(name) || home === undefined) return undefined;
  const parent = parts.slice(0, -1).join('/');
  return parent === segments(home).join('/') ? `the ~/${name} folder` : undefined;
}

/**
 * Finds a home secrets folder that holds a path, such as `~/.aws` for a glob of its files.
 * @param path An absolute path.
 * @param home The home folder, when known.
 * @returns The folder's kind, or undefined when none holds it.
 */
function homeSecretFolderAbove(path: string, home: string | undefined): string | undefined {
  const parts = segments(path);
  for (let end = parts.length - 1; end > 0; end -= 1) {
    const kind = secretFolderKind(`/${parts.slice(0, end).join('/')}`, home);
    if (kind !== undefined && kind !== 'the .ssh folder') return kind;
  }
  return undefined;
}

/**
 * Expands one level of `{a,b}` braces in a path, as the shell does before a program runs.
 * @param path A path that may hold braces.
 * @returns Each alternative.
 */
function braceAlternatives(path: string): string[] {
  const match = /\{([^{}]*,[^{}]*)\}/.exec(path);
  if (match === null) return [path];
  const [whole, inner = ''] = match;
  return inner.split(',').flatMap((part) => braceAlternatives(path.replace(whole, part)));
}

/**
 * Names the secrets a path, glob or brace pattern can reach: a secrets file, a file a glob can
 * match (such as `.env*`, `*.{txt,pem}`, or every file in `.ssh` or `~/.aws`), or a secrets folder.
 * @param path The path, absolute where it is a file path.
 * @param home The home folder, when known.
 * @returns The kind, or undefined when it reaches none.
 */
export function secretTarget(path: string, home: string | undefined): string | undefined {
  for (const alternative of braceAlternatives(path)) {
    const folder = secretFolderKind(alternative, home);
    if (folder !== undefined) return folder;
    if (/[*?[]/.test(alternative)) {
      const above = homeSecretFolderAbove(alternative, home);
      if (above !== undefined) return `files in ${above}`;
    }
    if (!/[*?[]/.test(alternative)) {
      const kind = secretFileKind(alternative);
      if (kind !== undefined) return kind;
      continue;
    }
    const parts = segments(alternative);
    const dir = parts.slice(0, -1).join('/');
    const sample = (parts.at(-1) ?? '').replace(/\[[^\]]*\]|[*?]/g, '');
    const prefix = dir === '' ? '' : `${dir}/`;
    const kind =
      secretFileKind(`${prefix}${sample === '' ? 'x' : sample}`) ??
      secretFileKind(`${prefix}x${sample}`) ??
      (/^\.env/.test(sample) ? 'env file' : undefined);
    if (kind !== undefined) return kind;
  }
  return undefined;
}

/** Suffixes that mark a template, never a real secrets file. */
const TEMPLATE = /\.(?:example|sample|template|dist)(?:\.|$)/;

/**
 * Names the kind of secrets file a path is, by its name and folder. Adapted from
 * nrzz/claude-code-guardrails `secretFileKind` (MIT); see NOTICE.md.
 * @param path A path.
 * @returns The kind, such as "env file", or undefined when the name is not a secrets file.
 */
function secretFileKind(path: string): string | undefined {
  const parts = segments(path);
  const name = parts.at(-1) ?? '';
  const dirs = parts.slice(0, -1);
  if (name === '' || TEMPLATE.test(name)) return undefined;
  if (name === '.env' || name.startsWith('.env.') || (name.endsWith('.env') && name.length > 4)) {
    return 'env file';
  }
  if (/^id_(?:rsa|ed25519|ecdsa|dsa)/.test(name) && !name.endsWith('.pub')) return 'private key';
  if (/\.(?:pem|key|pfx|p12|jks|keystore)$/.test(name)) return 'key or certificate';
  if (name === 'credentials.json' || (name === 'credentials' && dirs.includes('.aws'))) {
    return 'credentials file';
  }
  if (/^secrets?\.(?:json|ya?ml|toml|env|txt)$/.test(name)) return 'secrets file';
  if (['.npmrc', '.pypirc', '.netrc', '_netrc', '.git-credentials'].includes(name)) {
    return 'credentials file';
  }
  if (
    dirs.includes('.ssh') &&
    !['known_hosts', 'config'].includes(name) &&
    !name.endsWith('.pub')
  ) {
    return 'ssh file';
  }
  if (dirs.includes('.gnupg')) return 'gpg file';
  if (name === 'config.json' && dirs.includes('.docker')) return 'docker credentials';
  if (name === 'config' && dirs.includes('.kube')) return 'kubernetes credentials';
  if (name === 'hosts.yml' && dirs.includes('gh')) return 'GitHub CLI credentials';
  return undefined;
}

/**
 * Tells whether a search glob targets secrets files, such as `.env*` or `*.pem`.
 * @param glob The glob.
 * @returns True when the glob's last segment names secrets files.
 */
export function globTargetsSecrets(glob: string): boolean {
  const last = segments(glob).at(-1) ?? '';
  const sample = last.replace(/\{([^,}]*)[^}]*\}/g, '$1').replace(/[*?]/g, '');
  if (sample === '') return false;
  return (
    secretFileKind(sample) !== undefined ||
    secretFileKind(`x${sample}`) !== undefined ||
    /^\.env/.test(sample)
  );
}

/**
 * Resolves a path the way a shell would from a folder, reading `~` as the home folder.
 * @param path The path as written.
 * @param cwd The folder it is relative to.
 * @param home The home folder, when known.
 * @returns The absolute path.
 */
export function resolvePath(path: string, cwd: string, home: string | undefined): string {
  if (home !== undefined && (path === '~' || path.startsWith('~/'))) {
    return resolve(home, path.slice(2));
  }
  return isAbsolute(path) ? path : resolve(cwd, path);
}
