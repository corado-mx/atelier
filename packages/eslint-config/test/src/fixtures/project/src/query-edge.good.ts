/** Shared handlers that supply onError. */
const handlers = {
  onError: (): string => 'Could not save. Change undone.',
};

/** Mutation options whose spread may supply onError. */
export const updateIssue = {
  onMutate: (): { previous: string } => ({ previous: 'old title' }),
  ...handlers,
};

/** Query options that turn polling off. */
export const issueQuery = {
  queryKey: ['issues'],
  refetchInterval: false,
};

/**
 * Reads the polling setting without setting it.
 * @param options Query options.
 * @returns Whether the options poll.
 */
export function polls(options: { refetchInterval: number | false }): boolean {
  const { refetchInterval } = options;
  return refetchInterval !== false;
}
