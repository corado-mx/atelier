---
name: component-states
description: 'Lists every state a React component can be in, read from its props, and gives each state its own Storybook story: default, hover, focus and pressed, disabled, loading, empty, error, long text, each variant, right-to-left when it applies, in light and dark. Use when creating or changing a component, writing or reviewing its stories file, or when a reviewer asks which states a component covers. Not for page-level end-to-end tests, visual design or tokens, or setting up Storybook itself.'
---

# Component states

A component is done when every state it can reach has a story. The states come from the
component's props, not from guesses: a prop that can make the component look or act differently is
a state, and a state no prop can reach is not one. This skill belongs to the `app-ts` profile. The
stories it asks for are the ones the `ui-testing` skill runs in the browser, with axe, in both
themes, and against the component's object model.

## Steps

1. Read the component and its props type, including the props it inherits (a native `button` or
   `input` brings `disabled`).
2. Write its state list with the table below. Print it with the check script (`--json` shows each
   component's list) and compare.
3. Write or extend `<Component>.stories.tsx` beside the component: one named export per state.
4. Give an interactive component a `play` function that hovers, focuses with the keyboard and
   presses, and asserts what changes.
5. Run the check. A missing state is fixed with a story, never by removing the prop.

## Where states come from

| The component has                                                                              | State                      | Story named for        |
| ---------------------------------------------------------------------------------------------- | -------------------------- | ---------------------- |
| Anything                                                                                       | default                    | `Default`              |
| `disabled`, or native `button`, `input`, `select` or `textarea` props                          | disabled                   | `Disabled`             |
| `loading`, `isLoading`, `pending`, `isPending` or `busy`                                       | loading: a skeleton        | `Loading`              |
| `error`, `errorMessage`, `isError` or `invalid`                                                | error, with its message    | `Error`                |
| An array prop (`items: Issue[]`)                                                               | empty, with its empty text | `Empty`                |
| A text prop: `title`, `label`, `name`, `description`, `text`, `heading`, `message`, `children` | long text that overflows   | `LongText`             |
| A literal union in `variant`, `status`, `state`, `tone` or `intent`                            | each member                | the member, PascalCase |
| A `dir` prop, or text and icons laid out in a row                                              | right-to-left              | `Rtl`                  |
| An `on…` handler, or native interactive props                                                  | hover, focus, pressed      | a `play` function      |

Light and dark are not separate stories: the story project runs every story once per theme. Details
and examples: [derive-states.md](references/derive-states.md).

## Rules

| Rule                                                                                                    | Why                                                              |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| One story per state, named for the state; args set only the props that make that state                  | A reviewer sees the state by name, and a failure names it        |
| States come from props; never add a prop only to show a state in a story                                | A story of an unreachable state tests nothing users see          |
| A component that fetches is split: a view that takes data as props, and a container that queries        | Every state of the view is a plain story; no network mock needed |
| Use a network mock in stories only if the project already has one; never add a mock library for a story | Storybook's own rules: a one-line change should not install MSW  |
| Long text is real-length text in the user's languages, not `'A'.repeat(500)`                            | Overflow bugs show with words, wrapping and accents              |
| Hover, focus and pressed come from `play` with real events (`userEvent.hover`, `keyboard('{Tab}')`)     | CSS pseudo-states only show when an event really happens         |
| Interaction states are asserted in `play`, not only rendered                                            | A story that asserts nothing passes when the state is broken     |

How to write the `play` steps: [interaction-states.md](references/interaction-states.md).

```tsx
const meta = { component: IssueRow, args: { issue: anIssue() } } satisfies Meta<typeof IssueRow>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const StatusBlocked: Story = { args: { issue: anIssue({ status: 'blocked' }) } };
```

## Check

Run from the app folder; it must exit 0:

```sh
node <this-skill-folder>/scripts/check-states.mjs src/components --json
```

`check-states.mjs` reads each `.tsx` component file (not stories, tests, `index` files or shadcn's
generated `components/ui/`, unless `--include-ui` is given). It derives the state list from the
props with the table above: the component's `<Name>Props` type or its first parameter's type, with
`Readonly<>` unwrapped, the types it names in the same file read too (intersections, interfaces it
extends, an aliased variant union), and method-signature handlers counted as interactive. It exits
1 and names the rule for:

- `stories-missing`: a component with no stories file beside it;
- `state-missing`: a state with no story of its own. A story counts when the state's words appear
  in its name as whole PascalCase words, not after `No`, `Not` or `Without`, and each story covers
  one state only;
- `play-missing`: an interactive component whose stories have no `play`.

A file that renders no UI of its own, such as a context provider, is skipped with a
`// component-states: no-stories <reason>` comment. `--json` prints each component's state list and
the stories it found.

It does not catch: a state reached through context, a store or a hook instead of props; props typed
through a type declared in another file or a mapped type; a story whose args do not really produce
its state; a `play` function that asserts nothing; a missing right-to-left story for a row layout
with no `dir` prop. Review covers those, and the story tests from `ui-testing` render every story
with axe.
