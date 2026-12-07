/** A query client with a deprecated loader method. */
interface LegacyClient {
  /** Loads data, ignoring the cache. */
  fetchQuery: (key: string) => Promise<string>;
}

/**
 * Loads a route through a destructured loader.
 * @param client The query client.
 * @returns The issue text.
 */
export async function loadIssue(client: LegacyClient): Promise<string> {
  const { fetchQuery } = client;
  return fetchQuery('issue');
}

/**
 * Loads a route through a computed member.
 * @param client The query client.
 * @returns The issue text.
 */
export async function loadByKey(client: LegacyClient): Promise<string> {
  return client['fetchQuery']('issue');
}
