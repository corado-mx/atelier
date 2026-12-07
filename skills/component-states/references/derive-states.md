# Derive the state list from props

Read the props type, map each prop to the states it can cause, and write one story per state. Do
not invent states the props cannot reach, and do not skip states they can.

## Why

A guessed list misses the states that break in production: the empty list, the 80-character
project name, the error message under a field. The props type is the contract, so it is the list.

## Example

```tsx
type MemberListProps = {
  members: readonly Member[];
  role: 'owner' | 'editor' | 'viewer';
  loading?: boolean;
  error?: string;
  heading: string;
  onRemove: (id: MemberId) => void;
};
```

| Prop                 | States                                     |
| -------------------- | ------------------------------------------ |
| (any component)      | `Default`                                  |
| `members` (an array) | `Empty`                                    |
| `role` (a union)     | `Owner`, `Editor`, `Viewer`                |
| `loading`            | `Loading`                                  |
| `error`              | `Error`                                    |
| `heading` (text)     | `LongText`                                 |
| `onRemove` (handler) | a `play`: hover a row, focus Remove, press |

`role` is not one of the union names the check reads (`variant`, `status`, `state`, `tone`,
`intent`), so the check will not ask for `Owner`, `Editor` and `Viewer`. Write them anyway when the
role changes what renders: the table in the skill is the floor, not the ceiling.

Wrong: three stories picked by taste.

```tsx
export const Default: Story = {};
export const ManyMembers: Story = { args: { members: manyMembers } };
export const Dark: Story = { globals: { theme: 'dark' } };
```

The empty list, the error, the loading skeleton and the long heading are never rendered, and `Dark`
repeats what the dark theme project already runs.

Right: one story per listed state.

```tsx
export const Default: Story = {};
export const Empty: Story = { args: { members: [] } };
export const Owner: Story = { args: { role: 'owner' } };
export const Editor: Story = { args: { role: 'editor' } };
export const Viewer: Story = { args: { role: 'viewer' } };
export const Loading: Story = { args: { loading: true } };
export const ErrorMessage: Story = { args: { error: 'Could not load the members. Try again.' } };
export const LongText: Story = {
  args: {
    heading: 'Équipe de conception des interfaces et des parcours de paiement internationaux',
  },
};
```

## Inherited props

A component that spreads native props inherits their states:

```tsx
type ButtonProps = ComponentProps<'button'> & { variant?: 'primary' | 'ghost' | 'danger' };
```

This button has `Default`, `Disabled`, `LongText` (its `children`), `Primary`, `Ghost`, `Danger`,
and a `play` for hover, focus and press.

## Components that fetch

Split them. `ProjectMembers` reads the query and renders `MemberList`; `MemberList` takes data as
props and gets every story above. `ProjectMembers` gets one story only if the project already mocks
the network in stories; otherwise its states are covered through `MemberList` and the page tests.

## Right-to-left

Add an `Rtl` story when the component lays text and icons out in a row, aligns text to a side, or
takes a `dir` prop. Set the direction through the story's globals or a wrapper with `dir="rtl"`, and
use Arabic or Hebrew text, so mirrored icons and wrapping show.
