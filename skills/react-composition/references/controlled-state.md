# Controlled and uncontrolled state

A component whose value a caller may want to own takes three props: `value` (controlled),
`defaultValue` (uncontrolled start) and `onValueChange(value)`. One helper decides which one wins.

## Why

Most callers only need a starting value. A few must own it: to sync it with the URL, reset it, or
change it from outside. The shadcn bases (Base UI and Radix) and the native elements all follow this
shape, so callers already know it. Copying a prop into state with an effect instead renders twice,
loses user input when the prop changes, and lets the two drift apart.

## Wrong

```tsx
export function Stepper({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [count, setCount] = useState(value);
  useEffect(() => setCount(value), [value]);
  return (
    <button
      type="button"
      onClick={() => {
        setCount(count + 1);
        onChange(count + 1);
      }}
    >
      {count}
    </button>
  );
}
```

## Right

```tsx
import { useState } from 'react';

/** Returns the caller's value when it passes one, else the component's own. */
export function useControllableState<T>(
  value: T | undefined,
  defaultValue: T,
  onChange?: (value: T) => void,
): [T, (next: T) => void] {
  const [own, setOwn] = useState(defaultValue);
  const controlled = value !== undefined;
  const current = controlled ? value : own;
  const set = (next: T) => {
    if (!controlled) setOwn(next);
    onChange?.(next);
  };
  return [current, set];
}

type StepperProps = {
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
};

export function Stepper({ value, defaultValue = 0, onValueChange }: StepperProps) {
  const [count, setCount] = useControllableState(value, defaultValue, onValueChange);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {count}
    </button>
  );
}
```

`<Stepper defaultValue={2} />` manages itself; `<Stepper value={n} onValueChange={setN} />` is owned
by the caller. Never switch one instance between the two while it is mounted.
