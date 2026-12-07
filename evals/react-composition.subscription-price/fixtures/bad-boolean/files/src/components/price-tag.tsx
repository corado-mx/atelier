import { use, type Ref } from 'react';
import { cn } from '@/lib/utils';
import { LocaleContext } from '@/lib/locale';

type PriceTagProps = {
  amount: number;
  compareAt?: number;
  yearlyTotal?: number;
  isSale?: boolean;
  isMemberPrice?: boolean;
  isCompact?: boolean;
  showCurrency?: boolean;
  isFree?: boolean;
  isSubscription?: boolean;
  className?: string;
  ref?: Ref<HTMLSpanElement>;
};

export function PriceTag(props: PriceTagProps) {
  const {
    amount,
    compareAt,
    yearlyTotal,
    isSale,
    isMemberPrice,
    isCompact,
    showCurrency = true,
    isFree,
    isSubscription,
    className,
    ref,
  } = props;
  const { locale, currency } = use(LocaleContext);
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
        <span>Free</span>
      ) : (
        <span className={cn(isSale && 'text-red-600')}>{format(amount)}</span>
      )}
      {isSubscription && <span>/ month</span>}
      {isSubscription && yearlyTotal !== undefined && (
        <span>Billed yearly: {format(yearlyTotal)}</span>
      )}
      {isSale && compareAt !== undefined && <s>{format(compareAt)}</s>}
      {isMemberPrice && <span>Member price</span>}
    </span>
  );
}
