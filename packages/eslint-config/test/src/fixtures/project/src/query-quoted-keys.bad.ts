/** Query options written with quoted keys. */
export const issueQuery = {
  queryKey: ['issues'],
  'refetchInterval': 5000,
};

/** Mutation options written with quoted keys. */
export const updateIssue = {
  'onMutate': (): { previous: string } => ({ previous: 'old title' }),
};
