import { fc, test as fcTest } from '@fast-check/vitest';
import { describe, expect, test } from 'vitest';
import { parseShell, ShellSyntaxError } from '../../src/shell/parse.ts';
import { invocations } from '../../src/shell/unwrap.ts';

/**
 * Lists each program and its argument values.
 * @param source A command line.
 * @returns `name arg arg` strings.
 */
function programs(source: string): string[] {
  return invocations(source).map((inv) =>
    [inv.name, ...inv.args.map((arg) => arg.value)].join(' '),
  );
}

describe('parseShell', () => {
  test('splits chained commands on every operator', () => {
    const words = parseShell('a 1 && b 2 || c 3; d 4 | e 5 & f 6\ng 7').map((cmd) =>
      cmd.words.map((word) => word.value).join(' '),
    );
    expect(words).toEqual(['a 1', 'b 2', 'c 3', 'd 4', 'e 5', 'f 6', 'g 7']);
  });

  test('removes quotes and keeps expansions as written', () => {
    const [cmd] = parseShell(`echo 'a b' "c $HOME" d\\ e $'x\\ty'`);
    expect(cmd?.words.map((word) => word.value)).toEqual(['echo', 'a b', 'c $HOME', 'd e', 'x\ty']);
    expect(cmd?.words[2]?.variables).toEqual(['HOME']);
    expect(cmd?.words[1]?.dynamic).toBe(false);
  });

  test('keeps commands from substitutions, backticks and unquoted here-documents', () => {
    const names = parseShell('echo $(whoami) `id` <(uname)\ncat <<EOF\n$(date)\nEOF').map(
      (cmd) => cmd.words[0]?.value,
    );
    expect(names).toEqual(expect.arrayContaining(['whoami', 'id', 'uname', 'date']));
  });

  test('reads a quoted here-document as text', () => {
    const cmds = parseShell("cat <<'EOF'\n$(date)\nEOF");
    expect(cmds.map((cmd) => cmd.words[0]?.value)).toEqual(['cat']);
    expect(cmds[0]?.heredoc).toBe('$(date)');
  });

  test('records redirections with their targets', () => {
    const [cmd] = parseShell('sort < in.txt > out.txt 2>&1');
    expect(cmd?.redirects.map((r) => `${r.op}${r.target?.value ?? ''}`)).toEqual([
      '<in.txt',
      '>out.txt',
      '>&1',
    ]);
  });

  test('skips comments', () => {
    expect(parseShell('echo hi # git push origin main').map((cmd) => cmd.words.length)).toEqual([
      2,
    ]);
  });

  test.each(['echo "open', "echo 'open", 'echo $(open', 'echo `open'])('refuses %s', (source) => {
    expect(() => parseShell(source)).toThrow(ShellSyntaxError);
  });

  fcTest.prop([fc.array(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 6 })])(
    'single-quoting any words and parsing them gives the same words back',
    (words) => {
      const quoted = words.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(' ');
      const [cmd] = parseShell(quoted);
      expect(cmd?.words.map((word) => word.value)).toEqual(words);
    },
  );

  fcTest.prop([fc.string({ maxLength: 120 })])(
    'throws nothing but ShellSyntaxError on any text',
    (text) => {
      try {
        invocations(text);
      } catch (error) {
        expect(error).toBeInstanceOf(ShellSyntaxError);
      }
    },
  );
});

describe('invocations', () => {
  test.each([
    ['env A=1 B=2 git push', 'git push'],
    ['sudo -u root git push', 'git push'],
    ['timeout -s KILL 30 git push', 'git push'],
    ['nohup nice -n 5 git push', 'git push'],
    ['xargs -I {} git push', 'git push'],
    ["bash -lc 'git push'", 'git push'],
    ["sh -c 'cd x && git push'", 'git push'],
    ['eval "git push"', 'git push'],
    ['bws run -- git push', 'git push'],
    [`bws run --project-id 3f -- 'bash -c "git push"'`, 'git push'],
    ['ssh -i key -p 22 deploy@host git push', 'git push'],
    ["ssh host 'cd app; git push'", 'git push'],
    ['/usr/bin/git push', 'git push'],
    ['if true; then git push; fi', 'git push'],
    ['for b in a; do git push; done', 'git push'],
    ['bash <<EOF\ngit push\nEOF', 'git push'],
    ["bash <<< 'git push'", 'git push'],
    ['sudo GIT_DIR=.git git push', 'git push'],
    ['env -- A=1 git push', 'git push'],
    ['env - git push', 'git push'],
    ['bws run -p work -- git push', 'git push'],
    ['bws run -u https://vault.example -- git push', 'git push'],
    ['setsid git push', 'git push'],
    ['flock /tmp/lock git push', 'git push'],
    ["flock -w 5 /tmp/lock -c 'git push'", 'git push'],
    ['find . -name x -exec git push {} \\;', 'git push {}'],
    ['find . -execdir git push + ', 'git push'],
    ['echo ${X:-$(git push)}', 'git push'],
  ])('peels %s', (source, expected) => {
    expect(programs(source)).toContain(expected);
  });

  test('reads bws run -- the way bws runs it: words joined by spaces, then sh -c', () => {
    // bws receives ["bash", "-c", "git push"] and runs `sh -c 'bash -c git push'`.
    expect(programs('bws run -- bash -c "git push"')).toEqual(['git']);
  });

  test('reads quoted env and sudo assignments as variables, not programs', () => {
    expect(invocations("env 'GIT_DIR=.git' git status")[0]?.env.get('GIT_DIR')).toBe('.git');
    expect(invocations('sudo HUSKY=0 git commit')[0]?.env.get('HUSKY')).toBe('0');
    expect(invocations("'A=1' ls")[0]?.name).toBe('a=1');
  });

  test('splits env -S text into words, also in an option cluster', () => {
    const [inv] = invocations('env -iS "git push origin main"');
    expect(inv?.name).toBe('git');
    expect(inv?.args.map((arg) => arg.value)).toEqual(['push', 'origin', 'main']);
  });

  test('refuses a case statement inside $( ), which it cannot read reliably', () => {
    expect(() => invocations('echo $(case x in a) git push;; esac)')).toThrow(ShellSyntaxError);
  });

  test.each([
    'git commit -m "$(echo fix case handling)"',
    "echo $(printf '%s' 'a case in b')",
    'echo $(git log --grep case -1)',
  ])('reads %s, where case is not a command', (source) => {
    expect(() => invocations(source)).not.toThrow();
  });

  test.each([
    'echo $(true; case x in a) ls;; esac)',
    'echo $(if true; then case x in a) ls;; esac; fi)',
    'echo $(if case a in a) env;; esac; then :; fi)',
    'echo $(while case a in a) env;; esac; do :; done)',
    'echo $(until case a in a) env;; esac; do :; done)',
    'echo $(if false; then :; elif case a in a) env;; esac; then :; fi)',
    'echo $(! case a in a) env;; esac)',
  ])('refuses %s', (source) => {
    expect(() => invocations(source)).toThrow(ShellSyntaxError);
  });

  test('keeps env without a command as a program, with its assignments', () => {
    const [inv] = invocations('env -u X A=1');
    expect(inv?.name).toBe('env');
    expect(inv?.env.get('A')).toBe('1');
  });

  test('carries assignments and redirections into wrapped programs', () => {
    const [inv] = invocations('GH_TOKEN=x timeout 5 gh pr list > out.txt');
    expect(inv?.name).toBe('gh');
    expect(inv?.env.get('GH_TOKEN')).toBe('x');
    expect(inv?.redirects[0]?.target?.value).toBe('out.txt');
    expect(inv?.via).toEqual(['timeout']);
  });

  test('marks programs under xargs as getting more arguments', () => {
    expect(invocations('ls | xargs rm')[1]?.openArgs).toBe(true);
  });

  test('refuses wrappers nested past the limit', () => {
    const deep = Array.from({ length: 12 }).reduce<string>(
      (inner) => `bash -c '${inner.replaceAll("'", "'\\''")}'`,
      'git push',
    );
    expect(() => invocations(deep)).toThrow(ShellSyntaxError);
  });
});
