import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import {
  RULES,
  checkRegistry,
  checkSource,
  mask,
  readRegistry,
  reservedReason,
} from '../../skills/fast-ui/scripts/check-fast-ui.mjs';

const script = fileURLToPath(
  new URL('../../skills/fast-ui/scripts/check-fast-ui.mjs', import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), 'fast-ui-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const REGISTERED = new Set(['issue.archive', 'palette.open']);

/**
 * Lists the rule codes a source file breaks.
 * @param {string} source File text.
 * @param {string} [file] File name, `.tsx` by default.
 * @returns {string[]} Codes, in order.
 */
const codes = (source, file = 'route.tsx') =>
  checkSource(file, source, REGISTERED).failures.map((f) => f.code);

/** Code that follows every rule. */
const GOOD = `
const pattern = /it's "quoted" \\/ {/g;
export const Route = createFileRoute('/issues/$issueId')({
  loader: ({ context: { queryClient }, params }) =>
    queryClient.query({ ...issueQuery(params.issueId), staleTime: 'static' }),
  pendingComponent: IssueSkeleton,
  component: IssuePage,
});
function IssuePage() {
  const update = useMutation({
    mutationFn: api.update,
    onMutate: async (patch, { client }) => ({ previous: \`id \${patch.id} {\` }),
    onError: (_e, patch, result, { client }) => {
      client.setQueryData(key(patch.id), result?.previous);
      toast.error("Couldn't save. Change undone.");
    },
  });
  const list = useQuery({ ...listQuery(), refetchInterval: false, placeholderData: keepPreviousData });
  useEffect(() => { document.title = 'Issue'; }, []);
  useHotkeys(command.keys, () => runCommand(command.id));
  return (
    <div>
      <p>Don't wait, it's saved</p>
      <Button onClick={() => runCommand('issue.archive', { id })}>Archive</Button>
      {/* fast-ui: not-an-action closes the popover only */}
      <Button onClick={() => setOpen(false)}>Close</Button>
      <Row onSelect={onSelect} onClick={props.onOpen} />
    </div>
  );
}
`;

describe('check-fast-ui rules', () => {
  it('passes code that follows every rule', () => {
    assert.deepEqual(codes(GOOD), []);
  });

  /** One bad snippet per rule, each of which fails only that rule. */
  const BAD = [
    ['refetch-interval', 'useQuery({ queryKey: k, queryFn, refetchInterval: 5_000 });'],
    ['refetch-interval', "useQuery({ queryKey: k, queryFn, 'refetchInterval': 0 });"],
    ['refetch-interval', 'useQuery({ queryKey: k, queryFn, refetchInterval });'],
    ['poll-timer', 'setInterval(() => client.invalidateQueries({ queryKey: k }), 1000);'],
    ['poll-timer', 'setInterval(() => { refetch(); }, 1000);'],
    [
      'deprecated-loader',
      'const loader = ({ context }) => context.queryClient.ensureQueryData(q);',
    ],
    ['deprecated-loader', 'await queryClient.prefetchQuery(q);'],
    ['deprecated-loader', 'const { fetchQuery } = useQueryClient();'],
    [
      'mutate-without-rollback',
      'useMutation({ mutationFn, onMutate: async () => ({}), onSettled });',
    ],
    [
      'mutate-without-rollback',
      'useMutation({ mutationFn, onMutate() { return {}; }, onError: undefined });',
    ],
    [
      'mutate-without-rollback',
      'useMutation({ mutationFn, onMutate, onSuccess: () => { const o = { onError }; } });',
    ],
    ['fetch-in-effect', "useEffect(() => { fetch('/api/x').then(setX); }, []);"],
    ['fetch-in-effect', "useLayoutEffect(() => { axios.get('/api/x').then(setX); }, []);"],
    ['spinner-pending', "createFileRoute('/a')({ pendingComponent: Spinner });"],
    [
      'spinner-pending',
      'createFileRoute(\'/a\')({ pendingComponent: () => <Loader2 className="animate-spin" /> });',
    ],
    ['spinner-pending', 'createRouter({ routeTree, defaultPendingComponent: PageLoading });'],
    ['hotkey-literal', "useHotkeys('shift+a', archive);"],
    ['action-unregistered', 'const a = <Button onClick={archive}>Archive</Button>;'],
    [
      'action-unregistered',
      "const a = <Button onClick={() => runCommand('issue.delete')}>Delete</Button>;",
    ],
    ['action-unregistered', 'const a = <Item onSelect={() => setOpen(false)} />;'],
  ];
  for (const [code, source] of BAD) {
    it(`fails ${code}: ${source.slice(0, 60)}`, () => {
      assert.deepEqual(codes(source), [code]);
    });
  }

  it('allows the shapes each rule lets through', () => {
    assert.deepEqual(codes('useQuery({ refetchInterval: false });'), []);
    assert.deepEqual(codes('setInterval(() => setNow(Date.now()), 1000);'), []);
    assert.deepEqual(codes('const opts = { ...base, onMutate };'), []);
    assert.deepEqual(codes('options.onMutate?.(vars);'), []);
    assert.deepEqual(
      codes("createFileRoute('/a')({ pendingComponent: () => <ListSkeleton rows={8} /> });"),
      [],
    );
    assert.deepEqual(codes('const b = <Button onClick={() => runCommand(command.id)} />;'), []);
    assert.deepEqual(
      codes(
        '// fast-ui: not-an-action types into the search field\nconst i = <Input onClick={focus} />;',
      ),
      [],
    );
  });

  it('reads handlers only in JSX files', () => {
    assert.deepEqual(codes('const a = h(Button, { onClick: archive });', 'button.ts'), []);
  });

  it('ignores rule words inside comments and strings', () => {
    assert.deepEqual(
      codes("// refetchInterval: 1000 and ensureQueryData\nconst s = 'fetchQuery';"),
      [],
    );
  });

  it('keeps every offset when it masks', () => {
    const source = "const a = 'x'; // c\nconst b = `t ${a} u`;\n";
    const { code, bare } = mask(source);
    assert.equal(code.length, source.length);
    assert.equal(bare.length, source.length);
    assert.equal(code.split('\n').length, source.split('\n').length);
    assert.match(code, /\$\{a\}/);
  });

  it('has a test for every rule code', () => {
    const tested = new Set([
      ...BAD.map(([code]) => code),
      'registry-missing',
      'command-no-keys',
      'command-duplicate-id',
      'command-key-conflict',
      'command-reserved-key',
      'no-files',
    ]);
    assert.deepEqual([...tested].sort(), Object.keys(RULES).sort());
  });
});

describe('check-fast-ui registry', () => {
  const registry = (entries) =>
    readRegistry(
      'commands.ts',
      `export const commands = [\n${entries}\n] as const satisfies readonly Command[];\n`,
    ) ?? [];
  const registryCodes = (entries) => checkRegistry(registry(entries)).map((f) => f.code);

  it('reads id, keys and scope from each entry', () => {
    assert.deepEqual(
      registry(
        "  { id: 'nav.inbox', title: \"Go to inbox\", keys: 'g>i', scope: 'global', run: go }, // it's global",
      ).map(({ id, keys, scope }) => ({ id, keys, scope })),
      [{ id: 'nav.inbox', keys: 'g>i', scope: 'global' }],
    );
  });

  it('returns null when the file has no commands array', () => {
    assert.equal(readRegistry('commands.ts', 'export const other = 1;'), null);
  });

  it('passes a sound registry', () => {
    assert.deepEqual(
      registryCodes(
        "  { id: 'palette.open', keys: 'mod+k', scope: 'global' },\n  { id: 'issue.assign', keys: 'i', scope: 'issue' },\n  { id: 'list.select', keys: 'i', scope: 'list' },",
      ),
      [],
    );
  });

  it('fails a command without keys', () => {
    assert.deepEqual(
      registryCodes("  { id: 'issue.archive', title: 'Archive', scope: 'issue' },"),
      ['command-no-keys'],
    );
  });

  it('fails a duplicate id', () => {
    assert.deepEqual(registryCodes("  { id: 'a', keys: 'x' },\n  { id: 'a', keys: 'y' },"), [
      'command-duplicate-id',
    ]);
  });

  it('fails a key bound twice where both scopes are active, with Control and Command equal', () => {
    assert.deepEqual(
      registryCodes(
        "  { id: 'a', keys: 'mod+k', scope: 'global' },\n  { id: 'b', keys: 'ctrl+k', scope: 'issue' },",
      ),
      ['command-key-conflict'],
    );
  });

  for (const keys of [
    'capslock+a',
    'ctrl+alt+m',
    'shift+tab',
    'mod+enter',
    'meta+e',
    'mod+r',
    'mod+f',
    'f5',
    'mod+z',
    'mod+c',
    'mod+shift+t',
  ]) {
    it(`fails the reserved key ${keys}`, () => {
      assert.deepEqual(registryCodes(`  { id: 'a', keys: '${keys}' },`), ['command-reserved-key']);
    });
  }

  for (const keys of ['mod+k', 'shift+a', 'g>i', 'i', 'mod+shift+p', 'alt+n']) {
    it(`allows ${keys}`, () => {
      assert.equal(reservedReason(keys.split('+')), null);
    });
  }
});

describe('check-fast-ui command line', () => {
  /**
   * Writes a file under the temp folder.
   * @param {string} path Relative path.
   * @param {string} text Contents.
   * @returns {string} Absolute path.
   */
  const write = (path, text) => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    return full;
  };
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  it('exits 0 on a good app and prints JSON', () => {
    write(
      'good/src/commands.ts',
      "export const commands = [\n  { id: 'issue.archive', keys: 'shift+a', scope: 'issue' },\n  { id: 'palette.open', keys: 'mod+k' },\n];\n",
    );
    write('good/src/routes/issue.tsx', GOOD);
    write(
      'good/src/components/ui/button.tsx',
      'export const B = () => <button onClick={() => x()} />;',
    );
    write('good/src/routes/issue.test.tsx', "useHotkeys('a', f);");
    const result = run(join(dir, 'good/src'), '--json');
    assert.equal(result.status, 0, result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.commands, 2);
    assert.equal(
      report.files.some((f) => f.endsWith('issue.test.tsx')),
      false,
    );
  });

  it('exits 1 with registry-missing when actions exist and no registry does', () => {
    write('noreg/src/a.tsx', "const a = <Button onClick={() => runCommand('x')} />;");
    const result = run(join(dir, 'noreg/src'));
    assert.equal(result.status, 1);
    assert.match(result.stdout, /registry-missing/);
  });

  it('reads a registry given with --registry', () => {
    const registry = write(
      'elsewhere/registry.ts',
      "export const commands = [{ id: 'x', keys: 'x' }];",
    );
    write('withreg/src/a.tsx', "const a = <Button onClick={() => runCommand('x')} />;");
    assert.equal(run(join(dir, 'withreg/src'), '--registry', registry).status, 0);
  });

  it('exits 1 with no-files on an empty folder, 2 on a missing path or a bad option', () => {
    mkdirSync(join(dir, 'empty'), { recursive: true });
    const empty = run(join(dir, 'empty'));
    assert.equal(empty.status, 1);
    assert.match(empty.stdout, /no-files/);
    assert.equal(run(join(dir, 'missing')).status, 2);
    assert.equal(run('--nope').status, 2);
  });
});

describe('check-fast-ui review round 1', () => {
  const registryOf = (body) => readRegistry('commands.ts', body) ?? [];

  it('lets one command list the same key once per platform', () => {
    const commands = registryOf(
      "export const commands = [{ id: 'palette.open', keys: 'mod+k, ctrl+k', scope: 'global' }];",
    );
    assert.deepEqual(
      checkRegistry(commands).map((f) => f.code),
      [],
    );
  });

  it('reads only top-level properties, and keys written as an array', () => {
    const [command] = registryOf(
      "export const commands = [\n  { run: () => assign({ id: 'x', scope: 'list', keys: '' }), id: 'issue.assign', keys: ['i', 'a'], scope: 'issue' },\n];",
    );
    assert.deepEqual(command && { id: command.id, keys: command.keys, scope: command.scope }, {
      id: 'issue.assign',
      keys: 'i, a',
      scope: 'issue',
    });
  });

  it('finds a registry whose type annotation holds an arrow', () => {
    const commands = registryOf(
      "export const commands: { id: string; keys: string; run: () => void }[] = [\n  { id: 'a', keys: 'x', run: go },\n];",
    );
    assert.deepEqual(
      commands.map((c) => c.id),
      ['a'],
    );
  });

  it('reads a URL in JSX text as text, not as the start of a comment', () => {
    assert.deepEqual(
      codes('const a = <p>https://example.test</p>; const q = client.ensureQueryData(o);'),
      ['deprecated-loader'],
    );
  });

  it('skips refetchInterval in types, strings, patterns and conditions that never poll', () => {
    assert.deepEqual(codes('type Options = { refetchInterval: number | false };'), []);
    assert.deepEqual(codes('interface Options { refetchInterval: number }'), []);
    assert.deepEqual(codes('type Options = { refetchInterval: PollSetting };'), []);
    assert.deepEqual(codes('const help = "set refetchInterval: 5000 to poll";'), []);
    assert.deepEqual(codes('const { refetchInterval } = options;'), []);
    assert.deepEqual(
      codes('useQuery({ queryKey: k, queryFn, refetchInterval: live ? false : undefined });'),
      [],
    );
  });

  it('still fails a condition with a number branch', () => {
    assert.deepEqual(
      codes('useQuery({ queryKey: k, queryFn, refetchInterval: live ? false : 5_000 });'),
      ['refetch-interval'],
    );
  });

  it('ignores comments beside a pending component and reads the shorthand', () => {
    assert.deepEqual(
      codes(
        "createFileRoute('/a')({ pendingComponent: () => <ListSkeleton /> /* was a Spinner */ });",
      ),
      [],
    );
    assert.deepEqual(
      codes(
        "const pendingComponent = () => <Spinner />;\ncreateFileRoute('/a')({ pendingComponent });",
      ),
      ['spinner-pending'],
    );
    assert.deepEqual(
      codes("const pendingComponent = ListSkeleton;\ncreateFileRoute('/a')({ pendingComponent });"),
      [],
    );
    assert.deepEqual(
      codes(
        "import { pendingComponent } from './pending';\ncreateFileRoute('/a')({ pendingComponent });",
      ),
      ['spinner-pending'],
    );
  });

  for (const keys of ['control+option+v', 'control+alt+m']) {
    it(`fails the VoiceOver key ${keys}`, () => {
      assert.notEqual(reservedReason(keys.split('+')), null);
    });
  }

  it('skips a command id built from a template', () => {
    assert.deepEqual(
      codes('const b = <Button onClick={() => runCommand(`issue.${kind}`)} />;'),
      [],
    );
  });

  it('fails when several registries are found and none is named', () => {
    const root = join(dir, 'tworeg');
    mkdirSync(join(root, 'a'), { recursive: true });
    mkdirSync(join(root, 'b'), { recursive: true });
    writeFileSync(join(root, 'a/commands.ts'), "export const commands = [{ id: 'x', keys: 'x' }];");
    writeFileSync(join(root, 'b/commands.ts'), "export const commands = [{ id: 'y', keys: 'y' }];");
    writeFileSync(join(root, 'a/b.tsx'), "const b = <Button onClick={() => runCommand('x')} />;");
    const run = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /registry-missing: found 2 commands\.ts files/);
  });
});

describe('check-fast-ui review round 2', () => {
  it('skips parameter, variable, intersection and generic type literals', () => {
    assert.deepEqual(
      codes('function route(opts: { pendingComponent: Pending }) { return opts; }'),
      [],
    );
    assert.deepEqual(codes('const fallback: { refetchInterval: Interval } = load();'), []);
    assert.deepEqual(codes('type Options = Base & { refetchInterval: Interval };'), []);
    assert.deepEqual(codes('const q = useQuery<{ refetchInterval: Interval }>(options);'), []);
  });

  it('skips destructured parameters', () => {
    assert.deepEqual(codes('const pick = ({ refetchInterval }) => refetchInterval;'), []);
    assert.deepEqual(
      codes('function pick({ pendingComponent }: Options) { return pendingComponent; }'),
      [],
    );
  });

  it('still fails a value passed in a call', () => {
    assert.deepEqual(codes('useQuery({ queryKey: k, queryFn, refetchInterval });'), [
      'refetch-interval',
    ]);
    assert.deepEqual(codes('configure({ queryFn, refetchInterval: 5_000 });'), [
      'refetch-interval',
    ]);
  });
});
