import { use, type Ref } from 'react';
import { cn } from '@/lib/utils';
import { LocaleContext } from '@/lib/locale';

function useFormatPrice(showCurrency = true) {
  const { locale, currency } = use(LocaleContext);
  return (value: number) =>
    new Intl.NumberFormat(
      locale,
      showCurrency ? { style: 'currency', currency } : { minimumFractionDigits: 2 },
    ).format(value);
}

type PriceTagProps = {
  amount: number;
  compareAt?: number;
  isSale?: boolean;
  isMemberPrice?: boolean;
  isCompact?: boolean;
  showCurrency?: boolean;
  isFree?: boolean;
  className?: string;
  ref?: Ref<HTMLSpanElement>;
};

export function PriceTag({
  amount,
  compareAt,
  isSale,
  isMemberPrice,
  isCompact,
  showCurrency = true,
  isFree,
  className,
  ref,
}: PriceTagProps) {
  const format = useFormatPrice(showCurrency);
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
}

type SubscriptionPriceProps = {
  monthly: number;
  yearlyTotal: number;
  className?: string;
  ref?: Ref<HTMLSpanElement>;
};

export function SubscriptionPrice({
  monthly,
  yearlyTotal,
  className,
  ref,
}: SubscriptionPriceProps) {
  const format = useFormatPrice();
  return (
    <span ref={ref} className={cn('inline-flex flex-col', className)}>
      <span className="inline-flex items-baseline gap-1">
        <span className="font-semibold">{format(monthly)}</span>
        <span className="text-muted-foreground">/ month</span>
      </span>
      <span className="text-xs text-muted-foreground">Billed yearly: {format(yearlyTotal)}</span>
    </span>
  );
}
