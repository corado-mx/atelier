# Children, render props and slots

Pass structure as `children`. Use a render prop only when the component hands data back. To change
which element a part renders, use the slot prop of the project's shadcn base.

## Why

`renderHeader`, `renderFooter` and `renderActions` move the page's layout into callbacks and still
fix where each one goes. Children read like the page they build. A render prop earns its place when
the parent supplies the data, as in a list that renders each item.

Changing a part's element (a button that is really a link) needs the part's props, ref, handlers and
ARIA merged onto the new element. shadcn's two bases do that for you: Base UI with `render`, Radix
with `asChild`. An `as` prop of your own repeats that work, types badly and differs from the rest of
the app. Read `components.json` (`"base"`) to know which one the project uses.

## Wrong

```tsx
<>
  <Panel
    renderHeader={() => <h2>Invoices</h2>}
    renderFooter={() => <button type="button">Export</button>}
    showDivider
  />
  <Button as="a" href="/docs">
    Docs
  </Button>
</>
```

## Right

```tsx
<>
  <Panel>
    <h2>Invoices</h2>
    <PanelDivider />
    <footer>
      <button type="button">Export</button>
    </footer>
  </Panel>
  <InvoiceList items={invoices} renderItem={(invoice) => <InvoiceRow invoice={invoice} />} />
</>
```

A link that looks like a button, on the Base UI base:

```tsx
<Button render={<a href="/docs" />}>Docs</Button>
```

The same on the Radix base:

```tsx
<Button asChild>
  <a href="/docs">Docs</a>
</Button>
```

A component of yours passed to a slot must take the props it is given and `ref`, and spread them on
its element:

```tsx
import type { ComponentProps } from 'react';

export function NavLink({ ref, className, ...props }: ComponentProps<'a'>) {
  return <a ref={ref} className={['underline-offset-4', className].join(' ')} {...props} />;
}
```
