import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import { verifyMerchant, parseUpiQrPayload } from './merchantRegistry.js';
import { postJournal } from './ledgerService.js';
import { assertPolicyCapacity } from './allocationService.js';
import { assertWalletHasPaise, assertWalletUsable } from './walletGuard.js';
import { evaluatePaymentRules } from '../utils/rulesEngine.js';
import type { Allocation, Policy, User } from '../types.js';

const past = new Date(Date.now() - 86400000).toISOString();
const future = new Date(Date.now() + 86400000 * 30).toISOString();

function rules(overrides: Record<string, unknown> = {}) {
  return {
    who: { userIds: ['E-1'], vendorIds: [], requireKyc: true },
    where: { allowedMccs: ['4511'], merchantAllowlist: [], allowedLocations: ['Mumbai'] },
    when: { startDate: past, endDate: future, preset: 'custom' },
    trigger: { type: 'none', requiresProof: false },
    onExpiry: 'refund_to_treasury',
    ...overrides,
  };
}

function setup() {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare(
    `INSERT INTO plans (id, name, monthly_price_inr, annual_price_inr, max_users, per_txn_fee_inr, features_json)
     VALUES ('plan-test', 'Test', 0, 0, 10, 0, '[]')`
  ).run();
  db.prepare(
    `INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
     VALUES ('org-test', 'Test Org', 'Tech', '27TEST0000A1Z5', 'Mumbai', 'plan-test', 1, 10, 0, 'active')`
  ).run();
  db.prepare(
    `INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials, two_factor_enabled, created_at, last_active_at, password_hash)
     VALUES ('E-1', 'org-test', 'Employee One', 'e1@test.in', 'employee', 'Engineering', 'verified', 'active', 'E1', 0, ?, ?, 'x')`
  ).run(past, past);
  db.prepare(
    `INSERT INTO wallets (id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref)
     VALUES ('wal-t', 'org-test', 'treasury', 'org-test', 'Treasury', 'e₹-W', 100000, 10000000, 'ORG_POOL', NULL, 'e₹-W', '{}', ?, 0, 'T1')`
  ).run(past);
  db.prepare(
    `INSERT INTO accounts (code, name, type, debit_total_inr, credit_total_inr)
     VALUES ('1101', 'Treasury', 'Asset', 0, 0), ('1102', 'Employee', 'Asset', 0, 0),
            ('3100', 'Capital', 'Equity', 0, 0)`
  ).run();
  db.prepare(
    `INSERT INTO mcc_catalog (code, label, category, description, examples, status, source, updated_at)
     VALUES ('4511', 'Airlines', 'Transportation', '', '', 'active', 'test', ?),
            ('5812', 'Restaurants', 'Food', '', '', 'active', 'test', ?)`
  ).run(past, past);
  db.prepare(
    `INSERT INTO merchant_registry (id, org_id, merchant_name, merchant_vpa, merchant_identifier, acquiring_provider,
       verified_mcc, verification_status, verification_source, verified_at, created_at, updated_at)
     VALUES ('qr-air', NULL, 'IndiGo Airlines', 'indigo@mock', 'M1', 'Mock Acquirer', '4511', 'VERIFIED', 'Development mock', ?, ?, ?)`
  ).run(past, past, past);
  return db;
}

function actor(): User {
  return {
    id: 'E-1',
    orgId: 'org-test',
    name: 'Employee One',
    email: 'e1@test.in',
    role: 'employee',
    department: 'Engineering',
    kycStatus: 'verified',
    status: 'active',
    avatarInitials: 'E1',
    lastActiveAt: past,
    twoFactorEnabled: false,
  };
}

function allocation(): Allocation {
  return {
    id: 'alloc-1',
    orgId: 'org-test',
    policyId: 'pol-1',
    policyName: 'Test Policy',
    walletId: 'wal-e',
    treasuryWalletId: 'wal-t',
    assigneeId: 'E-1',
    assigneeName: 'Employee One',
    amountInr: 10000,
    spentInr: 0,
    reservedInr: 0,
    refundedInr: 0,
    remainingInr: 10000,
    expiresAt: future,
    autoRefundScheduled: true,
    rulesHash: 'h',
    status: 'active',
  };
}

function policy(rulesValue: any): Policy {
  return {
    id: 'pol-1',
    orgId: 'org-test',
    name: 'Test Policy',
    description: '',
    budgetInr: 50000,
    spentInr: 0,
    status: 'active',
    suspended: false,
    rules: rulesValue,
    rulesHash: 'h',
    version: 1,
    versions: [],
    createdBy: 'A-1',
    createdByName: 'Admin',
    approvalHistory: [],
    createdAt: past,
    updatedAt: past,
  };
}

test('merchant registry supplies the trusted MCC and rejects QR MCC mismatch', () => {
  const db = setup();
  const ok = verifyMerchant(db, { merchantId: 'qr-air', qrMcc: '4511' });
  assert.equal(ok.verified, true);
  assert.equal(ok.trustedMcc, '4511');
  assert.equal(ok.simulated, true);

  const mismatch = verifyMerchant(db, { merchantId: 'qr-air', qrMcc: '5812' });
  assert.equal(mismatch.verified, false);
  assert.equal(mismatch.mccMismatch, true);
  assert.match(mismatch.reason || '', /does not match/i);

  const unverified = verifyMerchant(db, { merchantId: 'does-not-exist' });
  assert.equal(unverified.verified, false);
});

test('UPI QR parser extracts pa/pn/mc/am/cu', () => {
  const parsed = parseUpiQrPayload('upi://pay?pa=indigo@mock&pn=IndiGo%20Airlines&mc=4511&am=6450&cu=INR');
  assert.equal(parsed.merchantVpa, 'indigo@mock');
  assert.equal(parsed.merchantName, 'IndiGo Airlines');
  assert.equal(parsed.qrMcc, '4511');
  assert.equal(parsed.amountInr, 6450);
  assert.equal(parsed.currency, 'INR');
});

test('block-list rejects an MCC even when it is also in the allow-list', () => {
  const rulesValue = rules({
    where: {
      allowedMccs: ['4511', '5812'],
      blockedMccs: ['5812'],
      mccMode: 'blocklist',
      merchantAllowlist: [],
      allowedLocations: ['Mumbai'],
    },
  });
  const blocked = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Restaurant',
    mcc: '5812',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(blocked.decision, 'declined');
  assert.equal(blocked.reasonCode, 'WHERE_MCC_BLOCKED');

  const allowed = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(allowed.decision, 'passed');
});

test('daily, monthly and per-transaction limits are enforced', () => {
  const rulesValue = rules({
    limits: { perTransactionInr: 500, dailyInr: 1000, monthlyInr: 2000 },
  });
  const perTxn = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 600,
  });
  assert.equal(perTxn.decision, 'declined');

  const daily = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 200,
    spendContext: { dailySpentInr: 900, monthlySpentInr: 0 },
  });
  assert.equal(daily.decision, 'declined');

  const monthly = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 200,
    spendContext: { dailySpentInr: 0, monthlySpentInr: 1900 },
  });
  assert.equal(monthly.decision, 'declined');
});

test('invalid expiry date is ignored and a valid policy date still applies', () => {
  const result = evaluatePaymentRules({
    policy: policy(rules()),
    allocation: { ...allocation(), expiresAt: 'not-a-date' },
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(result.decision, 'passed');
});

test('merchant allowlist is enforced case-insensitively and trimmed', () => {
  const rulesValue = rules({
    where: {
      allowedMccs: ['4511'],
      merchantAllowlist: ['  IndiGo Airlines  '],
      allowedLocations: ['Mumbai'],
    },
  });
  const allowed = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: ' indigo airlines ',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(allowed.decision, 'passed');

  const blocked = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Uber India',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(blocked.decision, 'declined');
  assert.equal(blocked.failedRule, 'WHERE');
  assert.equal(blocked.reasonCode, 'WHERE_MERCHANT_BLOCKED');
});

test('non-instant trigger requires a verified trigger reference', () => {
  const rulesValue = rules({ trigger: { type: 'invoice', requiresProof: true } });
  const unverified = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(unverified.decision, 'declined');
  assert.equal(unverified.reasonCode, 'TRIGGER_NOT_VERIFIED');

  const verified = evaluatePaymentRules({
    policy: policy(rulesValue),
    allocation: allocation(),
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
    triggerVerified: true,
  });
  assert.equal(verified.decision, 'passed');
});

test('end-of-day expiry remains valid through the local end date', () => {
  const endOfDayIst = '2026-12-10T23:59:59.999+05:30';
  const baseRules = rules({
    when: { startDate: '2026-12-09T00:00:00+05:30', endDate: endOfDayIst, preset: 'custom' },
  });
  const lateEveningIst = Date.parse('2026-12-10T18:00:00.000Z');
  const justAfterMidnightIst = Date.parse('2026-12-10T18:30:00.000Z');
  const baseAllocation = { ...allocation(), expiresAt: endOfDayIst };

  const before = evaluatePaymentRules({
    policy: policy(baseRules),
    allocation: baseAllocation,
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
    nowMs: lateEveningIst,
  });
  assert.equal(before.decision, 'passed');

  const after = evaluatePaymentRules({
    policy: policy(baseRules),
    allocation: baseAllocation,
    actor: actor(),
    merchantName: 'Airline',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
    nowMs: justAfterMidnightIst,
  });
  assert.equal(after.decision, 'declined');
  assert.equal(after.reasonCode, 'WHEN_EXPIRED');
});

test('frozen and underfunded wallets are rejected', () => {
  const frozen = { frozen: 1, balance_inr: 100, balance_paise: 10000 };
  assert.throws(() => assertWalletUsable(frozen, 'Employee wallet'), /frozen/i);
  const short = { frozen: 0, balance_inr: 10, balance_paise: 1000 };
  assert.throws(() => assertWalletHasPaise(short, 20, 'Employee wallet'), /insufficient/i);
  const ok = { frozen: 0, balance_inr: 20, balance_paise: 2000 };
  assert.doesNotThrow(() => assertWalletHasPaise(ok, 20, 'Employee wallet'));
});

test('cumulative policy budget cap counts existing allocations', () => {
  const db = setup();
  db.prepare(
    `INSERT INTO policies (id, org_id, name, description, budget_inr, spent_inr, status, suspended, suspended_at,
       rules_json, rules_hash, version, created_by, created_by_name, created_at, updated_at)
     VALUES ('pol-cap', 'org-test', 'Cap Policy', '', 10000, 0, 'active', 0, NULL, ?, 'h', 1, 'E-1', 'Employee', ?, ?)`
  ).run(JSON.stringify(rules()), past, past);
  const insertAlloc = db.prepare(
    `INSERT INTO allocations (id, org_id, policy_id, policy_name, wallet_id, treasury_wallet_id, assignee_id,
       assignee_name, amount_inr, spent_inr, reserved_inr, refunded_inr, remaining_inr, expires_at,
       auto_refund_scheduled, rules_hash, status, refund_status)
     VALUES (?, 'org-test', 'pol-cap', 'Cap Policy', 'wal-t', 'wal-t', 'E-1', 'Employee One', ?, 0, 0, 0, ?, ?, 1, 'h', 'active', 'PENDING')`
  );
  insertAlloc.run('a-1', 6000, 6000, future);
  insertAlloc.run('a-2', 4000, 4000, future);
  assert.throws(() => assertPolicyCapacity(db, 'pol-cap', 10000, 1), /budget cap/i);
  assert.doesNotThrow(() => assertPolicyCapacity(db, 'pol-cap', 11000, 1000));
});

test('ledger service rejects an unbalanced journal and posts a balanced one', () => {
  const db = setup();
  assert.throws(
    () =>
      postJournal(db, {
        orgId: 'org-test',
        type: 'TREASURY_TOPUP',
        actorId: 'E-1',
        actorName: 'Employee One',
        counterpartyName: 'Treasury',
        mcc: '6012',
        mccLabel: 'Top-up',
        location: 'Mumbai',
        amountInr: 100,
        decision: 'passed',
        reasonCode: 'NONE',
        reasonExplanation: 'test',
        ruleResults: [
          { rule: 'WHO', passed: true, detail: 'ok' },
          { rule: 'WHERE', passed: true, detail: 'ok' },
          { rule: 'WHEN', passed: true, detail: 'ok' },
          { rule: 'TRIGGER', passed: true, detail: 'ok' },
        ],
        idempotencyKey: 'idem-unbalanced',
        lines: [
          { accountCode: '1101', debitInr: 100 },
          { accountCode: '3100', creditInr: 90 },
        ],
      }),
    /Unbalanced journal/
  );

  const posted = postJournal(db, {
    orgId: 'org-test',
    type: 'TREASURY_TOPUP',
    actorId: 'E-1',
    actorName: 'Employee One',
    counterpartyName: 'Treasury',
    mcc: '6012',
    mccLabel: 'Top-up',
    location: 'Mumbai',
    amountInr: 100,
    decision: 'passed',
    reasonCode: 'NONE',
    reasonExplanation: 'test',
    ruleResults: [
      { rule: 'WHO', passed: true, detail: 'ok' },
      { rule: 'WHERE', passed: true, detail: 'ok' },
      { rule: 'WHEN', passed: true, detail: 'ok' },
      { rule: 'TRIGGER', passed: true, detail: 'ok' },
    ],
    idempotencyKey: 'idem-balanced',
    lines: [
      { accountCode: '1101', debitInr: 100 },
      { accountCode: '3100', creditInr: 100 },
    ],
  });
  assert.ok(posted.transactionId);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM transactions').get() as { c: number }).c, 1);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM transaction_ledger_lines').get() as { c: number }).c, 2);
});
