import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  blankNonCode,
  checkConfig,
  checkProject,
  checkRequiresPython,
  checkSuppression,
  cooldownDays,
  ignoresWithoutReason,
  main,
  parseToml,
  RULES,
  scanPython,
} from '../../skills/python-guidelines/scripts/check-python.mjs';

const refs = 'skills/python-guidelines/references';
const dir = mkdtempSync(join(tmpdir(), 'python-guidelines-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Writes files into a new project folder and returns its path.
 * @param {Record<string, string>} files Relative path to text.
 * @returns {string} The folder.
 */
function project(files) {
  const root = mkdtempSync(join(dir, 'project-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/**
 * Lists findings as "line:code".
 * @param {string} source Python source.
 * @param {{ init?: boolean }} [options] Scanner options.
 * @returns {string[]} Findings.
 */
const found = (source, options) => scanPython(source, options).map((f) => `${f.line}:${f.code}`);

/**
 * Runs the command line with stdout and stderr captured.
 * @param {string[]} argv Arguments.
 * @returns {{ code: number, out: string }} Exit code and stdout.
 */
function run(argv) {
  /** @type {string[]} */
  const written = [];
  const stdout = process.stdout.write;
  const stderr = process.stderr.write;
  process.stdout.write = (chunk) => {
    written.push(String(chunk));
    return true;
  };
  process.stderr.write = () => true;
  try {
    return { code: main(argv), out: written.join('') };
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
  }
}

const example = readFileSync(join(refs, 'pyproject.example.toml'), 'utf8');

describe('check-python: TOML reader', () => {
  it('reads tables, dotted keys, arrays of tables and inline tables', () => {
    const doc = parseToml(
      [
        '# comment',
        'title = "x" # trailing',
        'a.b = 1',
        '[tool.ruff.lint]',
        'select = [',
        '  "ALL", # every rule',
        ']',
        '[tool.ruff.lint.per-file-ignores]',
        '"test/**/*.py" = ["S101"]',
        '[[package]]',
        'name = "one"',
        'wheels = [{ url = "u", size = 1_000 }]',
        '[[package]]',
        'name = "two"',
        '[package.extra]',
        'ok = true',
        "'quoted key' = 'lit\\eral'",
      ].join('\n'),
    );
    assert.deepEqual(doc, {
      title: 'x',
      a: { b: 1 },
      tool: {
        ruff: { lint: { select: ['ALL'], 'per-file-ignores': { 'test/**/*.py': ['S101'] } } },
      },
      package: [
        { name: 'one', wheels: [{ url: 'u', size: 1000 }] },
        { name: 'two', extra: { ok: true, 'quoted key': 'lit\\eral' } },
      ],
    });
  });

  it('reads strings, numbers, booleans and dates', () => {
    const doc = parseToml(
      [
        's = "tab\\t\\u00e9\\"q\\""',
        'm = """',
        'one \\',
        '   two"""',
        "l = '''",
        "raw \\n'''",
        'f = -1.5e3',
        'h = 0xff',
        'n = nan',
        'd = 2026-12-06T00:00:00Z',
        'e = 2026-12-06',
      ].join('\n'),
    );
    assert.equal(doc.s, 'tab\té"q"');
    assert.equal(doc.m, 'one two');
    assert.equal(doc.l, 'raw \\n');
    assert.equal(doc.f, -1500);
    assert.equal(doc.h, 255);
    assert.ok(Number.isNaN(doc.n));
    assert.equal(doc.d, '2026-12-06T00:00:00Z');
    assert.equal(doc.e, '2026-12-06');
  });

  it('reads multi-line inline tables', () => {
    assert.deepEqual(parseToml('x = {\n  a = 1,\n  b = [2],\n}\n'), { x: { a: 1, b: [2] } });
  });

  it('names the line of a syntax error', () => {
    assert.throws(() => parseToml('a = 1\nb = \n'), /line 2/);
    assert.throws(() => parseToml('a = "open\n'), /unclosed string|newline/);
    assert.throws(() => parseToml('a = 1 b = 2'), /line 1: expected a new line/);
  });
});

describe('check-python: pyproject.toml settings', () => {
  it('passes the example config', () => {
    assert.deepEqual(checkConfig(example), []);
  });

  it('reads cooldown windows', () => {
    assert.equal(cooldownDays('3 days'), 3);
    assert.equal(cooldownDays('1 week'), 7);
    assert.equal(cooldownDays('P3D'), 3);
    assert.equal(cooldownDays('P1W'), 7);
    assert.equal(cooldownDays('2026-12-01T00:00:00Z'), null);
  });

  it('names every missing or weakened setting', () => {
    const weak = [
      '[project]',
      'name = "x"',
      '[tool.uv]',
      'exclude-newer = "1 day"',
      'preview = true',
      '[tool.ruff]',
      'preview = true',
      '[tool.ruff.lint]',
      'select = ["E", "F"]',
      'ignore = ["D", "E501"]',
      '[tool.mypy]',
      'strict = false',
      '[tool.pytest.ini_options]',
      'testpaths = ["tests"]',
    ].join('\n');
    const codes = checkConfig(weak).map((f) => f.code);
    assert.deepEqual([...new Set(codes)].sort(), [
      'mypy-setting',
      'mypy-strict',
      'pytest-import-mode',
      'pytest-strict',
      'pytest-testpaths',
      'pytest-warnings',
      'requires-python',
      'ruff-ignore-reason',
      'ruff-ignore-required',
      'ruff-preview',
      'ruff-select-all',
      'uv-cooldown',
      'uv-prerelease',
      'uv-preview',
      'uv-required-version',
    ]);
  });

  it('refuses a fixed exclude-newer date', () => {
    const fixed = example.replace(
      'exclude-newer = "3 days"',
      'exclude-newer = "2026-12-01T00:00:00Z"',
    );
    assert.deepEqual(
      checkConfig(fixed).map((f) => f.code),
      ['uv-cooldown'],
    );
  });

  it('accepts pytest settings in ini_options and -W error in addopts', () => {
    const ini = example.replace(
      /\[tool\.pytest\][\s\S]*$/,
      [
        '[tool.pytest.ini_options]',
        'strict = "true"',
        'testpaths = ["test"]',
        'addopts = "--import-mode=importlib -W error"',
        '',
      ].join('\n'),
    );
    assert.deepEqual(checkConfig(ini), []);
  });

  it('needs a reason on each ignore line, or a comment line right above', () => {
    const text = [
      '[tool.ruff.lint]',
      'ignore = [',
      '  "COM812", # the formatter owns trailing commas',
      '  "D203",',
      '  # the summary starts on the first line',
      '  "D213",',
      ']',
      '[tool.ruff.lint.per-file-ignores]',
      '"test/**/*.py" = ["S101"]',
      '"scripts/*.py" = ["T201"] # scripts print',
      '[tool.other]',
      'ignore = ["X1"]',
    ].join('\n');
    assert.deepEqual(ignoresWithoutReason(text), [4, 9]);
  });

  it('reports unreadable TOML as one finding', () => {
    assert.deepEqual(
      checkConfig('[project\n').map((f) => f.code),
      ['pyproject-unreadable'],
    );
  });
});

describe('check-python: the reference examples', () => {
  const scannable = [
    ['docstrings-everywhere', {}],
    ['no-export-lists', { init: true }],
    ['private-names', {}],
    ['no-any-or-cast', {}],
    ['suppression-reasons', {}],
  ];
  for (const [name, options] of scannable) {
    const text = readFileSync(join(refs, `${name}.md`), 'utf8');
    const wrong = /^## Wrong\n\n```python\n([\s\S]*?)```/m.exec(text)?.[1];
    const right = /^## Right\n\n```python\n([\s\S]*?)```/m.exec(text)?.[1];
    it(`${name}: finds the wrong example and passes the right one`, () => {
      assert.ok(wrong !== undefined && right !== undefined, 'both examples exist');
      assert.ok(scanPython(wrong, options).length > 0, 'the wrong example has findings');
      assert.deepEqual(scanPython(right, options), []);
    });
  }

  it('passes every other Python example in the references', () => {
    for (const name of ['enums', 'boundary-models', 'test-layout']) {
      const text = readFileSync(join(refs, `${name}.md`), 'utf8');
      const right = text.split('## Right')[1] ?? '';
      for (const block of right.matchAll(/```python\n([\s\S]*?)```/g)) {
        assert.deepEqual(scanPython(block[1]), [], `${name}`);
      }
    }
  });
});

describe('check-python: Python source', () => {
  it('finds missing docstrings on modules, classes, defs, one-liners and nested defs', () => {
    const source = [
      'import os',
      '',
      'class A:',
      '    x = 1',
      '',
      '    async def run(self) -> None: ...',
      '',
      'def outer(',
      '    a: int = (1),',
      ') -> dict[str, int]:',
      '    """Outer."""',
      '    def inner(): return 1',
      '    return {}',
    ].join('\n');
    assert.deepEqual(found(source), [
      '1:docstring-missing',
      '3:docstring-missing',
      '6:docstring-missing',
      '12:docstring-missing',
    ]);
  });

  it('accepts docstrings after comments, decorators, prefixes and one-line bodies', () => {
    const source = [
      '#!/usr/bin/env python',
      '# a comment',
      'r"""Module."""',
      '',
      '@decorator(',
      '    "arg",',
      ')',
      'class A(Base, metaclass=Meta):  # comment',
      '',
      '    # comment',
      "    '''Class.'''",
      '',
      '    def f(self, x: str = "):") -> None:',
      '        """F."""',
      '',
      'def g(): """G."""',
    ].join('\n');
    assert.deepEqual(found(source), []);
  });

  it('skips @overload stubs', () => {
    const source = [
      '"""M."""',
      'from typing import overload',
      '',
      '@overload',
      'def f(x: int) -> int: ...',
      '@typing.overload',
      'def f(x: str) -> str: ...',
      'def f(x: int | str) -> int | str:',
      '    """F."""',
      '    return x',
    ].join('\n');
    assert.deepEqual(found(source), []);
  });

  it('ignores names in strings, f-string fields and comments', () => {
    const source = [
      '"""Mentions __all__, Any and def x: in text."""',
      '# __all__ = ["x"]; from typing import Any',
      'X = f"{d["__all__"]} {y!r:>{width}}"',
      'Y = \'__secret\' + """def f():"""',
    ].join('\n');
    assert.deepEqual(found(source), []);
  });

  it('finds __all__, Any, cast and name mangling, also in multi-line imports', () => {
    const source = [
      '"""M."""',
      'import typing',
      'from typing import (',
      '    Any,',
      '    cast,',
      ')',
      '__all__ = ["f"]',
      'X: typing.Any = typing.cast("int", 1)',
      'class A:',
      '    """A."""',
      '    def __init__(self) -> None:',
      '        """Init."""',
      '        self.__count = 0',
    ].join('\n');
    assert.deepEqual(found(source), [
      '3:no-any',
      '3:no-cast',
      '7:dunder-all',
      '8:no-any',
      '8:no-cast',
      '13:name-mangling',
    ]);
  });

  it('finds imports only in an __init__.py', () => {
    const source = '"""P."""\nfrom p.m import f\nimport os\n';
    assert.deepEqual(found(source, { init: true }), ['2:init-import', '3:init-import']);
    assert.deepEqual(found(source), []);
  });

  it('needs a code and a reason on every suppression', () => {
    const source = [
      '"""M."""',
      'a = 1  # type: ignore',
      'b = 1  # type: ignore[attr-defined]',
      'c = 1  # type: ignore[attr-defined]  # the stub lacks it',
      'd = 1  # noqa',
      'e = 1  # noqa: E501',
      'f = 1  # noqa: E501, S101  # generated table',
      '# ruff: noqa',
    ].join('\n');
    assert.deepEqual(found(source), [
      '2:suppression-without-code',
      '3:suppression-without-reason',
      '5:suppression-without-code',
      '6:suppression-without-reason',
      '8:suppression-without-code',
    ]);
  });

  it('keeps comments and line numbers when blanking', () => {
    const { code, comments } = blankNonCode('x = "a#b"  # c\ny = """\n#\n"""\n');
    assert.equal(code.split('\n').length, 5);
    assert.deepEqual(comments, [{ line: 1, text: '# c' }]);
    assert.ok(!code.includes('a#b'));
  });
});

describe('check-python: project folders', () => {
  it('passes the good fixture of each eval case, apart from the lockfile', () => {
    for (const name of ['setup', 'fix']) {
      const root = mkdtempSync(join(dir, `${name}-`));
      cpSync(`evals/python-guidelines.${name}/fixtures/good/files`, root, { recursive: true });
      const codes = checkProject(root).findings.map((f) => `${f.file}:${f.code}`);
      assert.deepEqual(codes, ['uv.lock:lockfile-missing'], name);
    }
  });

  it('finds test folders with __init__.py, a tests folder and a missing pyproject.toml', () => {
    const root = project({
      'src/p/__init__.py': '"""P."""\n',
      'test/unit/__init__.py': '"""Unit."""\n',
      'tests/test_x.py': '"""X."""\n',
      'uv.lock': 'version = 1\n',
    });
    const codes = checkProject(root).findings.map((f) => `${f.file}:${f.code}`);
    assert.deepEqual(codes, [
      'pyproject.toml:pyproject-missing',
      'tests:tests-folder',
      'test/unit/__init__.py:test-init',
    ]);
  });

  it('prints JSON and exits 0 on a clean project, 1 on findings, 2 on misuse', () => {
    const clean = project({
      'pyproject.toml': example,
      'uv.lock': 'version = 1\n',
      'src/p/__init__.py': '"""P."""\n',
    });
    const ok = run([clean, '--json']);
    assert.equal(ok.code, 0);
    assert.deepEqual(JSON.parse(ok.out).findings, []);
    const dirty = project({ 'pyproject.toml': example, 'src/p/__init__.py': 'import os\n' });
    const bad = run([dirty, '--json']);
    assert.equal(bad.code, 1);
    assert.deepEqual(
      JSON.parse(bad.out).findings.map((f) => f.code),
      ['lockfile-missing', 'docstring-missing', 'init-import'],
    );
    assert.equal(run([join(dir, 'missing')]).code, 2);
    assert.equal(run([project({ 'README.md': 'x' })]).code, 2);
    assert.equal(run(['--nope']).code, 2);
    assert.equal(run(['a', 'b']).code, 2);
  });

  it('documents every rule code it can print', () => {
    const source = readFileSync('skills/python-guidelines/scripts/check-python.mjs', 'utf8');
    for (const code of new Set([...source.matchAll(/code: '([a-z-]+)'/g)].map((m) => m[1]))) {
      assert.ok(code in RULES, code);
    }
  });
});

describe('review fixes: check-python', () => {
  it('1: reports Python files outside src/ and test/, and skips nested projects', () => {
    const root = project({
      'pyproject.toml': example,
      'uv.lock': 'version = 1\n',
      'invoice_numbers/__init__.py': '"""P."""\n',
      'invoice_numbers/numbering.py': '"""M."""\n',
      'clients/python/pyproject.toml': '[project]\nname = "c"\n',
      'clients/python/c/api.py': 'import os\n',
      '.venv/lib/x.py': 'import os\n',
    });
    const codes = checkProject(root).findings.map((f) => `${f.file}:${f.code}`);
    assert.deepEqual(codes, [
      'invoice_numbers/__init__.py:src-layout',
      'invoice_numbers/numbering.py:src-layout',
      'src:src-layout',
    ]);
    const flatInit = project({
      'pyproject.toml': example,
      'p/__init__.py': '"""P."""\nimport os\n',
    });
    assert.ok(
      checkProject(flatInit).findings.some((f) => f.code === 'init-import'),
      'imports in a flat-layout __init__.py are found too',
    );
  });

  it('2: checks every chained directive and wants a reason after the last one', () => {
    assert.equal(
      checkSuppression('# type: ignore[attr-defined]  # noqa: E501')?.code,
      'suppression-without-reason',
    );
    assert.equal(
      checkSuppression('# type: ignore[x]  # noqa  # why')?.code,
      'suppression-without-code',
    );
    assert.equal(checkSuppression('# type: ignore[x]  # noqa: E501  # generated table'), null);
  });

  it('3: accepts only a bare error for -W in addopts', () => {
    /**
     * Checks the example config with extra addopts and no filterwarnings.
     * @param {string} opts TOML array items to add.
     * @returns {string[]} Finding codes.
     */
    const withW = (opts) =>
      checkConfig(
        example
          .replace('filterwarnings = ["error"]\n', '')
          .replace(
            'addopts = ["--import-mode=importlib"]',
            `addopts = ["--import-mode=importlib", ${opts}]`,
          ),
      ).map((f) => f.code);
    assert.deepEqual(withW('"-W", "error::DeprecationWarning"'), ['pytest-warnings']);
    assert.deepEqual(withW('"-W error::DeprecationWarning"'), ['pytest-warnings']);
    assert.deepEqual(withW('"-W error"'), []);
    assert.deepEqual(withW('"-Werror"'), []);
    const narrow = example.replace(
      'filterwarnings = ["error"]',
      'filterwarnings = ["error::DeprecationWarning"]',
    );
    assert.deepEqual(
      checkConfig(narrow).map((f) => f.code),
      ['pytest-warnings'],
    );
  });

  it('4: reads hours and combined units, and names unknown forms apart from dates', () => {
    assert.equal(cooldownDays('72 hours'), 3);
    assert.equal(cooldownDays('2 days 24 hours'), 3);
    assert.equal(cooldownDays('PT72H'), 3);
    assert.equal(cooldownDays('soon'), null);
    /**
     * Checks the example config with another exclude-newer value.
     * @param {string} value The setting.
     * @returns {Array<{ code: string, message: string }>} Findings.
     */
    const config = (value) =>
      checkConfig(example.replace('exclude-newer = "3 days"', `exclude-newer = "${value}"`));
    assert.deepEqual(config('72 hours'), []);
    assert.match(config('2026-12-01')[0].message, /fixed date/);
    assert.match(config('three days')[0].message, /not a duration/);
  });

  it('5: skips @overload stubs under multi-line decorators', () => {
    const source = [
      '"""M."""',
      'import typing as t',
      '',
      '@deprecated(',
      '    "use g",',
      ')',
      '@t.overload',
      'def f(x: int) -> int: ...',
      '@overload',
      '@cache(',
      '    size=1,',
      ')',
      'def f(x: str) -> str: ...',
      '@cache(',
      '    size=1,',
      ')',
      'def h() -> None: ...',
    ].join('\n');
    assert.deepEqual(found(source), ['17:docstring-missing']);
  });

  it('6: refuses mypy overrides and top-level settings that switch checks off', () => {
    /**
     * Checks the example config with one override appended.
     * @param {string} body The override's keys.
     * @returns {Array<{ code: string, message: string }>} Findings.
     */
    const withOverride = (body) => checkConfig(`${example}\n[[tool.mypy.overrides]]\n${body}\n`);
    assert.deepEqual(
      withOverride('module = ["vendor.*"]\nignore_missing_imports = true # no stubs'),
      [],
    );
    const weak = withOverride(
      'module = ["app.*"]\nignore_errors = true\ndisallow_any_explicit = false',
    );
    assert.deepEqual(
      weak.map((f) => f.code),
      ['mypy-override'],
    );
    assert.match(weak[0].message, /ignore_errors = true, disallow_any_explicit = false/);
    const top = example.replace(
      'strict = true\n',
      'strict = true\nignore_missing_imports = true\n',
    );
    assert.deepEqual(
      checkConfig(top).map((f) => f.code),
      ['mypy-setting'],
    );
  });

  it('7: counts a comment as a suppression only in the directive form', () => {
    assert.deepEqual(
      found(
        '"""M."""\n# this used to need noqa until the fix\nx = 1  # see the typing: ignore notes\n',
      ),
      [],
    );
    assert.deepEqual(found('"""M."""\nx = 1  # explained above # noqa\n'), [
      '2:suppression-without-code',
    ]);
  });

  it('8: follows typing aliases and any run of leading underscores', () => {
    const source = [
      '"""M."""',
      'import typing as t, os',
      'X: t.Any = t.cast("int", 1)',
      'class A:',
      '    """A."""',
      '    def f(self) -> None:',
      '        """F."""',
      '        self.___x = 0',
      '        self._ok = self.__dunder__',
    ].join('\n');
    assert.deepEqual(found(source), ['3:no-any', '3:no-cast', '8:name-mangling']);
  });
});

describe('second review fixes: check-python', () => {
  it('F2: finds Any and cast in backslash-continued and star imports', () => {
    assert.deepEqual(found('"""M."""\nfrom typing import Protocol, \\\n    Any, cast\n'), [
      '2:no-any',
      '2:no-cast',
    ]);
    assert.deepEqual(found('"""M."""\nfrom typing import *\n'), ['2:no-any']);
  });

  it('F3: requires-python starts at a bugfix line and accepts the newest', () => {
    const lines = ['3.14', '3.15'];
    assert.equal(checkRequiresPython('>=3.15', lines), null);
    assert.equal(checkRequiresPython('>=3.14,<4', lines), null);
    assert.equal(checkRequiresPython('~=3.14', lines), null);
    assert.match(checkRequiresPython('>=3.12', lines) ?? '', /not a bugfix line/);
    assert.match(checkRequiresPython('>=3.16', lines) ?? '', /not a bugfix line/);
    assert.match(checkRequiresPython('>=3.14,<3.15', lines) ?? '', /excludes 3\.15/);
    assert.match(checkRequiresPython('<4', lines) ?? '', /no lower bound/);
    assert.match(checkRequiresPython('>=three', lines) ?? '', /cannot read/);
  });

  it('F3: required-version is one exact version and prerelease is disallow', () => {
    const loose = example.replace('required-version = "==0.13.12"', 'required-version = ">=0.13"');
    assert.deepEqual(
      checkConfig(loose).map((f) => f.code),
      ['uv-required-version'],
    );
    const pre = example.replace('prerelease = "disallow"\n', '');
    assert.deepEqual(
      checkConfig(pre).map((f) => f.code),
      ['uv-prerelease'],
    );
  });

  it('F4: needs reasons for ignores written inline, dotted or quoted', () => {
    const base = example.replace(/\[tool\.ruff\.lint\][\s\S]*?(?=\[tool\.mypy\])/, '');
    const inline = base.replace(
      '[tool.ruff]\n',
      '[tool.ruff]\nlint = { select = ["ALL"], ignore = ["CPY001"] }\n',
    );
    assert.deepEqual(ignoresWithoutReason(inline), [
      inline.split('\n').findIndex((line) => line.startsWith('lint = {')) + 1,
    ]);
    const dotted = base.replace(
      '[tool.ruff]\n',
      '[tool.ruff]\nlint.select = ["ALL"]\n"lint"."ignore" = ["CPY001"]\n',
    );
    assert.equal(ignoresWithoutReason(dotted).length, 1);
    const reasoned = dotted.replace(
      '"lint"."ignore" = ["CPY001"]',
      '"lint"."ignore" = ["CPY001"] # LICENSE covers it',
    );
    assert.deepEqual(ignoresWithoutReason(reasoned), []);
  });

  it('F5: a docstring is a non-empty string standing alone', () => {
    assert.deepEqual(found('"x".upper()\n'), ['1:docstring-missing']);
    assert.deepEqual(found('""""""\n'), ['1:docstring-missing']);
    assert.deepEqual(found('"""M."""\ndef f():\n    "".join([])\n'), ['2:docstring-missing']);
    assert.deepEqual(found('"""M."""\ndef f():\n    """F."""\n'), []);
  });

  it('F5: an __init__.py holds nothing but its docstring', () => {
    assert.deepEqual(found('"""P."""\nVERSION = "1"\n', { init: true }), ['2:init-code']);
    assert.deepEqual(found('"""P.\n\nLong.\n"""\n', { init: true }), []);
  });

  it('F5: empty codes in type: ignore[] and noqa: count as no code', () => {
    assert.equal(checkSuppression('# type: ignore[]  # why')?.code, 'suppression-without-code');
    assert.equal(checkSuppression('# noqa:  # why')?.code, 'suppression-without-code');
    assert.equal(checkSuppression('#noqa')?.code, 'suppression-without-code');
  });

  it('F5: a project needs at least one Python file under src/', () => {
    const root = project({ 'pyproject.toml': example, 'uv.lock': 'version = 1\n' });
    const codes = checkProject(root).findings.map((f) => `${f.file}:${f.code}`);
    assert.deepEqual(codes, ['src:src-layout']);
  });
});
