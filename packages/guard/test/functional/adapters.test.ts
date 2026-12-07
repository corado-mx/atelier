import { expect, test } from 'vitest';
import { realPorts } from '../../src/adapters.ts';

test('a child that ignores SIGTERM still ends at its time limit', () => {
  const started = Date.now();
  const result = realPorts(process.env).run(
    process.execPath,
    ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
    { cwd: process.cwd(), timeoutMs: 300 },
  );
  expect(result.error).toBeDefined();
  expect(Date.now() - started).toBeLessThan(5_000);
}, 10_000);
