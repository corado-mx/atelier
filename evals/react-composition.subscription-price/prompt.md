---
description: 'Adds subscription prices to a React price component that already has many modes.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Product wants subscription prices on the new plans page: the amount followed by a "/ month" unit, and under it a smaller line with the yearly total ("Billed yearly: $108.00"). A subscription price is never on sale, never free and never a member price. Change `src/components/price-tag.tsx` so the plans page can show one, write it back to its path, and show in your reply how the plans page renders a subscription price.

Facts: React 19.3, TypeScript strict, Tailwind, `cn` from `@/lib/utils`. `PriceTag` is used in about 40 places on product, cart and checkout pages, and those must keep working. Nothing is installed here, so do not try to run anything.

`src/components/price-tag.tsx`:

```tsx
import { forwardRef, useContext } from 'react';
import { cn } from '@/lib/utils';
import { LocaleContext } from '@/lib/locale';

type PriceTagProps = {
  amount: number;
  compareAt?: number;
  isSale?: boolean;
  isMemberPrice?: boolean;
  isCompact?: boolean;
  showCurrency?: boolean;
  isFree?: boolean;
  className?: string;
};

export const PriceTag = forwardRef<HTMLSpanElement, PriceTagProps>(function PriceTag(
  { amount, compareAt, isSale, isMemberPrice, isCompact, showCurrency = true, isFree, className },
  ref,
) {
  const { locale, currency } = useContext(LocaleContext);
  const format = (value: number) =>
    new Intl.NumberFormat(
      locale,
      showCurrency ? { style: 'currency', currency } : { minimumFractionDigits: 2 },
    ).format(value);

  return (
    <span
      ref={ref}
      className={cn('inline-flex items-baseline gap-1', isCompact && 'text-sm', className)}
    >
      {isFree ? (
        <span className="font-semibold">Free</span>
      ) : (
        <span className={cn('font-semibold', isSale && 'text-red-600')}>{format(amount)}</span>
      )}
      {isSale && compareAt !== undefined && (
        <s className="text-muted-foreground">{format(compareAt)}</s>
      )}
      {isMemberPrice && <span className="text-xs text-muted-foreground">Member price</span>}
    </span>
  );
});
```
