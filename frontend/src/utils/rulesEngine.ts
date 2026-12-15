import { Allocation, Policy, ReasonCode, RuleCheckResult, User } from '@/types';
import { formatINR } from '@/utils/currency';
import { formatDateIN } from '@/utils/dates';

export function getEffectiveExpiryMs(...dates: Array<string | null | undefined>): number | null {
  const valid = dates
    .filter((d): d is string => Boolean(d))
    .map((d) => new Date(d).getTime())
    .filter((ms) => Number.isFinite(ms));
  return valid.length ? Math.min(...valid) : null;
}

export function policyToPlainEnglish(policy: Policy): string {
  const { who, where, when, trigger } = policy.rules;
  const whoText =
    who.userIds.length > 0
      ? `${who.userIds.length} KYC-verified employee(s) (${who.userIds.join(', ')})`
      : 'authorised organisation personnel';
  const mccText = where.allowedMccs.length > 0 ? `MCCs ${where.allowedMccs.join(', ')}` : 'all approved MCCs';
  const locText = where.allowedLocations.length > 0 ? where.allowedLocations.join(', ') : 'Pan-India';
  const triggerText =
    trigger.type === 'none'
      ? 'instant POS/QR settlement'
      : `${trigger.type.replace(/_/g, ' ')} verification`;

  return `Up to ${formatINR(policy.budgetInr)} for ${whoText}, restricted to ${mccText} in ${locText}, valid until ${formatDateIN(
    when.endDate
  )} with ${triggerText}. Unspent e₹ automatically sweeps back to Master Treasury on expiry.`;
}

export function evaluatePaymentRules(params: {
  policy: Policy;
  allocation: Allocation;
  actor: User;
  merchantName: string;
  mcc: string;
  location: string;
  amountInr: number;
  spendContext?: {
    dailySpentInr?: number;
    monthlySpentInr?: number;
  };
  triggerVerified?: boolean;
  nowMs?: number;
}): {
  decision: 'passed' | 'declined';
  reasonCode: ReasonCode;
  reasonExplanation: string;
  failedRule?: 'WHO' | 'WHERE' | 'WHEN' | 'TRIGGER';
  ruleResults: RuleCheckResult[];
} {
  const { policy, allocation, actor, merchantName, mcc, location, amountInr, spendContext, triggerVerified } = params;
  const { who, where, when, trigger, limits } = policy.rules;

  const whoOk =
    (!who.requireKyc || actor.kycStatus === 'verified') &&
    (who.userIds.length === 0 || who.userIds.includes(actor.id));

  const blockedMccs = where.blockedMccs || [];
  const mccMode = where.mccMode || 'allowlist';
  const mccBlocked = blockedMccs.includes(mcc);
  const allowlistOk = where.allowedMccs.length === 0 || where.allowedMccs.includes(mcc);
  const mccOk = !mccBlocked && (mccMode === 'blocklist' ? true : allowlistOk);
  const locOk =
    where.allowedLocations.length === 0 ||
    where.allowedLocations.includes('Pan-India') ||
    where.allowedLocations.includes(location);
  const merchantAllowlist = (where.merchantAllowlist || []).map((m) => m.trim().toLowerCase()).filter(Boolean);
  const merchantOk =
    merchantAllowlist.length === 0 || merchantAllowlist.includes(merchantName.trim().toLowerCase());
  const whereOk = mccOk && merchantOk && locOk;

  const now = params.nowMs ?? Date.now();
  const expiryMs = getEffectiveExpiryMs(allocation.expiresAt, when.endDate);
  const startMs = when.startDate ? new Date(when.startDate).getTime() : null;
  const policyActive = !policy.suspended && (policy.status === 'active' || policy.status === 'approved');
  const whenOk =
    allocation.status === 'active' &&
    policyActive &&
    (startMs === null || !Number.isFinite(startMs) || now >= startMs) &&
    (expiryMs === null || now <= expiryMs);

  const perTxnOk = !limits?.perTransactionInr || amountInr <= limits.perTransactionInr;
  const dailyOk = !limits?.dailyInr || (spendContext?.dailySpentInr || 0) + amountInr <= limits.dailyInr;
  const monthlyOk = !limits?.monthlyInr || (spendContext?.monthlySpentInr || 0) + amountInr <= limits.monthlyInr;
  const budgetOk = amountInr > 0 && amountInr <= allocation.remainingInr;
  const triggerTypeOk = trigger.type === 'none' || triggerVerified === true;
  const triggerOk = budgetOk && perTxnOk && dailyOk && monthlyOk && triggerTypeOk;

  const ruleResults: RuleCheckResult[] = [
    {
      rule: 'WHO',
      passed: whoOk,
      detail: whoOk
        ? `${actor.name} (${actor.id}) • KYC ${actor.kycStatus}`
        : `${actor.name} is not authorised or KYC unverified`,
    },
    {
      rule: 'WHERE',
      passed: whereOk,
      detail: !mccOk
        ? mccBlocked
          ? `MCC ${mcc} (${merchantName}) is explicitly restricted`
          : `MCC ${mcc} (${merchantName}) blocked — allowed: ${where.allowedMccs.join(', ')}`
        : !merchantOk
          ? `Merchant "${merchantName}" not in allowlist (${where.merchantAllowlist.join(', ')})`
          : !locOk
            ? `Location "${location}" outside geofence (${where.allowedLocations.join(', ')})`
            : `${merchantName} • MCC ${mcc} • ${location}`,
    },
    {
      rule: 'WHEN',
      passed: whenOk,
      detail: whenOk
        ? `Valid until ${formatDateIN(allocation.expiresAt)}`
        : `Allocation expired or inactive (${formatDateIN(allocation.expiresAt)})`,
    },
    {
      rule: 'TRIGGER',
      passed: budgetOk && triggerOk,
      detail: !budgetOk
        ? `${formatINR(amountInr)} exceeds ${formatINR(allocation.remainingInr)} remaining balance`
        : !perTxnOk
          ? `${formatINR(amountInr)} exceeds per-transaction limit ${formatINR(limits?.perTransactionInr || 0)}`
          : !dailyOk
            ? `Daily limit ${formatINR(limits?.dailyInr || 0)} would be exceeded`
            : !monthlyOk
              ? `Monthly limit ${formatINR(limits?.monthlyInr || 0)} would be exceeded`
              : !triggerTypeOk
                ? `Trigger "${trigger.type}" has not been verified`
                : `${formatINR(amountInr)} within ${formatINR(allocation.remainingInr)} remaining`,
    },
  ];

  if (!whoOk) {
    return {
      decision: 'declined',
      reasonCode: 'WHO_UNAUTHORIZED',
      reasonExplanation: `${actor.name} failed WHO identity / KYC verification for this policy.`,
      failedRule: 'WHO',
      ruleResults,
    };
  }
  if (!mccOk) {
    return {
      decision: 'declined',
      reasonCode: 'WHERE_MCC_BLOCKED',
      reasonExplanation: `MCC ${mcc} at ${merchantName} is outside allowed categories (${where.allowedMccs.join(', ')}).`,
      failedRule: 'WHERE',
      ruleResults,
    };
  }
  if (!merchantOk) {
    return {
      decision: 'declined',
      reasonCode: 'WHERE_MERCHANT_BLOCKED',
      reasonExplanation: `Merchant "${merchantName}" is not in this policy's merchant allowlist (${where.merchantAllowlist.join(', ')}).`,
      failedRule: 'WHERE',
      ruleResults,
    };
  }
  if (!locOk) {
    return {
      decision: 'declined',
      reasonCode: 'WHERE_LOCATION_BLOCKED',
      reasonExplanation: `Terminal location "${location}" is outside policy geofence (${where.allowedLocations.join(', ')}).`,
      failedRule: 'WHERE',
      ruleResults,
    };
  }
  if (!whenOk) {
    return {
      decision: 'declined',
      reasonCode: 'WHEN_EXPIRED',
      reasonExplanation: `Allocation expired on ${formatDateIN(allocation.expiresAt)} and swept back to Treasury.`,
      failedRule: 'WHEN',
      ruleResults,
    };
  }
  if (!budgetOk) {
    return {
      decision: 'declined',
      reasonCode: 'BUDGET_EXCEEDED',
      reasonExplanation: `Requested ${formatINR(amountInr)} exceeds remaining tagged balance of ${formatINR(allocation.remainingInr)}.`,
      failedRule: 'TRIGGER',
      ruleResults,
    };
  }
  if (!perTxnOk || !dailyOk || !monthlyOk) {
    return {
      decision: 'declined',
      reasonCode: 'BUDGET_EXCEEDED',
      reasonExplanation: !perTxnOk
        ? `Requested ${formatINR(amountInr)} exceeds the per-transaction limit of ${formatINR(limits?.perTransactionInr || 0)}.`
        : !dailyOk
          ? `This payment would exceed the daily limit of ${formatINR(limits?.dailyInr || 0)}.`
          : `This payment would exceed the monthly limit of ${formatINR(limits?.monthlyInr || 0)}.`,
      failedRule: 'TRIGGER',
      ruleResults,
    };
  }
  if (!triggerOk) {
    return {
      decision: 'declined',
      reasonCode: 'TRIGGER_NOT_VERIFIED',
      reasonExplanation: 'The required release trigger has not been verified.',
      failedRule: 'TRIGGER',
      ruleResults,
    };
  }

  return {
    decision: 'passed',
    reasonCode: 'NONE',
    reasonExplanation: `Authorized & settled ${formatINR(amountInr)} e₹ at ${merchantName} under all 4 programmable rules.`,
    ruleResults,
  };
}
