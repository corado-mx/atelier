import { filesContract } from '../src/contracts/files.contract.ts';
import { fakeFiles } from '../src/fakes/files.ts';

filesContract('the in-memory fake', () => {
  const files = fakeFiles();
  return {
    files,
    root: '/scratch/repo',
    outside: '/scratch/outside',
    link: (path) => {
      files.link(path);
    },
    cleanup: () => undefined,
  };
});
