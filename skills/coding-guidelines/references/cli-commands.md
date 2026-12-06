# CLI commands: parse, preflight, run, print

Every command implements one interface and the same flag rules.

| Stage       | Does                                                                 | Never                             |
| ----------- | -------------------------------------------------------------------- | --------------------------------- |
| `parse`     | Pure. Turns argv into typed input and returns every refusal at once  | Reads files, network or the clock |
| `preflight` | Read-only checks against the world (files exist, versions, auth)     | Writes anything when it refuses   |
| `run`       | Does the work through ports; with `--dry-run`, returns the plan only | Prints                            |
| `print`     | Renders the result as text, or as the JSON envelope with `--json`    | Changes state                     |

| Rule                                                                                            | Why                                                   |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Every command takes `--json` and `--dry-run`; on read-only commands `--dry-run` changes nothing | Scripts and agents can call any command the same way  |
| `--json` prints one envelope: `{ ok, command, data, refusals, warnings }`                       | One parser for every command                          |
| Exit codes: 0 success, 1 refused or a check failed, 2 usage error, 3 internal error             | Callers branch on the code, not on text               |
| Inputs come as `--x`, `--x-file` and `--x-stdin`; a flag has the same kind in every command     | No guessing whether a flag takes text or a path       |
| Parse with `node:util` `parseArgs` in strict token mode, in one adapter file                    | An unknown or mistyped flag is refused, never ignored |
| Scripts export their functions and run only behind a main-module guard                          | The same code is a CLI, a library and a test subject  |

Wrong (an unknown flag is ignored, and the command writes before it has checked everything):

```ts
const args = minimist(process.argv.slice(2));
writeFileSync(args.out, render(args.input));
if (!existsSync(args.input)) console.error('missing input');
```

Right:

```ts
/** One command: pure parse, read-only preflight, then run and print. */
export interface Command<Input, Result> {
  /** Turns argv into input, or returns every refusal at once. */
  parse(
    argv: readonly string[],
  ): { input: Input; refusals: [] } | { input: null; refusals: Refusal[] };
  /** Checks the world without writing; returns every refusal at once. */
  preflight(input: Input): Promise<Refusal[]>;
  /** Does the work, or only plans it when dryRun is set. */
  run(input: Input, options: { dryRun: boolean }): Promise<Result>;
  /** Renders the result for people or as the JSON envelope. */
  print(result: Result, options: { json: boolean }): string;
}
```

Tests prove the contract: `parse` is pure and returns every refusal, `preflight` writes nothing when
it refuses, and every command accepts `--json` and `--dry-run`.
