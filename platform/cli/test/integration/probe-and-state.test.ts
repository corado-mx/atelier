import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fetchHttpProbe } from '../../src/adapters/probe.ts';
import { fileStateStore } from '../../src/adapters/state.ts';
import { httpProbeContract } from '../src/contracts/probe.contract.ts';
import { stateStoreContract } from '../src/contracts/state.contract.ts';

httpProbeContract('fetchHttpProbe (real local HTTP server)', async () => {
  let flakyPolls = 0;
  const server = createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200);
      res.end('ok');
      return;
    }
    if (req.url === '/flaky') {
      flakyPolls += 1;
      res.writeHead(flakyPolls < 3 ? 503 : 200);
      res.end(flakyPolls < 3 ? 'not ready' : 'ready');
      return;
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { location: '/ok' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP port');
  return {
    probe: fetchHttpProbe({ pollIntervalMs: 25, requestTimeoutMs: 500 }),
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    cleanup: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
});

stateStoreContract('fileStateStore (real filesystem)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atelier-platform-state-'));
  const existingFile = join(dir, 'manifest.json');
  writeFileSync(existingFile, 'hello-manifest', 'utf8');
  return {
    store: fileStateStore(dir),
    existingFile,
    missingFile: join(dir, 'absent.json'),
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
});

describe('fileStateStore stale lockfile recovery', () => {
  it('reclaims a stale lock left behind by a dead PID', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atelier-platform-lock-'));
    try {
      const stateDir = join(dir, 'state');
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(
        join(stateDir, 'candidate.lock'),
        JSON.stringify({ pid: 999_999_999, token: 'dead-holder', createdAt: Date.now() }),
        'utf8',
      );
      const store = fileStateStore(dir, { lockTimeoutMs: 1_000, lockPollMs: 10 });
      const result = await store.withEnvLock('candidate', () => Promise.resolve('reclaimed'));
      expect(result).toBe('reclaimed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
