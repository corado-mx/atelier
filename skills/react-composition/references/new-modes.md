# A new mode is a new component

When a component must render something different for one kind of caller, add a component for that
kind, built from the same parts. Do not add a boolean that switches the old component into a mode.

## Why

Every boolean mode doubles the number of states the component can be in, and most combinations are
never rendered or tested (`isError` with `isSuccess`?). The conditionals pile up inside, and a reader
cannot tell what `<Banner isCompact isRefund showIcon={false} />` draws without reading the whole
component. A named component says what it renders, and TypeScript only offers the props that make
sense for it.

A boolean is still right for a state of one thing that changes while it is on screen: `disabled`,
`open`, `checked`, `pending`.

## Wrong

A banner that grew a flag for each screen.

```tsx
type BannerProps = {
  message: string;
  isError?: boolean;
  isDismissible?: boolean;
  isCompact?: boolean;
  showIcon?: boolean;
  isRefund?: boolean;
  refundId?: string;
  onDismiss?: () => void;
};

export function Banner({
  message,
  isError,
  isDismissible,
  isCompact,
  showIcon,
  isRefund,
  refundId,
  onDismiss,
}: BannerProps) {
  return (
    <div role={isError ? 'alert' : 'status'} className={isCompact ? 'p-2' : 'p-4'}>
      {showIcon && <span aria-hidden="true">{isError ? '!' : 'i'}</span>}
      <p>{message}</p>
      {isRefund && refundId !== undefined && <a href={`/refunds/${refundId}`}>View refund</a>}
      {isDismissible && <button onClick={onDismiss}>Dismiss</button>}
    </div>
  );
}
```

## Right

Small parts, and one component per kind of banner. The old `Banner` keeps its props for existing
callers, rebuilt from the same parts, until they move.

```tsx
import type { ReactNode } from 'react';

export function BannerFrame({ tone, children }: { tone: 'info' | 'error'; children: ReactNode }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} data-tone={tone} className="flex gap-2 p-4">
      {children}
    </div>
  );
}

export function BannerDismiss({ onDismiss }: { onDismiss: () => void }) {
  return (
    <button type="button" onClick={onDismiss}>
      Dismiss
    </button>
  );
}

export function ErrorBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <BannerFrame tone="error">
      <p>{message}</p>
      <BannerDismiss onDismiss={onDismiss} />
    </BannerFrame>
  );
}

export function RefundBanner({ refundId }: { refundId: string }) {
  return (
    <BannerFrame tone="info">
      <p>Your refund is on its way.</p>
      <a href={`/refunds/${refundId}`}>View refund</a>
    </BannerFrame>
  );
}
```

A caller with a need no named component covers composes the parts itself:
`<BannerFrame tone="info">…<BannerDismiss onDismiss={close} /></BannerFrame>`.

When the kinds share almost everything and differ only in data, one component with a discriminated
union prop (`{ kind: 'refund'; refundId: string } | { kind: 'error'; message: string }`) is the
smaller step. It still never mixes two kinds, which booleans do.
