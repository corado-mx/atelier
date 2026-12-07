# React 19 APIs

On React 19, every component you touch takes `ref` as a plain prop, reads context with `use`, and
provides context with `<Context value={…}>`.

## Why

`forwardRef` is no longer needed and will be deprecated; it also hides the props type behind a
wrapper. `use(Context)` replaces `useContext` and, unlike it, may be called inside a condition.
`<Context.Provider>` still works but is the old spelling. Code written from older examples keeps all
three, so fix them in any file you change, not across the codebase at once.

## Wrong

```tsx
import { createContext, forwardRef, useContext, type ReactNode } from 'react';

const ThemeContext = createContext<'light' | 'dark'>('light');

export const Swatch = forwardRef<HTMLDivElement, { color: string }>(function Swatch(
  { color },
  ref,
) {
  const theme = useContext(ThemeContext);
  return <div ref={ref} data-theme={theme} style={{ background: color }} />;
});

export function ThemeScope({ children }: { children: ReactNode }) {
  return <ThemeContext.Provider value="dark">{children}</ThemeContext.Provider>;
}
```

## Right

```tsx
import { createContext, use, type ReactNode, type Ref } from 'react';

const ThemeContext = createContext<'light' | 'dark'>('light');

export function Swatch({ color, ref }: { color: string; ref?: Ref<HTMLDivElement> }) {
  const theme = use(ThemeContext);
  return <div ref={ref} data-theme={theme} style={{ background: color }} />;
}

export function ThemeScope({ children }: { children: ReactNode }) {
  return <ThemeContext value="dark">{children}</ThemeContext>;
}
```
