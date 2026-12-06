// Fail unless the pull request title is `<TICKET-ID> <type>[(scope)][!]: <summary>`. Bot PRs are exempt.
const title = process.env.PR_TITLE ?? '';
const author = process.env.PR_AUTHOR ?? '';
const headRef = process.env.HEAD_REF ?? '';
const isExempt =
  author === 'renovate[bot]' ||
  author === 'changesets[bot]' ||
  (author === 'github-actions[bot]' && headRef.startsWith('changeset-release/'));
if (isExempt) {
  console.log(`Exempt bot PR by ${author} (${headRef}).`);
  process.exit(0);
}
const pattern =
  /^[A-Z]+-\d+ (feat|fix|docs|refactor|test|build|ci|chore|perf|revert)(\(.+\))?!?: .+/;
if (!pattern.test(title)) {
  console.error(`::error::PR title does not match required format: ${title}`);
  console.error('Expected: <TICKET-ID> <type>[(scope)][!]: <summary>');
  process.exit(1);
}
console.log(`Valid PR title: ${title}`);
