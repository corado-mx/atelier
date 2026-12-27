// The built-in commands for `atelier-platform` (`ap`), in `--help` order.

import { COMMON_FLAGS } from './cli/args.ts';
import { runnable, type Runnable } from './cli/command.ts';
import { deploy } from './commands/deploy.ts';
import { flag } from './commands/flag.ts';
import { reset } from './commands/reset.ts';
import { rollback } from './commands/rollback.ts';
import { status } from './commands/status.ts';

/** Every built-in platform CLI command. */
export const COMMANDS: readonly Runnable[] = [
  runnable(deploy, COMMON_FLAGS),
  runnable(status, COMMON_FLAGS),
  runnable(flag, COMMON_FLAGS),
  runnable(rollback, COMMON_FLAGS),
  runnable(reset, COMMON_FLAGS),
];
