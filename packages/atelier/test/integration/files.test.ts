import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realPorts } from '../../src/adapters.ts';
import { filesContract } from '../src/contracts/files.contract.ts';

filesContract('the real file system', () => {
  const base = mkdtempSync(join(tmpdir(), 'atelier-files-'));
  const root = join(base, 'repo');
  const outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  return {
    files: realPorts().files,
    root,
    outside,
    link: (path) => {
      symlinkSync(outside, path, 'dir');
    },
    cleanup: () => {
      rmSync(base, { recursive: true, force: true });
    },
  };
});
