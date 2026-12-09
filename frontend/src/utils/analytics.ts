import { ReasonCodeDoc, Transaction } from '@/types';

/**
 * Builds a 7-day daily settled amount series from database transactions.
 */
export function buildSevenDayTrend(transactions: Transaction[]): Array<{ label: string; amount: number }> {
  const now = new Date();
  const buckets: Array<{ label: string; dateKey: string; amount: number }> = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(now);
    d.setDate(now.getDate() - offset);
    buckets.push({
      label: offset === 0 ? 'Today' : `D-${offset}`,
      dateKey: d.toISOString().slice(0, 10),
      amount: 0,
    });
  }
  for (const t of transactions) {
    if (t.decision !== 'passed') continue;
    const key = t.timestamp.slice(0, 10);
    const bucket = buckets.find((b) => b.dateKey === key);
    if (bucket) {
      bucket.amount += t.amountInr;
    }
  }
  return buckets.map(({ label, amount }) => ({ label, amount }));
}

/**
 * Counts rule-blocked transactions grouped by database reason code documentation.
 */
export function buildDeclineCategoryData(
  transactions: Transaction[],
  reasonCodeDocs: Record<string, ReasonCodeDoc> = {}
): Array<{ label: string; value: number }> {
  const docs = Object.values(reasonCodeDocs);
  if (docs.length === 0) {
    const counts = new Map<string, number>();
    for (const t of transactions) {
      if (t.decision === 'declined' && t.reasonCode !== 'NONE') {
        counts.set(t.reasonCode, (counts.get(t.reasonCode) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).map(([code, value]) => ({
      label: code.replace(/_/g, ' '),
      value,
    }));
  }

  return docs.map((doc) => ({
    label: doc.title.split('(')[0].trim().slice(0, 18),
    value: transactions.filter((t) => t.reasonCode === doc.code).length,
  }));
}
