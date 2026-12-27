// Explicit target allowlist check for any adapter that can reach an external service or host.

/**
 * Verifies that `target` is in `allowlist`; throws before any external call when it is not.
 * @param adapterName Adapter label for the refusal message.
 * @param target Requested target (such as an environment name or hostname).
 * @param allowlist Allowed target values.
 * @throws {Error} When `target` is not in `allowlist`.
 */
export function assertAllowedTarget(
  adapterName: string,
  target: string,
  allowlist: readonly string[],
): void {
  const normalized = target.trim().toLowerCase();
  const allowed = allowlist.map((entry) => entry.trim().toLowerCase());
  if (!allowed.includes(normalized)) {
    throw new Error(
      `${adapterName} refused target "${target}": allowed targets are [${allowlist.join(', ')}]`,
    );
  }
}
