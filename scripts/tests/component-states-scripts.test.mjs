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

describe('check-states review round 1', () => {
  it('reads only the first parameter of a forwardRef render function', () => {
    const source = `type Props = { label: string };
export const Field = forwardRef(function Field(props: Props, ref: Ref<HTMLInputElement>) {
  return <input ref={ref} aria-label={props.label} />;
});`;
    assert.deepEqual(states(source, 'Field'), {
      states: ['Default', 'LongText'],
      interactive: false,
    });
    const second = `type Props = { label: string };
export function Picker(props: Props, extra: { loading?: boolean }) { return null; }`;
    assert.deepEqual(states(second, 'Picker'), {
      states: ['Default', 'LongText'],
      interactive: false,
    });
  });

  it('skips a generic constraint before an interface body', () => {
    const source = `interface ListProps<T extends { id: string }> { items: T[]; loading?: boolean }
export function List<T extends { id: string }>(props: ListProps<T>) { return null; }`;
    assert.deepEqual(states(source, 'List'), {
      states: ['Default', 'Empty', 'Loading'],
      interactive: false,
    });
  });

  it('reads the declaration, not a type import of the same name', () => {
    const source = `import { type BadgeProps as Base } from './base';
import type { BadgeProps } from './other';
type BadgeProps = { count: number; loading?: boolean };
export function Badge(props: BadgeProps) { return null; }`;
    assert.deepEqual(states(source, 'Badge'), {
      states: ['Default', 'Loading'],
      interactive: false,
    });
  });

  it('unwraps Readonly and reads intersections with named types', () => {
    const source = `type Base = { disabled?: boolean };
type ChipProps = Readonly<Base & { label: string }>;
export function Chip(props: ChipProps) { return null; }`;
    assert.deepEqual(states(source, 'Chip'), {
      states: ['Default', 'Disabled', 'LongText'],
      interactive: false,
    });
    const inline = `type Opts = { error?: string };
export function Note(props: Readonly<Opts>) { return null; }`;
    assert.deepEqual(states(inline, 'Note'), { states: ['Default', 'Error'], interactive: false });
  });

  it('resolves an aliased variant union', () => {
    const source = `type Tone = 'info' | 'warning';
type AlertProps = { tone?: Tone; message: string };
export function Alert(props: AlertProps) { return null; }`;
    assert.deepEqual(states(source, 'Alert'), {
      states: ['Default', 'Info', 'Warning', 'LongText'],
      interactive: false,
    });
  });

  it('sees a method-signature handler as interactive', () => {
    const source = `interface TileProps { onPress(): void }
export function Tile(props: TileProps) { return null; }`;
    assert.equal(states(source, 'Tile').interactive, true);
  });

  it('reads textarea attributes', () => {
    const source = `type NoteProps = TextareaHTMLAttributes<HTMLTextAreaElement>;
export function NoteField(props: NoteProps) { return null; }`;
    assert.deepEqual(states(source, 'NoteField'), {
      states: ['Default', 'Disabled'],
      interactive: true,
    });
  });

  it('skips ALL_CAPS exports when naming the component', () => {
    const source =
      'export const MAX_ROWS = 50;\nexport function Table(props: { rows: string[] }) { return null; }';
    const result = checkComponent(
      'grid.tsx',
      source,
      'grid.stories.tsx',
      'export const Default = {}; export const Empty = {};',
    );
    assert.equal(result.report?.component, 'Table');
  });

  it('gives each state its own story, named with whole words', () => {
    const component =
      'type ListProps = { items: string[]; error?: string; loading?: boolean };\nexport function List(props: ListProps) { return null; }';
    const one = 'export const Default = {};\nexport const NotEmptyNoErrorLoading = {};';
    assert.deepEqual(
      codesOf(checkComponent('list.tsx', component, 'list.stories.tsx', one)).sort(),
      ['state-missing', 'state-missing'],
    );
    const each =
      'export const Default = {};\nexport const Empty = {};\nexport const ErrorMessage = {};\nexport const Loading = {};';
    assert.deepEqual(codesOf(checkComponent('list.tsx', component, 'list.stories.tsx', each)), []);
    const substring =
      'export const Default = {};\nexport const Emptyish = {};\nexport const ErrorMessage = {};\nexport const Loading = {};';
    assert.deepEqual(
      codesOf(checkComponent('list.tsx', component, 'list.stories.tsx', substring)),
      ['state-missing'],
    );
    const shared =
      'export const Default = {};\nexport const Empty = {};\nexport const LoadingError = {};';
    assert.deepEqual(codesOf(checkComponent('list.tsx', component, 'list.stories.tsx', shared)), [
      'state-missing',
    ]);
  });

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

  it('skips components/ui unless asked to include it', () => {
    write(
      'withui/components/ui/button.tsx',
      'export function Button(props: { disabled?: boolean }) { return null; }',
    );
    write('withui/components/badge.tsx', 'export function Badge() { return null; }');
    write('withui/components/badge.stories.tsx', 'export const Default = {};');
    assert.equal(run(join(dir, 'withui/components')).status, 0);
    const included = run(join(dir, 'withui/components'), '--include-ui');
    assert.equal(included.status, 1);
    assert.match(included.stdout, /stories-missing: Button/);
  });

  it('passes when every component opts out, and names each path when none is found', () => {
    write(
      'optout/provider.tsx',
      '// component-states: no-stories provides the theme context only\nexport function ThemeProvider() { return null; }',
    );
    assert.equal(run(join(dir, 'optout')).status, 0);
    mkdirSync(join(dir, 'none-a'), { recursive: true });
    mkdirSync(join(dir, 'none-b'), { recursive: true });
    const none = run(join(dir, 'none-a'), join(dir, 'none-b'));
    assert.equal(none.status, 1);
    assert.match(none.stdout, /^\.:0 no-components: no component files under .*none-a, .*none-b$/m);
  });
});

describe('check-states review round 2', () => {
  it('never reads the fields of a type used inside a member', () => {
    const source = `type Member = { status: 'active' | 'left'; disabled: boolean; onClick: () => void };
type RosterProps = { members: Member[]; heading: string };
export function Roster(props: RosterProps) { return null; }`;
    assert.deepEqual(states(source, 'Roster'), {
      states: ['Default', 'Empty', 'LongText'],
      interactive: false,
    });
  });

  it('does not read a type-parameter constraint as props', () => {
    const source = `type PickerProps<T extends { title: string; disabled: boolean }> = { items: T[] };
export function Picker<T extends { title: string; disabled: boolean }>(props: PickerProps<T>) { return null; }`;
    assert.deepEqual(states(source, 'Picker'), {
      states: ['Default', 'Empty'],
      interactive: false,
    });
  });

  it('skips a multi-line type import of the props name', () => {
    const source = `import {
  type CardProps,
} from './card-base';
type CardProps = { loading?: boolean };
export function Card(props: CardProps) { return null; }`;
    assert.deepEqual(states(source, 'Card'), {
      states: ['Default', 'Loading'],
      interactive: false,
    });
  });

  it('reads Readonly inside FC and forwardRef type arguments', () => {
    const fc = `type Opts = { error?: string };
export const Notice: FC<Readonly<Opts>> = (props) => null;`;
    assert.deepEqual(states(fc, 'Notice'), { states: ['Default', 'Error'], interactive: false });
    const ref = `type Opts = { loading?: boolean };
export const Field = forwardRef<HTMLInputElement, Readonly<Opts>>((props, ref) => null);`;
    assert.deepEqual(states(ref, 'Field'), { states: ['Default', 'Loading'], interactive: false });
  });

  it('matches story names without regard to case', () => {
    const component =
      "type BadgeProps = { tone: 'vip' | 'plain'; dir?: 'ltr' | 'rtl' };\nexport function Badge(props: BadgeProps) { return null; }";
    const stories =
      'export const Default = {};\nexport const VIP = {};\nexport const Plain = {};\nexport const RTL = {};';
    assert.deepEqual(
      codesOf(checkComponent('badge.tsx', component, 'badge.stories.tsx', stories)),
      [],
    );
  });
});
