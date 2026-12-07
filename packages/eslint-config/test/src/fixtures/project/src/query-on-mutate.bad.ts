/** Mutation options that change the screen at once but never undo it. */
export const updateIssue = {
  onMutate: (): { previous: string } => ({ previous: 'old title' }),
};
