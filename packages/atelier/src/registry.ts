// The built-in commands, in `--help` order.

import { COMMON_FLAGS } from './cli/args.ts';
import { runnable, type Runnable } from './cli/command.ts';
import { doctor } from './commands/doctor.ts';
import { install } from './commands/install.ts';

/** Every built-in command. */
export const COMMANDS: readonly Runnable[] = [
  runnable(install, COMMON_FLAGS),
  runnable(doctor, COMMON_FLAGS),
];
