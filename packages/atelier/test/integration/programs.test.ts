import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { realPorts } from '../../src/adapters.ts';

describe('the real Programs adapter', () => {
  it('runs a program from a neutral folder, never the current one', () => {
    const result = realPorts().programs.run('node', ['-e', 'process.stdout.write(process.cwd())']);
    expect(result.status).toBe(0);
    expect(realpathSync(result.stdout)).toBe(realpathSync(tmpdir()));
  });

  it('reports a missing program with an error and empty output', () => {
    const result = realPorts().programs.run('atelier-no-such-program', ['--version']);
    expect(result.error).toBeDefined();
    expect(result.stdout).toBe('');
  });
});
