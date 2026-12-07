// Entry point of `.atelier/guard.mjs`. Usage: node .atelier/guard.mjs --host claude|antigravity
// Reads the hook input on stdin and prints the host's decision.

import { readFileSync } from 'node:fs';
import { realPorts } from './adapters.ts';
import { hostArgument, runGuard } from './guard.ts';
import { renderFailure, type Rendered } from './host.ts';

/**
 * Reads stdin, runs the guard, prints the result and sets the exit code.
 * @returns Nothing.
 */
function main(): void {
  let rendered: Rendered;
  try {
    rendered = runGuard(process.argv.slice(2), readFileSync(0, 'utf8'), realPorts(process.env));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    rendered = renderFailure(hostArgument(process.argv.slice(2)), message);
  }
  process.stdout.write(rendered.stdout);
  process.stderr.write(rendered.stderr);
  process.exitCode = rendered.exitCode;
}

main();
