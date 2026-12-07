// The composition root: real adapters, the kit shipped beside the bundle, and the process's own
// arguments, output and exit code. Tests build their own context instead of importing this file.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realPorts } from './adapters.ts';
import { packageVersion } from './cli/package-version.ts';
import { internalFailure, runCli, type CliResult } from './cli/run.ts';
import { COMMANDS } from './registry.ts';

/**
 * Runs the CLI for this process.
 * @returns Nothing; sets the exit code.
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  // The bundle is `dist/atelier.mjs`, so the package root is one folder up.
  const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const ports = realPorts();
  let result: CliResult;
  try {
    const version = packageVersion(ports.files, packageRoot);
    result = await runCli(
      argv,
      { cwd: process.cwd(), ports, kit: { root: join(packageRoot, 'kit'), version } },
      COMMANDS,
    );
  } catch (error) {
    result = internalFailure(argv, error);
  }
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exit;
}

await main();
