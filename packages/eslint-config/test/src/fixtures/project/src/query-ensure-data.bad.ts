/** A query client with the deprecated loader methods. */
interface LegacyClient {
  /** Loads data and waits for it. */
  ensureQueryData: (key: string) => Promise<string>;
  /** Loads data into the cache. */
  prefetchQuery: (key: string) => Promise<void>;
  /** Loads data, ignoring the cache. */
  fetchQuery: (key: string) => Promise<string>;
}

/**
 * Loads a route the slow way.
 * @param client The query client.
 * @returns The issue text.
 */
export async function loadIssue(client: LegacyClient): Promise<string> {
  await client.prefetchQuery('issues');
  await client.fetchQuery('issue');
  return client.ensureQueryData('issue');
}
