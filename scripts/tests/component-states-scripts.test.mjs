import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import {
  RULES,
  checkComponent,
  deriveStates,
  mask,
  members,
  pascal,
  propsText,
} from '../../skills/component-states/scripts/check-states.mjs';

const script = fileURLToPath(
  new URL('../../skills/component-states/scripts/check-states.mjs', import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), 'component-states-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A component whose props reach every kind of state. */
const MEMBER_LIST = `
type MemberListProps = {
  members: readonly Member[];
  variant?: 'compact' | 'comfortable';
  status:
    | 'active'
    | 'in_review';
  loading?: boolean;
  error?: string;
  heading: string;
  dir?: 'ltr' | 'rtl';
  onRemove: (id: string) => void; // it's a handler
};

export function MemberList({ members, heading }: MemberListProps) {
  return <ul aria-label={heading}>{members.map((m) => <li key={m.id}>{m.name}</li>)}</ul>;
}
`;

/** Stories that cover every state of MEMBER_LIST. */
const MEMBER_STORIES = `
export default { component: MemberList };
export const Default = {};
export const Empty = { args: { members: [] } };
export const Compact = { args: { variant: 'compact' } };
export const Comfortable = { args: { variant: 'comfortable' } };
export const StatusActive = { args: { status: 'active' } };
export const StatusInReview = { args: { status: 'in_review' } };
export const Loading = { args: { loading: true } };
export const ErrorMessage = { args: { error: 'Could not load.' } };
export const LongText = { args: { heading: 'A heading long enough to wrap twice' } };
export const Rtl = { globals: { dir: 'rtl' } };
export const Interactions = { play: async ({ canvasElement }) => {} };
`;

const states = (source, name) => {
  const { code, bare } = mask(source);
  return deriveStates(propsText(code, bare, name));
};
const codesOf = (result) => result.failures.map((f) => f.code);

describe('check-states derivation', () => {
  it('derives every state the props reach', () => {
    assert.deepEqual(states(MEMBER_LIST, 'MemberList'), {
      states: [
        'Default',
        'Empty',
        'Compact',
        'Comfortable',
        'Active',
        'InReview',
        'Loading',
        'Error',
        'LongText',
        'Rtl',
      ],
      interactive: true,
    });
  });

  it('reads inherited native props from an interface and forwardRef generics', () => {
    const source = `export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(props, ref) {
  return <button ref={ref} {...props} />;
});
interface ButtonProps extends ComponentProps<'button'> { tone?: 'neutral' | 'danger' }`;
    assert.deepEqual(states(source, 'Button'), {
      states: ['Default', 'Disabled', 'LongText', 'Neutral', 'Danger'],
      interactive: true,
    });
  });

  it('reads an inline props type and a named one in the signature', () => {
    assert.deepEqual(
      states(
        'export const Badge = ({ count }: { count: number }) => <span>{count}</span>;',
        'Badge',
      ),
      { states: ['Default'], interactive: false },
    );
    assert.deepEqual(
      states(
        'type Opts = { label: string; disabled?: boolean };\nexport function Chip({ label }: Opts) { return label; }',
        'Chip',
      ),
      { states: ['Default', 'LongText', 'Disabled'], interactive: false },
    );
  });

  it('reads a component with no props as default only', () => {
    assert.deepEqual(states('export function Logo() { return <svg />; }', 'Logo'), {
      states: ['Default'],
      interactive: false,
    });
  });

  it('splits members at top level only', () => {
    assert.deepEqual(
      members('{ a: { b: string }; c: (x: { d: number }) => void; e: Array<{ f: 1 }> }').map(
        (m) => m.name,
      ),
      ['a', 'c', 'e'],
    );
  });

  it('builds PascalCase names', () => {
    assert.equal(pascal('in_review'), 'InReview');
    assert.equal(pascal('member-list'), 'MemberList');
  });
});

describe('check-states rules', () => {
  it('passes a component whose stories cover every state', () => {
    assert.deepEqual(
      codesOf(
        checkComponent('member-list.tsx', MEMBER_LIST, 'member-list.stories.tsx', MEMBER_STORIES),
      ),
      [],
    );
  });

  it('fails stories-missing when no stories file sits beside the component', () => {
    assert.deepEqual(codesOf(checkComponent('member-list.tsx', MEMBER_LIST, null, '')), [
      'stories-missing',
    ]);
  });

  for (const state of [
    'Default',
    'Empty',
    'Compact',
    'StatusInReview',
    'Loading',
    'ErrorMessage',
    'LongText',
    'Rtl',
  ]) {
    it(`fails state-missing without the ${state} story`, () => {
      const stories = MEMBER_STORIES.replace(new RegExp(`^export const ${state} .*$`, 'm'), '');
      assert.deepEqual(
        codesOf(checkComponent('member-list.tsx', MEMBER_LIST, 'member-list.stories.tsx', stories)),
        ['state-missing'],
      );
    });
  }

  it('fails play-missing when an interactive component has no play', () => {
    const stories = MEMBER_STORIES.replace(/^export const Interactions .*$/m, '');
    assert.deepEqual(
      codesOf(checkComponent('member-list.tsx', MEMBER_LIST, 'member-list.stories.tsx', stories)),
      ['play-missing'],
    );
  });

  it('does not count a story name inside a comment', () => {
    const stories = MEMBER_STORIES.replace(/^export const Rtl .*$/m, '// export const Rtl = {};');
    assert.deepEqual(
      codesOf(checkComponent('member-list.tsx', MEMBER_LIST, 'member-list.stories.tsx', stories)),
      ['state-missing'],
    );
  });

  it('skips a file marked no-stories with a reason, and a file with no component', () => {
    const provider =
      '// component-states: no-stories provides the theme context only\nexport function ThemeProvider() { return null; }';
    assert.equal(checkComponent('provider.tsx', provider, null, '').report, null);
    assert.equal(
      checkComponent('hooks.tsx', 'export function useThing() { return 1; }', null, '').report,
      null,
    );
  });

  it('has a test for every rule code', () => {
    assert.deepEqual(Object.keys(RULES).sort(), [
      'no-components',
      'play-missing',
      'state-missing',
      'stories-missing',
    ]);
  });
});

describe('check-states command line', () => {
  /**
   * Writes a file under the temp folder.
   * @param {string} path Relative path.
   * @param {string} text Contents.
   */
  const write = (path, text) => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

  it('exits 0 when every component is covered and prints each state list', () => {
    write('good/member-list.tsx', MEMBER_LIST);
    write('good/member-list.stories.tsx', MEMBER_STORIES);
    write('good/index.tsx', "export { MemberList } from './member-list';");
    write('good/member-list.test.tsx', 'export function Helper() { return null; }');
    const result = run(join(dir, 'good'), '--json');
    assert.equal(result.status, 0, result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.components.length, 1);
    assert.equal(report.components[0].component, 'MemberList');
  });

  it('exits 1 and names the missing stories file', () => {
    write(
      'bad/badge.tsx',
      'export const Badge = ({ count }: { count: number }) => <span>{count}</span>;',
    );
    const result = run(join(dir, 'bad'));
    assert.equal(result.status, 1);
    assert.match(result.stdout, /stories-missing: Badge has no badge\.stories\.tsx/);
  });

  it('exits 1 with no-components on an empty folder and 2 on bad usage', () => {
    mkdirSync(join(dir, 'empty'), { recursive: true });
    const empty = run(join(dir, 'empty'));
    assert.equal(empty.status, 1);
    assert.match(empty.stdout, /no-components/);
    assert.equal(run(join(dir, 'missing')).status, 2);
    assert.equal(run('--nope').status, 2);
  });
});
