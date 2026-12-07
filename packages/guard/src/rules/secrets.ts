// Secrets: no secret in a commit or push (gitleaks), and no command or read that prints one.

import { join } from 'node:path';
import { ghCall, gitCall, pushPlan, type GitCall } from '../git.ts';
import { globTargetsSecrets, resolvePath, secretTarget } from '../paths.ts';
import { GuardError, mustRun } from '../ports.ts';
import { afterOptions, hasOption, splitArgs, type OptionSpec } from '../shell/options.ts';
import type { Word } from '../shell/parse.ts';
import type { Invocation } from '../shell/unwrap.ts';
import type { Context, DenyRule } from './types.ts';
import { gitFolder, programFolders } from './where.ts';

/** Time limit for one gitleaks scan, in milliseconds; the call's shared deadline may cut it. */
const SCAN_TIMEOUT_MS = 25_000;

/** New files read into one scan, at most, so a huge `git add .` cannot stall the hook. */
const MAX_NEW_FILES = 200;

/** Flags every gitleaks run gets: no banner, findings redacted, only errors logged. */
const GITLEAKS_FLAGS = ['--no-banner', '--redact', '--log-level', 'error'];

/** A ref the guard passes to git: no leading dash, no spaces, only ref characters. */
const PLAIN_REF = /^(?!-)[\w./@^~+-]+$/;

/** `git commit` options that take a value, so a message such as `-m "-a fix"` is not a flag. */
export const COMMIT_OPTIONS: OptionSpec = {
  short: 'mFCct',
  long: [
    '--message',
    '--file',
    '--reuse-message',
    '--reedit-message',
    '--template',
    '--author',
    '--date',
    '--fixup',
    '--squash',
    '--trailer',
    '--cleanup',
    '--pathspec-from-file',
  ],
};

/**
 * Runs one gitleaks scan.
 * @param ctx What the rule can read.
 * @param root The repository root.
 * @param args gitleaks arguments.
 * @param what What is scanned, for the reason.
 * @param input Text for `gitleaks stdin`.
 * @returns A reason when the scan fails or finds a secret.
 * @throws {GuardError} When gitleaks cannot run, or the call's deadline has passed.
 */
function scan(
  ctx: Context,
  root: string,
  args: string[],
  what: string,
  input?: string,
): string | undefined {
  const options = {
    cwd: root,
    timeoutMs: SCAN_TIMEOUT_MS,
    ...(input === undefined ? {} : { input }),
  };
  const result = ctx.ports.run('gitleaks', [...args, ...GITLEAKS_FLAGS], options);
  if (result.error !== undefined) {
    throw new GuardError(
      `gitleaks could not scan ${what} (${result.error}). Install gitleaks so commits and pushes can be scanned.`,
    );
  }
  if (result.status === 0) return undefined;
  return `gitleaks found a secret in ${what}, or could not scan it (exit ${String(result.status)}). Remove the secret; rerun \`gitleaks ${args.join(' ')} -v --redact\` to see where.`;
}

/**
 * Reads the untracked, not ignored files the chained `git add` commands would stage. `git add -u`
 * stages tracked files only, so it adds none.
 * @param ctx What the rule can read.
 * @param root The repository root.
 * @param adds The `git add` commands.
 * @returns The files' text, joined; empty when no add can stage a new file.
 * @throws {GuardError} When there are too many to scan.
 */
function newFilesText(ctx: Context, root: string, adds: readonly GitCall[]): string {
  const adding = adds
    .map((add) => splitArgs(add.args, { short: '', long: ['--pathspec-from-file', '--chmod'] }))
    .filter((split) => !hasOption(split, '-u', '--update'));
  const everything = adding.some(
    (split) =>
      hasOption(split, '-A', '--all') || split.operands.some((w) => ['.', ':/'].includes(w.value)),
  );
  const specs = adding.flatMap((split) => split.operands.map((w) => w.value));
  if (!everything && specs.length === 0) return '';
  const listed = mustRun(
    ctx.ports,
    'git',
    ['ls-files', '--others', '--exclude-standard', '-z', '--', ...(everything ? [] : specs)],
    { cwd: root, timeoutMs: 10_000 },
  );
  const files = listed.stdout.split('\0').filter((file) => file !== '');
  if (files.length > MAX_NEW_FILES) {
    throw new GuardError(
      `the chained git add stages ${String(files.length)} new files, more than the ${String(MAX_NEW_FILES)} the guard scans. Run git add first, then commit.`,
    );
  }
  return files.map((file) => ctx.ports.readText(join(root, file)) ?? '').join('\n');
}

/**
 * Finds the repository a git command acts on.
 * @param ctx What the rule can read.
 * @param folder The folder the command acts on, or undefined when a variable decides it.
 * @returns The repository root, or undefined outside a repository.
 * @throws {GuardError} When the folder cannot be known.
 */
function targetRoot(ctx: Context, folder: string | undefined): string | undefined {
  if (folder === undefined) {
    throw new GuardError(
      'the repository this command commits or pushes in is not readable from the command (a variable folder, or --git-dir). Run it from that repository.',
    );
  }
  if (folder === ctx.cwd) return ctx.repo.root();
  // A folder that does not exist leaves the shell where it was (`cd x; git push`).
  if (!ctx.ports.exists(folder)) return ctx.repo.root();
  const result = mustRun(ctx.ports, 'git', ['rev-parse', '--show-toplevel'], {
    cwd: folder,
    timeoutMs: 5_000,
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** Denies a commit or push when gitleaks finds a secret in what it records. */
export const commitSecrets: DenyRule = {
  id: 'no-secrets-in-commits',
  title: 'Deny git commit and git push when gitleaks finds a secret in what they record',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell'],
  check(call, ctx) {
    const reasons: string[] = [];
    const adds: GitCall[] = [];
    const home = ctx.ports.env['HOME'];
    const folders = programFolders(call.programs, ctx.cwd, home);
    call.programs.forEach((inv, index) => {
      const git = gitCall(inv);
      if (git === undefined) return;
      if (git.sub === 'add') {
        adds.push(git);
        return;
      }
      if (git.sub !== 'commit' && git.sub !== 'push') return;
      const root = targetRoot(ctx, gitFolder(inv, folders[index], home));
      if (root === undefined) return;
      const found: (string | undefined)[] = [];
      if (git.sub === 'commit') {
        const commitAll = hasOption(splitArgs(git.args, COMMIT_OPTIONS), '-a', '--all');
        found.push(
          scan(ctx, root, ['git', '--pre-commit', '--staged', root], 'the staged changes'),
        );
        if (commitAll || adds.length > 0) {
          found.push(scan(ctx, root, ['git', '--pre-commit', root], 'the unstaged changes'));
        }
        const text = newFilesText(ctx, root, adds);
        if (text !== '') found.push(scan(ctx, root, ['stdin'], 'the new files', text));
      } else {
        const plan = pushPlan(git.args);
        if (plan.dryRun) return;
        const sources = plan.everyBranch
          ? ['--branches']
          : plan.targets.flatMap((target) => {
              if (target.kind === 'head') return ['HEAD'];
              return target.source === undefined ? [] : [target.source];
            });
        const revs = sources.length === 0 || plan.bare ? ['HEAD'] : sources;
        const odd = revs.filter((rev) => rev !== '--branches' && !PLAIN_REF.test(rev));
        if (odd.length > 0) {
          reasons.push(
            `The push source ${JSON.stringify(odd[0])} is not a plain ref, so it cannot be scanned. Write a branch name or commit.`,
          );
          return;
        }
        const logOpts = `--log-opts=${[...revs, '--not', '--remotes'].join(' ')}`;
        found.push(scan(ctx, root, ['git', logOpts, root], 'the commits this push sends'));
      }
      reasons.push(...found.filter((reason): reason is string => reason !== undefined));
    });
    return reasons;
  },
};

/** Programs that print a file's content. */
const READERS = new Set([
  'cat',
  'tac',
  'less',
  'more',
  'most',
  'head',
  'tail',
  'bat',
  'batcat',
  'nl',
  'od',
  'xxd',
  'hexdump',
  'strings',
  'base64',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'ag',
  'ack',
  'awk',
  'gawk',
  'sed',
  'cut',
  'sort',
  'uniq',
  'diff',
  'jq',
  'yq',
  'column',
  'paste',
  'get-content',
  'gc',
  'type',
  'select-string',
]);

/** grep's value options, and the options that give it the pattern. */
const GREP = {
  spec: {
    short: 'efmABCdD',
    long: [
      '--regexp',
      '--file',
      '--max-count',
      '--context',
      '--include',
      '--exclude',
      '--exclude-dir',
    ],
  },
  given: ['-e', '-f', '--regexp', '--file'],
};

/** awk's value options, and the options that give it the program. */
const AWK = {
  spec: { short: 'fvF', long: ['--file', '--assign', '--field-separator'] },
  given: ['-f', '--file'],
};

/**
 * Readers whose first operand is a pattern or program, not a file, unless an option gave it.
 * Each maps to its value-taking options and the options that supply the pattern.
 */
const PATTERN_FIRST: Readonly<Record<string, { spec: OptionSpec; given: readonly string[] }>> = {
  grep: GREP,
  egrep: GREP,
  fgrep: GREP,
  gawk: AWK,
  rg: {
    spec: {
      short: 'efgtTmABCM',
      long: ['--regexp', '--file', '--glob', '--iglob', '--type', '--max-count', '--context'],
    },
    given: ['-e', '-f', '--regexp', '--file'],
  },
  ag: { spec: { short: 'GmABC', long: ['--file-search-regex', '--ignore'] }, given: [] },
  ack: { spec: { short: 'm', long: ['--type', '--match'] }, given: ['--match'] },
  awk: AWK,
  sed: {
    spec: { short: 'efl', long: ['--expression', '--file', '--line-length'] },
    given: ['-e', '-f', '--expression', '--file'],
  },
  jq: {
    spec: { short: 'fL', long: ['--from-file', '--arg', '--argjson', '--indent'] },
    given: ['-f', '--from-file'],
  },
  yq: {
    spec: { short: 'oIp', long: ['--output-format', '--indent', '--input-format'] },
    given: [],
  },
};

/**
 * Lists the file operands of a reader: its operands, less the pattern or program in front.
 * @param inv A reader.
 * @returns The operands that name files.
 */
function readerFiles(inv: Invocation): readonly Word[] {
  const pattern = PATTERN_FIRST[inv.name];
  if (pattern === undefined) return splitArgs(inv.args, { short: '', long: [] }).operands;
  const split = splitArgs(inv.args, pattern.spec);
  return hasOption(split, ...pattern.given) ? split.operands : split.operands.slice(1);
}

/**
 * Tells whether a grep-like reader searches folders recursively and reads hidden files.
 * @param inv A reader.
 * @returns True for `grep -r`, `rg --hidden` or `rg -uu`.
 */
function recursiveWithHidden(inv: Invocation): boolean {
  const words = inv.args.map((arg) => arg.value);
  if (['grep', 'egrep', 'fgrep'].includes(inv.name)) {
    return words.some(
      (w) => /^-[a-zA-Z]*[rR]/.test(w) || ['--recursive', '--dereference-recursive'].includes(w),
    );
  }
  if (inv.name === 'rg') return words.some((w) => w === '--hidden' || /^-[a-zA-Z]*uu/.test(w));
  return false;
}

/**
 * Tells whether a file glob matches a file name. `*` and `?` match within the name.
 * @param glob The glob, such as `*.env`.
 * @param name The file name.
 * @returns True when it matches.
 */
function globMatches(glob: string, name: string): boolean {
  const source = glob
    .split('')
    .map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[\\^$.|+()[\]{}]/g, '\\$&')))
    .join('');
  return new RegExp(`^${source}$`).test(name);
}

/**
 * Tells whether a recursive search's include and exclude globs let it read a `.env` file:
 * grep's `--include` and `--exclude`, and rg's `-g`/`--glob`, where a leading `!` excludes.
 * @param inv A recursive grep or rg.
 * @returns True when a `.env` file stays in the search.
 */
function searchesEnvFile(inv: Invocation): boolean {
  const pattern = PATTERN_FIRST[inv.name];
  if (pattern === undefined) return true;
  const split = splitArgs(inv.args, pattern.spec);
  /** Reads the values of the named options. */
  const values = (...names: string[]): string[] =>
    split.options.filter((o) => names.includes(o.name)).map((o) => o.value?.value ?? '');
  const includes: string[] = [];
  const excludes: string[] = [];
  if (inv.name === 'rg') {
    for (const glob of values('-g', '--glob', '--iglob')) {
      if (glob.startsWith('!')) excludes.push(glob.slice(1));
      else includes.push(glob);
    }
  } else {
    includes.push(...values('--include'));
    excludes.push(...values('--exclude'));
  }
  if (excludes.some((glob) => globMatches(glob, '.env'))) return false;
  return includes.length === 0 || includes.some((glob) => globMatches(glob, '.env'));
}

/** Variable names that hold secrets by convention. */
const SECRET_NAME =
  /TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIAL/i;

/**
 * Lists why one program prints a secret value.
 * @param inv The program.
 * @param folder The folder it runs in, or undefined when unknown.
 * @param ctx What the rule can read.
 * @returns Reasons; empty when it prints none.
 */
function printsSecret(inv: Invocation, folder: string | undefined, ctx: Context): string[] {
  const reasons: string[] = [];
  const home = ctx.ports.env['HOME'];
  const here = folder ?? ctx.cwd;
  const via = inv.via.length > 0 ? ` (under ${inv.via.join(', ')})` : '';
  const operands = splitArgs(inv.args, { short: '', long: [] }).operands;
  if (inv.name === 'env') {
    reasons.push(
      `env${via} prints environment values, secrets included. Read only the variable you need, by name, without printing it.`,
    );
  }
  if (inv.name === 'printenv') {
    const secret = operands.find((arg) => SECRET_NAME.test(arg.value));
    if (operands.length === 0) {
      reasons.push(`printenv${via} prints every environment value, secrets included.`);
    } else if (secret !== undefined) {
      reasons.push(`printenv${via} would print ${secret.value}. Never print a secret value.`);
    }
  }
  if (
    (inv.name === 'export' || inv.name === 'set') &&
    inv.args.every((arg) => arg.value === '-p')
  ) {
    reasons.push(`${inv.name} with no arguments prints every variable, secrets included.`);
  }
  if (inv.name === 'echo' || inv.name === 'printf' || inv.name === 'write-output') {
    const secret = inv.args.flatMap((arg) => arg.variables).find((name) => SECRET_NAME.test(name));
    if (secret !== undefined) {
      reasons.push(`${inv.name} would print $${secret}. Never print a secret value.`);
    }
  }
  if (inv.name === 'bws') {
    const rest = afterOptions(inv.args, {
      short: 'tocfpu',
      long: ['--access-token', '--output', '--color', '--profile', '--server-url', '--config-file'],
    });
    if (rest[0]?.value === 'secret' && ['get', 'list'].includes(rest[1]?.value ?? '')) {
      reasons.push(
        `bws secret ${rest[1]?.value ?? ''} prints secret values. Pass secrets with bws run -- <command>.`,
      );
    }
  }
  const gh = ghCall(inv);
  if (gh?.group === 'auth') {
    const showsToken =
      gh.sub === 'token' ||
      (gh.sub === 'status' && gh.args.some((a) => ['-t', '--show-token'].includes(a.value)));
    if (showsToken) reasons.push('This gh command prints the GitHub token.');
  }
  const inPlace =
    inv.name === 'sed' && inv.args.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a.value));
  if (READERS.has(inv.name) && !inPlace) {
    const files = readerFiles(inv);
    for (const operand of files) {
      const kind = secretTarget(resolvePath(operand.value, here, home), home);
      if (kind !== undefined) {
        reasons.push(`${operand.value} reaches secrets (${kind}); reading it prints them.`);
      }
    }
    if (recursiveWithHidden(inv) && searchesEnvFile(inv)) {
      const scopes =
        files.length === 0 ? [here] : files.map((w) => resolvePath(w.value, here, home));
      const holding = scopes.find((dir) => ctx.ports.exists(join(dir, '.env')));
      if (holding !== undefined) {
        reasons.push(
          `This recursive search reads ${join(holding, '.env')}. Exclude it, such as --exclude='.env*'.`,
        );
      }
    }
  }
  for (const redirect of inv.redirects) {
    if (redirect.op !== '<' || redirect.target === undefined || inv.name === '') continue;
    const kind = secretTarget(resolvePath(redirect.target.value, here, home), home);
    if (kind !== undefined) {
      reasons.push(`${redirect.target.value} reaches secrets (${kind}); reading it prints them.`);
    }
  }
  return reasons;
}

/** Denies commands and reads that print secret values. A net for mistakes, not a boundary. */
export const secretPrinting: DenyRule = {
  id: 'no-printing-secrets',
  title: 'Deny env, printenv, bws secret get, gh auth token and reading .env or key files',
  profile: 'core',
  event: 'PreToolUse',
  tools: ['shell', 'read', 'search'],
  check(call, ctx) {
    if (call.tool.kind === 'shell') {
      const folders = programFolders(call.programs, ctx.cwd, ctx.ports.env['HOME']);
      return call.programs.flatMap((inv, index) => printsSecret(inv, folders[index], ctx));
    }
    const home = ctx.ports.env['HOME'];
    const reasons = call.tool.paths.flatMap((path) => {
      const kind = secretTarget(path, home);
      return kind === undefined
        ? []
        : [`${path} reaches secrets (${kind}); reading it shows them.`];
    });
    const glob = call.tool.glob;
    if (
      glob !== undefined &&
      (globTargetsSecrets(glob) || secretTarget(glob, home) !== undefined)
    ) {
      reasons.push(`The search glob ${glob} targets secrets files.`);
    }
    return reasons;
  },
};
