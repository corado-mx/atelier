// Composition root for `atelier-platform` (`ap`): wires real adapters, process arguments,
// stdout/stderr, and exit code. Tests construct their own context instead of importing this file.

import { realPorts } from './adapters/index.ts';
import { internalFailure, runCli, type CliResult } from './cli/run.ts';
import { COMMANDS } from './registry.ts';

/**
 * Runs the `atelier-platform` CLI for this process.
 * @returns Nothing; sets `process.exitCode`.
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cwd = process.cwd();
  let result: CliResult;
  try {
    const ports = realPorts(cwd);
    result = await runCli(argv, { cwd, ports }, COMMANDS);
  } catch (error) {
    result = internalFailure(argv, error);
  }
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exit;
}

await main();
