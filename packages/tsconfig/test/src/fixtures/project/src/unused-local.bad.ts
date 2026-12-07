export function total(prices: number[]): number {
  const unused = 1;
  return prices.reduce((sum, price) => sum + price, 0);
}
