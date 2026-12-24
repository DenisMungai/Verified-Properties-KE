/** Whole, non-negative shillings, or null for fractions and nonsense. */
export function wholeKes(amount: number | null): number | null {
  return amount !== null && Number.isInteger(amount) && amount >= 0 ? amount : null;
}
