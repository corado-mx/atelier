import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realPorts } from '../../src/adapters.ts';
import { filesContract } from '../src/contracts/files.contract.ts';

filesContract('the real file system', () => {
  const root = mkdtempSync(join(tmpdir(), 'atelier-files-'));
  return {
    files: realPorts().files,
    root,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
    },
  };
});
