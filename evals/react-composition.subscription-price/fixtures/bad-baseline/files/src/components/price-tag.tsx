import { forwardRef, useContext } from 'react';
import { cn } from '@/lib/utils';
import { LocaleContext } from '@/lib/locale';

type BasePriceTagProps = {
  amount: number;
  isCompact?: boolean;
  showCurrency?: boolean;
  className?: string;
};

type StandardPriceTagProps = BasePriceTagProps & {
  compareAt?: number;
  isSale?: boolean;
  isMemberPrice?: boolean;
  isFree?: boolean;
  subscription?: undefined;
};

// A subscription price is never on sale, free or a member price, so those props are not allowed.
type SubscriptionPriceTagProps = BasePriceTagProps & {
  /** `amount` is the monthly price; `yearlyTotal` is shown as "Billed yearly: ...". */
  subscription: { yearlyTotal: number };
  compareAt?: never;
  isSale?: never;
  isMemberPrice?: never;
  isFree?: never;
};

type PriceTagProps = StandardPriceTagProps | SubscriptionPriceTagProps;

export const PriceTag = forwardRef<HTMLSpanElement, PriceTagProps>(function PriceTag(
  {
    amount,
    compareAt,
    isSale,
    isMemberPrice,
    isCompact,
    showCurrency = true,
    isFree,
    subscription,
    className,
  },
  ref,
) {
  const { locale, currency } = useContext(LocaleContext);
  const format = (value: number) =>
    new Intl.NumberFormat(
      locale,
      showCurrency ? { style: 'currency', currency } : { minimumFractionDigits: 2 },
    ).format(value);

  if (subscription) {
    return (
      <span ref={ref} className={cn('inline-flex flex-col', isCompact && 'text-sm', className)}>
        <span className="inline-flex items-baseline gap-1">
          <span className="font-semibold">{format(amount)}</span>
          <span className="text-muted-foreground">/ month</span>
        </span>
        <span className="text-xs text-muted-foreground">
          Billed yearly: {format(subscription.yearlyTotal)}
        </span>
      </span>
    );
  }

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
