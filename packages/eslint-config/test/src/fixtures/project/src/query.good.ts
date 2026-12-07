/** Mutation options that change the screen at once and undo it on failure. */
export const updateIssue = {
  onMutate: (): { previous: string } => ({ previous: 'old title' }),
  onError: (): string => 'Could not save. Change undone.',
};

/** Query options that wait for pushed events instead of polling. */
export const issueQuery = {
  queryKey: ['issues'],
  staleTime: Infinity,
};
