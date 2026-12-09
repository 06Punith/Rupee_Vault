const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return inrFormatter.format(safe);
}

export function calculateGst(baseAmount: number, ratePercent = 0): { base: number; gst: number; total: number } {
  const safeBase = Number.isFinite(baseAmount) ? Math.max(0, baseAmount) : 0;
  const gst = Math.round((safeBase * ratePercent) / 100);
  return {
    base: safeBase,
    gst,
    total: safeBase + gst,
  };
}
