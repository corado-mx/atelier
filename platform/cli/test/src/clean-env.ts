// Clears credentials, git and hook variables before every test file, so no test reads the
// developer's real accounts or repository settings.

/** Explicit opt-in variables for running live Podman contract suites. */
const PRESERVED_PLATFORM_VARS = new Set<string>([
  'ATELIER_PLATFORM_LIVE_PODMAN',
  'ATELIER_PLATFORM_PODMAN_IMAGE',
]);

/**
 * Clears credentials, git, hook, and runtime variables from an environment map so no test reads
 * real developer accounts or repository settings, while preserving explicit Podman live-test
 * opt-in variables.
 * @param env Environment object to sanitize in place.
 */
export function cleanTestEnv(env: Record<string, string | undefined>): void {
  for (const name of Object.keys(env)) {
    if (PRESERVED_PLATFORM_VARS.has(name)) continue;
    if (/^(?:GH_|GITHUB_|GIT_|CLAUDE_|BWS_|HUSKY|LEFTHOOK|ATELIER_PLATFORM_)/.test(name))
      Reflect.deleteProperty(env, name);
  }
}

cleanTestEnv(process.env);
