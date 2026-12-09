import { Allocation, Policy, ReasonCode, RuleCheckResult, User } from '@/types';
import { formatINR } from '@/utils/currency';
import { formatDateIN } from '@/utils/dates';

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
}): {
  decision: 'passed' | 'declined';
  reasonCode: ReasonCode;
  reasonExplanation: string;
  failedRule?: 'WHO' | 'WHERE' | 'WHEN' | 'TRIGGER';
  ruleResults: RuleCheckResult[];
} {
  const { policy, allocation, actor, merchantName, mcc, location, amountInr } = params;
  const { who, where, when, trigger } = policy.rules;

  const whoOk =
    (!who.requireKyc || actor.kycStatus === 'verified') &&
    (who.userIds.length === 0 || who.userIds.includes(actor.id));

  const mccOk = where.allowedMccs.length === 0 || where.allowedMccs.includes(mcc);
  const locOk =
    where.allowedLocations.length === 0 ||
    where.allowedLocations.includes('Pan-India') ||
    where.allowedLocations.includes(location);
  const whereOk = mccOk && locOk;

  const now = Date.now();
  const expiryMs = new Date(allocation.expiresAt || when.endDate).getTime();
  const whenOk = allocation.status === 'active' && (Number.isNaN(expiryMs) || now <= expiryMs);

  const budgetOk = amountInr > 0 && amountInr <= allocation.remainingInr;
  const triggerOk = budgetOk && (trigger.type === 'none' || trigger.type === 'invoice' || trigger.type === 'goods_receipt' || trigger.type === 'milestone');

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
        ? `MCC ${mcc} (${merchantName}) blocked — allowed: ${where.allowedMccs.join(', ')}`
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
      detail: budgetOk
        ? `${formatINR(amountInr)} within ${formatINR(allocation.remainingInr)} remaining`
        : `${formatINR(amountInr)} exceeds ${formatINR(allocation.remainingInr)} remaining balance`,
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

  return {
    decision: 'passed',
    reasonCode: 'NONE',
    reasonExplanation: `Authorized & settled ${formatINR(amountInr)} e₹ at ${merchantName} under all 4 programmable rules.`,
    ruleResults,
  };
}
