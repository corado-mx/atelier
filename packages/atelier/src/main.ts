// The composition root: real adapters, the kit shipped beside the bundle, and the process's own
// arguments, output and exit code. Tests build their own context instead of importing this file.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realPorts } from './adapters.ts';
import { runCli } from './cli/run.ts';
import { COMMANDS } from './registry.ts';

/**
 * Runs the CLI for this process.
 * @returns Nothing; sets the exit code.
 */
async function main(): Promise<void> {
  // The bundle is `dist/atelier.mjs`, so the package root is one folder up.
  const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const ports = realPorts();
  const manifest: unknown = JSON.parse(
    new TextDecoder().decode(ports.files.read(join(packageRoot, 'package.json'))),
  );
  const version =
    typeof manifest === 'object' && manifest !== null && 'version' in manifest
      ? String(manifest.version)
      : '0.0.0';
  const result = await runCli(
    process.argv.slice(2),
    { cwd: process.cwd(), ports, kit: { root: join(packageRoot, 'kit'), version } },
    COMMANDS,
  );
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exit;
}

await main();
