// @ts-check
// Packs every package with `pnpm pack`, installs the tarballs into a new repository in a temp
// folder, copies in the template, and runs the template's CI commands there. Nothing is published.
// It needs pnpm on PATH and the npm registry for the third-party packages.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertFindings,
  expectedFindings,
  findingsOf,
  fixtureFiles,
  fixtureProject,
} from '../../../eslint-config/test/src/lint-fixtures.js';

const packagesDir = fileURLToPath(new URL('../../../', import.meta.url));
const rootDir = join(packagesDir, '..');
const temp = mkdtempSync(join(tmpdir(), 'atelier-scratch-'));
const tarballs = join(temp, 'tarballs');
const repo = join(temp, 'repo');

/** pnpm's home, cache, store and config all live in the temp folder, never the user's. */
const env = {
  PATH: process.env['PATH'] ?? '',
  HOME: join(temp, 'home'),
  XDG_CACHE_HOME: join(temp, 'cache'),
  XDG_CONFIG_HOME: join(temp, 'config'),
  XDG_DATA_HOME: join(temp, 'data'),
  XDG_STATE_HOME: join(temp, 'state'),
};

/** @type {Record<string, string>} */
const scripts = JSON.parse(
  readFileSync(join(packagesDir, 'ci-template/src/package-scripts.json'), 'utf8'),
);

/**
 * Runs a command in the scratch repository.
 * @param {string} command The program.
 * @param {string[]} args Its arguments.
 * @param {string} [cwd] Where to run it.
 * @returns {{ status: number | null, output: string, stdout: string }} Exit code and output.
 */
function run(command, args, cwd = repo) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  if (result.error) return { status: null, output: String(result.error), stdout: '' };
  return { status: result.status, output: result.stdout + result.stderr, stdout: result.stdout };
}

/**
 * Reads the exact versions atelier pins in its pnpm catalog.
 * @returns {Record<string, string>} Version by package name.
 */
function catalogVersions() {
  const text = readFileSync(join(rootDir, 'pnpm-workspace.yaml'), 'utf8');
  const section = text.slice(
    text.indexOf('catalog:\n'),
    text.indexOf('\n\n', text.indexOf('catalog:\n')),
  );
  return Object.fromEntries(
    [...section.matchAll(/^ {2}'?([^':\s]+)'?: (\S+)$/gm)].map(([, name = '', version = '']) => [
      name,
      version,
    ]),
  );
}

/**
 * Writes a file in the scratch repository, creating its folder.
 * @param {string} path Path inside the repository.
 * @param {string} text File content.
 */
function write(path, text) {
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), text);
}

/**
 * Writes a file, runs one CI command, and removes the file again.
 * @param {string} path Path inside the repository.
 * @param {string} text File content that breaks one rule.
 * @param {string} script The package script CI runs.
 * @returns {{ status: number | null, output: string }} The command's result.
 */
function withFile(path, text, script) {
  write(path, text);
  try {
    return run('pnpm', ['run', '--silent', script]);
  } finally {
    rmSync(join(repo, path));
  }
}

const greeting = `/**
 * Greets one person.
 * @param name Who to greet.
 * @returns The greeting.
 */
export function greet(name: string): string {
  return \`Hello, \${name}\`;
}
`;

before(() => {
  mkdirSync(tarballs);
  const packages = readdirSync(packagesDir, { withFileTypes: true }).filter((e) => e.isDirectory());
  for (const { name } of packages) {
    const packed = run('pnpm', ['pack', '--pack-destination', tarballs], join(packagesDir, name));
    assert.equal(packed.status, 0, packed.output);
  }

  // The template comes out of its tarball, as a repository that installs it would get it.
  const unpacked = join(temp, 'ci-template');
  mkdirSync(unpacked);
  const [templateTarball = ''] = readdirSync(tarballs).filter((f) => f.includes('ci-template'));
  const untar = run('tar', ['-xzf', join(tarballs, templateTarball), '-C', unpacked], temp);
  assert.equal(untar.status, 0, untar.output);
  rmSync(join(tarballs, templateTarball));
  const packed = JSON.parse(
    readFileSync(join(unpacked, 'package/src/package-scripts.json'), 'utf8'),
  );
  assert.deepEqual(packed, scripts);
  const template = join(unpacked, 'package/src/template');
  cpSync(template, repo, { recursive: true });
  const versions = catalogVersions();
  /** @type {Record<string, string>} */
  const devDependencies = {};
  for (const name of [
    '@types/node',
    'dependency-cruiser',
    'eslint',
    'knip',
    'prettier',
    'typescript',
  ]) {
    devDependencies[name] = versions[name] ?? '';
  }
  for (const file of readdirSync(tarballs)) {
    const name = file.replace(/^corado-mx-(.+)-\d+\.\d+\.\d+\.tgz$/, '@corado-mx/$1');
    devDependencies[name] = `file:${join(tarballs, file)}`;
  }
  const rootPackage = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  write(
    'package.json',
    `${JSON.stringify(
      {
        name: 'scratch',
        private: true,
        type: 'module',
        packageManager: rootPackage.packageManager,
        engines: rootPackage.engines,
        exports: { '.': './src/greet.ts' },
        scripts: { ...scripts, test: 'node --test test/unit/*.test.ts' },
        devDependencies,
      },
      null,
      2,
    )}\n`,
  );
  write('src/greet.ts', greeting);
  write(
    'test/unit/greet.test.ts',
    `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greet } from '../../src/greet.ts';

test('greets by name', () => {
  assert.equal(greet('Ada'), 'Hello, Ada');
});
`,
  );
  write(
    'tsconfig.json',
    readFileSync(join(template, 'tsconfig.json'), 'utf8').replace(
      '"noEmit": true,',
      '"noEmit": true,\n    "allowImportingTsExtensions": true,',
    ),
  );
});

after(() => {
  rmSync(temp, { recursive: true, force: true });
});

test('every tarball holds only package.json, LICENSE and src, with versions resolved', () => {
  for (const file of readdirSync(tarballs)) {
    const listing = run('tar', ['-tzf', join(tarballs, file)], tarballs)
      .stdout.trim()
      .split('\n');
    for (const entry of listing) {
      assert.match(entry, /^package\/(package\.json|LICENSE|README\.md|src\/.+)$/, file);
      assert.doesNotMatch(entry, /(^|\/)\.env|\.pem$|\.key$|\.npmrc$/, file);
    }
    const manifest = run('tar', ['-xOzf', join(tarballs, file), 'package/package.json'], tarballs);
    assert.doesNotMatch(manifest.stdout, /"(catalog|workspace):/, file);
  }
});

test('install prints no warning', () => {
  const install = run('pnpm', ['install', '--no-frozen-lockfile']);
  assert.equal(install.status, 0, install.output);
  assert.doesNotMatch(install.output, /WARN/);
});

for (const script of [...Object.keys(scripts), 'test']) {
  test(`CI command \`pnpm ${script}\` passes on clean code`, () => {
    const result = run('pnpm', ['run', '--silent', script]);
    assert.equal(result.status, 0, result.output);
  });
}

test('the installed eslint-config gives the same findings atelier proves on its fixtures', () => {
  const copy = join(repo, 'lint-fixtures');
  cpSync(fixtureProject, copy, { recursive: true });
  try {
    for (const [name, entry] of [
      ['base', '@corado-mx/eslint-config'],
      ['reactQuery', '@corado-mx/eslint-config/react-query'],
    ]) {
      writeFileSync(
        join(copy, 'eslint.config.js'),
        `export { ${name} as default } from '${entry}';\n`,
      );
      const lint = run(join(repo, 'node_modules/.bin/eslint'), ['--format', 'json', '.'], copy);
      const actual = findingsOf(JSON.parse(lint.stdout), copy);
      const expected = expectedFindings(/** @type {'base' | 'reactQuery'} */ (name));
      for (const file of fixtureFiles()) assertFindings(actual[file] ?? [], expected[file] ?? []);
    }
  } finally {
    rmSync(copy, { recursive: true });
  }
});

/** @type {[script: string, path: string, text: string, cause: RegExp][]} */
const breaks = [
  ['lint', 'src/color.ts', '/** Colors. */\nexport enum Color {\n  Red,\n}\n', /enum/],
  ['typecheck', 'src/count.ts', '/** A count. */\nexport const count: number = "one";\n', /TS2322/],
  [
    'format:check',
    'src/name.ts',
    "/** A name. */\nexport const name = 'atelier'\n",
    /src\/name\.ts/,
  ],
  ['knip', 'src/orphan.ts', '/** Nothing imports this. */\nexport const orphan = 1;\n', /orphan/],
  [
    'knip:production',
    'src/orphan.ts',
    '/** Nothing imports this. */\nexport const orphan = 1;\n',
    /orphan/,
  ],
];

for (const [script, path, text, cause] of breaks) {
  test(`CI command \`pnpm ${script}\` fails on ${path}`, () => {
    const result = withFile(path, text, script);
    assert.notEqual(result.status, 0);
    assert.match(result.output, cause);
  });
}

test('CI command `pnpm depcruise` fails on a circular import', () => {
  write('src/cycle-b.ts', "import { a } from './cycle-a.ts';\n\n/** B. */\nexport const b = a;\n");
  try {
    const result = withFile(
      'src/cycle-a.ts',
      "import { b } from './cycle-b.ts';\n\n/** A. */\nexport const a = 1;\n/** Uses b. */\nexport const both = [a, b];\n",
      'depcruise',
    );
    assert.notEqual(result.status, 0);
    assert.match(result.output, /no-circular/);
  } finally {
    rmSync(join(repo, 'src/cycle-b.ts'));
  }
});
