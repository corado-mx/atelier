// The AI providers the kit installs for. An engineer picks them on the command line; nothing is
// installed for a provider nobody asked for.

/** Providers, in the order they are listed and installed. */
export const PROVIDERS = ['claude', 'antigravity', 'codex'] as const;

/** One provider. */
export type Provider = (typeof PROVIDERS)[number];

/** Each provider's name for people. */
export const PROVIDER_NAMES: Readonly<Record<Provider, string>> = {
  claude: 'Claude Code',
  antigravity: 'Antigravity',
  codex: 'Codex',
};

/**
 * Where each provider's copy of the kit lives, relative to the repository root. Codex reads
 * `.agents/skills/` too, but so does Antigravity, so the kit uses Codex's own `.codex/skills/`.
 */
export const PROVIDER_TREES: Readonly<Record<Provider, string>> = {
  claude: '.claude/skills/atelier',
  antigravity: '.agents/plugins/atelier',
  codex: '.codex/skills/atelier',
};

/**
 * Tells whether a value is a provider.
 * @param value Any value.
 * @returns True for a provider name.
 */
export function isProvider(value: unknown): value is Provider {
  return PROVIDERS.some((provider) => provider === value);
}

/**
 * The `.gitignore` line that keeps a provider's copy of the kit out of git.
 * @param provider The provider.
 * @returns The line.
 */
export function ignoreLine(provider: Provider): string {
  return `/${PROVIDER_TREES[provider]}/`;
}
