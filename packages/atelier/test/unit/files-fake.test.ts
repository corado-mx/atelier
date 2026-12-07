import { filesContract } from '../src/contracts/files.contract.ts';
import { fakeFiles } from '../src/fakes/files.ts';

filesContract('the in-memory fake', () => ({
  files: fakeFiles(),
  root: '/scratch',
  cleanup: () => undefined,
}));
