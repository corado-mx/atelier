/** Mutation options whose onError does nothing. */
export const updateIssue = {
  onMutate: (): { previous: string } => ({ previous: 'old title' }),
  onError: undefined,
};

export const updateTitle = {
  onMutate: (): { previous: string } => ({ previous: 'old title' }),
  onError: null,
};

export function noop(): void {}
