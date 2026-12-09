import type { AuditLogEntry, PolicyRules } from '../types.js';

/**
 * Deterministic digest for rule & audit-chain verification (matches frontend utils/hash.ts).
 */
export function deterministicHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  const p3 = ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
  const p4 = ((h1 + h2) >>> 0).toString(16).padStart(8, '0');
  return `0x${p1}${p2}${p3}${p4}${p1}${p2}`.slice(0, 34);
}

export function computeRulesHash(rules: PolicyRules, budgetInr: number): string {
  return deterministicHash(JSON.stringify({ budgetInr, rules }));
}

export function computeAuditEntryHash(entry: Omit<AuditLogEntry, 'hash'>): string {
  return deterministicHash(
    `${entry.id}|${entry.scope}|${entry.actorId}|${entry.action}|${entry.target}|${entry.prevHash}|${entry.timestamp}`
  );
}

export function verifyAuditChain(
  logs: AuditLogEntry[]
): { valid: boolean; checkedCount: number; brokenAtId?: string } {
  for (let i = 0; i < logs.length; i++) {
    const current = logs[i];
    if (i > 0 && current.prevHash !== logs[i - 1].hash) {
      return { valid: false, checkedCount: i + 1, brokenAtId: current.id };
    }
    const expected = computeAuditEntryHash({
      id: current.id,
      scope: current.scope,
      actorId: current.actorId,
      actorName: current.actorName,
      action: current.action,
      target: current.target,
      prevHash: current.prevHash,
      timestamp: current.timestamp,
    });
    if (current.hash !== expected) {
      return { valid: false, checkedCount: i + 1, brokenAtId: current.id };
    }
  }
  return { valid: true, checkedCount: logs.length };
}
