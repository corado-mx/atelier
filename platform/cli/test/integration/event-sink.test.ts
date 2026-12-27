import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileEventSink } from '../../src/adapters/event-sink.ts';
import { eventSinkContract } from '../src/contracts/event-sink.contract.ts';

eventSinkContract('file (platform/events/<env>.jsonl)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atelier-platform-events-'));
  return {
    sink: fileEventSink(dir),
    injectRawLine: (env, rawLine) => {
      mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, `${env}.jsonl`), `${rawLine}\n`, 'utf8');
    },
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
});
