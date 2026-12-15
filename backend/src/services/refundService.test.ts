import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import { processAllocationRefund, retryRefund, runExpirySweep } from './refundService.js';
import { evaluatePaymentRules } from '../utils/rulesEngine.js';
import type { Allocation, Policy, User } from '../types.js';

const past = new Date(Date.now() - 86400000).toISOString();
const future = new Date(Date.now() + 86400000 * 30).toISOString();

function rulesJson(endDate: string) {
  return JSON.stringify({
    who: { userIds: ['E-1'], vendorIds: [], requireKyc: true },
    where: { allowedMccs: ['4511'], merchantAllowlist: [], allowedLocations: ['Mumbai'] },
    when: { startDate: past, endDate, preset: 'custom' },
    trigger: { type: 'none', requiresProof: false },
    onExpiry: 'refund_to_treasury',
  });
}

function createFixture() {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare(
    `INSERT INTO plans (id, name, monthly_price_inr, annual_price_inr, max_users, per_txn_fee_inr, features_json)
     VALUES ('plan-test', 'Test', 0, 0, 10, 0, '[]')`
  ).run();
  db.prepare(
    `INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
     VALUES ('org-test', 'Test Org', 'Tech', '27TEST0000A1Z5', 'Mumbai', 'plan-test', 2, 10, 0, 'active')`
  ).run();
  const insertUser = db.prepare(
    `INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials, two_factor_enabled, created_at, last_active_at, password_hash)
     VALUES (?, 'org-test', ?, ?, ?, 'Engineering', 'verified', 'active', 'TT', 0, ?, ?, 'x')`
  );
  insertUser.run('E-1', 'Employee One', 'employee1@test.in', 'employee', past, past);
  insertUser.run('A-1', 'Admin One', 'admin1@test.in', 'org_admin', past, past);
  insertUser.run('F-1', 'Finance One', 'finance1@test.in', 'finance', past, past);

  const insertWallet = db.prepare(
    `INSERT INTO wallets (id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref)
     VALUES (?, 'org-test', ?, ?, ?, ?, ?, ?, ?, NULL, ?, '{}', ?, 0, ?)`
  );
  insertWallet.run('wal-t1', 'treasury', 'org-test', 'Treasury One', 'e₹-W', 0, 0, 'ORG_POOL', 'e₹-W', past, 'T1');
  insertWallet.run('wal-t2', 'treasury', 'org-test', 'Treasury Two', 'e₹-W', 0, 0, 'ORG_POOL', 'e₹-W', past, 'T2');
  insertWallet.run('wal-e1', 'employee', 'E-1', 'Employee One', 'e₹-R', 10000, 1000000, 'EMPLOYEE_SUB', 'e₹-R', past, 'E1');

  db.prepare(
    `INSERT INTO accounts (code, name, type, debit_total_inr, credit_total_inr)
     VALUES ('1101', 'Master e₹ Wholesale Treasury (e₹-W)', 'Asset', 0, 0),
            ('1102', 'Employee Tagged e₹ Wallets (e₹-R)', 'Asset', 0, 0)`
  ).run();

  const insertPolicy = db.prepare(
    `INSERT INTO policies (id, org_id, name, description, budget_inr, spent_inr, status, suspended, suspended_at, rules_json, rules_hash, version, created_by, created_by_name, created_at, updated_at)
     VALUES (?, 'org-test', ?, 'Test policy', 50000, 0, 'active', 0, NULL, ?, ?, 1, 'A-1', 'Admin One', ?, ?)`
  );
  insertPolicy.run('pol-food', 'Food Policy', rulesJson(past), 'hash-food', past, past);
  insertPolicy.run('pol-travel', 'Travel Policy', rulesJson(future), 'hash-travel', past, past);

  let seq = 0;
  const insertAllocation = db.prepare(
    `INSERT INTO allocations (
       id, org_id, policy_id, policy_name, wallet_id, treasury_wallet_id, assignee_id, assignee_name,
       amount_inr, spent_inr, reserved_inr, kyc_locked_inr, refunded_inr, remaining_inr, expires_at,
       auto_refund_scheduled, rules_hash, status, refund_status, created_at, updated_at
     ) VALUES (?, 'org-test', ?, ?, 'wal-e1', ?, 'E-1', 'Employee One', ?, ?, ?, ?, 0, ?, ?, 1, ?, 'active', 'PENDING', ?, ?)`
  );
  const addAllocation = (input: {
    id: string;
    policyId: string;
    policyName: string;
    treasuryWalletId: string | null;
    amount: number;
    spent: number;
    reserved?: number;
    kycLocked?: number;
    remaining: number;
    expiresAt: string;
  }) => {
    seq += 1;
    insertAllocation.run(
      input.id,
      input.policyId,
      input.policyName,
      input.treasuryWalletId,
      input.amount,
      input.spent,
      input.reserved || 0,
      input.kycLocked || 0,
      input.remaining,
      input.expiresAt,
      `hash-${seq}`,
      past,
      past
    );
  };

  return { db, addAllocation };
}

function walletBalance(db: Database.Database, id: string): number {
  return Number((db.prepare('SELECT balance_inr FROM wallets WHERE id = ?').get(id) as { balance_inr: number }).balance_inr);
}

function accountTotals(db: Database.Database, code: string): { debit: number; credit: number } {
  const row = db.prepare('SELECT debit_total_inr, credit_total_inr FROM accounts WHERE code = ?').get(code) as {
    debit_total_inr: number;
    credit_total_inr: number;
  };
  return { debit: row.debit_total_inr, credit: row.credit_total_inr };
}

test('expired allocation refunds only its unused amount to its original Treasury exactly once', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-food',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 10000,
    spent: 3500,
    remaining: 6500,
    expiresAt: past,
  });

  const result = processAllocationRefund(db, 'alloc-food');
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.refundAmountInr, 6500);
  assert.equal(walletBalance(db, 'wal-t1'), 6500);
  assert.equal(walletBalance(db, 'wal-t2'), 0);
  assert.equal(walletBalance(db, 'wal-e1'), 3500);
  const alloc = db.prepare('SELECT * FROM allocations WHERE id = ?').get('alloc-food') as any;
  assert.equal(alloc.remaining_inr, 0);
  assert.equal(alloc.refunded_inr, 6500);
  assert.equal(alloc.status, 'expired_refunded');
  const txn = db.prepare("SELECT * FROM transactions WHERE type = 'clawback'").all() as any[];
  assert.equal(txn.length, 1);
  const lines = db.prepare('SELECT * FROM transaction_ledger_lines WHERE transaction_id = ?').all(txn[0].id) as any[];
  const debit = lines.reduce((s, l) => s + l.debit_inr, 0);
  const credit = lines.reduce((s, l) => s + l.credit_inr, 0);
  assert.equal(debit, 6500);
  assert.equal(credit, 6500);
  assert.deepEqual(accountTotals(db, '1101'), { debit: 6500, credit: 0 });
  assert.deepEqual(accountTotals(db, '1102'), { debit: 0, credit: 6500 });

  const second = processAllocationRefund(db, 'alloc-food');
  assert.equal(second.alreadyProcessed, true);
  assert.equal(walletBalance(db, 'wal-t1'), 6500);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM transactions').get() as { c: number }).c, 1);
});

test('untouched allocation returns its entire amount', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-untouched',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 5000,
    spent: 0,
    remaining: 5000,
    expiresAt: past,
  });
  const result = processAllocationRefund(db, 'alloc-untouched');
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.refundAmountInr, 5000);
  assert.equal(walletBalance(db, 'wal-t1'), 5000);
});

test('frozen Treasury fails safely, then retries without duplicate credit', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-frozen',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 9000,
    spent: 3000,
    remaining: 6000,
    expiresAt: past,
  });
  db.prepare('UPDATE wallets SET frozen = 1 WHERE id = ?').run('wal-t1');
  const failed = processAllocationRefund(db, 'alloc-frozen');
  assert.equal(failed.status, 'RETRY_REQUIRED');
  assert.equal(walletBalance(db, 'wal-t1'), 0);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM transactions').get() as { c: number }).c, 0);

  db.prepare('UPDATE wallets SET frozen = 0 WHERE id = ?').run('wal-t1');
  const retried = retryRefund(
    db,
    (db.prepare('SELECT id FROM allocation_refunds WHERE allocation_id = ?').get('alloc-frozen') as { id: string }).id,
    { id: 'F-1', name: 'Finance One' }
  );
  assert.equal(retried.status, 'COMPLETED');
  assert.equal(walletBalance(db, 'wal-t1'), 6000);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM transactions').get() as { c: number }).c, 1);
});

test('zero remaining balance completes with ZERO_BALANCE and no monetary movement', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-zero',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 5000,
    spent: 5000,
    remaining: 0,
    expiresAt: past,
  });
  const result = processAllocationRefund(db, 'alloc-zero');
  assert.equal(result.status, 'ZERO_BALANCE');
  assert.equal(walletBalance(db, 'wal-t1'), 0);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM transactions').get() as { c: number }).c, 0);
  assert.equal((db.prepare('SELECT status FROM allocation_refunds WHERE allocation_id = ?').get('alloc-zero') as any).status, 'ZERO_BALANCE');
});

test('reserved pending payment prevents premature refund', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-reserved',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 10000,
    spent: 3500,
    reserved: 1000,
    remaining: 6500,
    expiresAt: past,
  });
  const result = processAllocationRefund(db, 'alloc-reserved');
  assert.equal(result.status, 'WAITING_FOR_PENDING_TRANSACTIONS');
  assert.equal(walletBalance(db, 'wal-t1'), 0);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM transactions').get() as { c: number }).c, 0);
});

test('extended expiry prevents premature refund', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-extended',
    policyId: 'pol-travel',
    policyName: 'Travel Policy',
    treasuryWalletId: 'wal-t1',
    amount: 10000,
    spent: 0,
    remaining: 10000,
    expiresAt: future,
  });
  const result = processAllocationRefund(db, 'alloc-extended');
  assert.equal(result.status, 'PENDING');
  assert.match(result.message || '', /extended/i);
  assert.equal(walletBalance(db, 'wal-t1'), 0);
});

test('unknown original Treasury wallet is flagged for reconciliation, never guessed', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-unknown',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: null,
    amount: 10000,
    spent: 0,
    remaining: 10000,
    expiresAt: past,
  });
  const result = processAllocationRefund(db, 'alloc-unknown');
  assert.equal(result.status, 'RECONCILIATION_REQUIRED');
  assert.equal(walletBalance(db, 'wal-t1'), 0);
  assert.equal(walletBalance(db, 'wal-t2'), 0);
});

test('only the expired policy allocation is refunded; other policies stay untouched', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-food',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 10000,
    spent: 6500,
    remaining: 3500,
    expiresAt: past,
  });
  addAllocation({
    id: 'alloc-travel',
    policyId: 'pol-travel',
    policyName: 'Travel Policy',
    treasuryWalletId: 'wal-t1',
    amount: 15000,
    spent: 5000,
    remaining: 10000,
    expiresAt: future,
  });
  processAllocationRefund(db, 'alloc-food');
  assert.equal(walletBalance(db, 'wal-t1'), 3500);
  const travel = db.prepare('SELECT * FROM allocations WHERE id = ?').get('alloc-travel') as any;
  assert.equal(travel.remaining_inr, 10000);
  assert.equal(travel.refunded_inr, 0);
});

test('manual clawback uses the same refund service and posts a balanced journal', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-manual',
    policyId: 'pol-travel',
    policyName: 'Travel Policy',
    treasuryWalletId: 'wal-t2',
    amount: 8000,
    spent: 2000,
    remaining: 6000,
    expiresAt: future,
  });
  const result = processAllocationRefund(db, 'alloc-manual', {
    manual: true,
    actor: { id: 'F-1', name: 'Finance One' },
  });
  assert.equal(result.status, 'COMPLETED');
  assert.equal(walletBalance(db, 'wal-t2'), 6000);
  const lines = db.prepare('SELECT debit_inr, credit_inr FROM transaction_ledger_lines').all() as any[];
  assert.equal(lines.reduce((s, l) => s + l.debit_inr, 0), 6000);
  assert.equal(lines.reduce((s, l) => s + l.credit_inr, 0), 6000);
});

test('expiry sweep processes two expired policies independently', () => {
  const { db, addAllocation } = createFixture();
  addAllocation({
    id: 'alloc-food',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 10000,
    spent: 6000,
    remaining: 4000,
    expiresAt: past,
  });
  addAllocation({
    id: 'alloc-travel',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t2',
    amount: 5000,
    spent: 1000,
    remaining: 4000,
    expiresAt: past,
  });
  const sweep = runExpirySweep(db);
  assert.equal(sweep.completed, 2);
  assert.equal(walletBalance(db, 'wal-t1'), 4000);
  assert.equal(walletBalance(db, 'wal-t2'), 4000);
});

test('expiry refund separates KYC-held funds (1150) from wallet funds (1102)', () => {
  const { db, addAllocation } = createFixture();
  db.prepare('UPDATE wallets SET balance_inr = 4000, balance_paise = 400000 WHERE id = ?').run('wal-e1');
  addAllocation({
    id: 'alloc-kyc-held',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 10000,
    spent: 0,
    kycLocked: 6000,
    remaining: 10000,
    expiresAt: past,
  });
  const result = processAllocationRefund(db, 'alloc-kyc-held');
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.refundAmountInr, 10000);
  assert.equal(walletBalance(db, 'wal-t1'), 10000);
  assert.equal(walletBalance(db, 'wal-e1'), 0);
  const lines = db
    .prepare('SELECT account_code, debit_inr, credit_inr FROM transaction_ledger_lines ORDER BY account_code')
    .all() as any[];
  assert.equal(lines.find((l) => l.account_code === '1101')?.debit_inr, 10000);
  assert.equal(lines.find((l) => l.account_code === '1102')?.credit_inr, 4000);
  assert.equal(lines.find((l) => l.account_code === '1150')?.credit_inr, 6000);
  assert.equal((db.prepare('SELECT kyc_locked_inr FROM allocations WHERE id = ?').get('alloc-kyc-held') as any).kyc_locked_inr, 0);
});

test('end-to-end: allocate 20k, spend 12k, reject restricted attempt, refund 8k, final Treasury 88k', () => {
  const { db, addAllocation } = createFixture();
  // Represents Treasury after the ₹20,000 allocation was issued: ₹1,00,000 - ₹20,000.
  db.prepare('UPDATE wallets SET balance_inr = 80000, balance_paise = 8000000 WHERE id = ?').run('wal-t1');
  db.prepare('UPDATE wallets SET balance_inr = 20000, balance_paise = 2000000 WHERE id = ?').run('wal-e1');
  addAllocation({
    id: 'alloc-e2e',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    treasuryWalletId: 'wal-t1',
    amount: 20000,
    spent: 12000,
    remaining: 8000,
    expiresAt: past,
  });

  // Restricted pharmacy attempt is rejected by the rule engine without touching balances.
  const beforeRestricted = {
    treasury: walletBalance(db, 'wal-t1'),
    employee: walletBalance(db, 'wal-e1'),
    remaining: (db.prepare('SELECT remaining_inr FROM allocations WHERE id = ?').get('alloc-e2e') as any).remaining_inr,
  };
  const restricted = evaluatePaymentRules({
    policy: {
      id: 'pol-food',
      orgId: 'org-test',
      name: 'Food Policy',
      description: '',
      budgetInr: 50000,
      spentInr: 0,
      status: 'active',
      suspended: false,
      rules: JSON.parse((db.prepare('SELECT rules_json FROM policies WHERE id = ?').get('pol-food') as any).rules_json),
      rulesHash: 'hash-food',
      version: 1,
      versions: [],
      createdBy: 'A-1',
      createdByName: 'Admin One',
      approvalHistory: [],
      createdAt: past,
      updatedAt: past,
    },
    allocation: {
      id: 'alloc-e2e',
      orgId: 'org-test',
      policyId: 'pol-food',
      policyName: 'Food Policy',
      walletId: 'wal-e1',
      treasuryWalletId: 'wal-t1',
      assigneeId: 'E-1',
      assigneeName: 'Employee One',
      amountInr: 20000,
      spentInr: 12000,
      reservedInr: 0,
      refundedInr: 0,
      remainingInr: 8000,
      expiresAt: past,
      autoRefundScheduled: true,
      rulesHash: 'hash-food',
      status: 'active',
    },
    actor: {
      id: 'E-1',
      orgId: 'org-test',
      name: 'Employee One',
      email: 'employee1@test.in',
      role: 'employee',
      department: 'Engineering',
      kycStatus: 'verified',
      status: 'active',
      avatarInitials: 'TT',
      lastActiveAt: past,
      twoFactorEnabled: false,
    },
    merchantName: 'Pharmacy',
    mcc: '5912',
    location: 'Mumbai',
    amountInr: 500,
  });
  assert.equal(restricted.decision, 'declined');
  assert.deepEqual(
    {
      treasury: walletBalance(db, 'wal-t1'),
      employee: walletBalance(db, 'wal-e1'),
      remaining: (db.prepare('SELECT remaining_inr FROM allocations WHERE id = ?').get('alloc-e2e') as any).remaining_inr,
    },
    beforeRestricted
  );

  const refund = processAllocationRefund(db, 'alloc-e2e');
  assert.equal(refund.status, 'COMPLETED');
  assert.equal(refund.refundAmountInr, 8000);
  assert.equal(walletBalance(db, 'wal-t1'), 88000);
  assert.equal(walletBalance(db, 'wal-e1'), 12000);
  assert.equal((db.prepare('SELECT remaining_inr FROM allocations WHERE id = ?').get('alloc-e2e') as any).remaining_inr, 0);

  const sweepAgain = runExpirySweep(db);
  assert.equal(sweepAgain.completed, 0);
  assert.equal(walletBalance(db, 'wal-t1'), 88000);
});

test('payment rules reject expired allocation and inactive policy', () => {
  const { db } = createFixture();
  const policy = db.prepare('SELECT * FROM policies WHERE id = ?').get('pol-food') as any;
  const rules = JSON.parse(policy.rules_json);
  const actor: User = {
    id: 'E-1',
    orgId: 'org-test',
    name: 'Employee One',
    email: 'employee1@test.in',
    role: 'employee',
    department: 'Engineering',
    kycStatus: 'verified',
    status: 'active',
    avatarInitials: 'TT',
    lastActiveAt: past,
    twoFactorEnabled: false,
  };
  const allocation: Allocation = {
    id: 'alloc-food',
    orgId: 'org-test',
    policyId: 'pol-food',
    policyName: 'Food Policy',
    walletId: 'wal-e1',
    assigneeId: 'E-1',
    assigneeName: 'Employee One',
    amountInr: 10000,
    spentInr: 3500,
    reservedInr: 0,
    refundedInr: 0,
    remainingInr: 6500,
    expiresAt: past,
    autoRefundScheduled: true,
    rulesHash: 'hash-food',
    status: 'active',
  };
  const mappedPolicy: Policy = {
    id: 'pol-food',
    orgId: 'org-test',
    name: 'Food Policy',
    description: '',
    budgetInr: 50000,
    spentInr: 0,
    status: 'active',
    suspended: false,
    rules,
    rulesHash: 'hash-food',
    version: 1,
    versions: [],
    createdBy: 'A-1',
    createdByName: 'Admin One',
    approvalHistory: [],
    createdAt: past,
    updatedAt: past,
  };
  const expired = evaluatePaymentRules({
    policy: mappedPolicy,
    allocation,
    actor,
    merchantName: 'Merchant',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(expired.decision, 'declined');
  assert.equal(expired.reasonCode, 'WHEN_EXPIRED');

  const inactive = evaluatePaymentRules({
    policy: { ...mappedPolicy, status: 'suspended' },
    allocation: { ...allocation, expiresAt: future },
    actor,
    merchantName: 'Merchant',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(inactive.decision, 'declined');
  assert.equal(inactive.reasonCode, 'WHEN_EXPIRED');
});

test('existing valid payment still passes all four rules', () => {
  const { db } = createFixture();
  const policy = db.prepare('SELECT * FROM policies WHERE id = ?').get('pol-travel') as any;
  const rules = JSON.parse(policy.rules_json);
  const actor: User = {
    id: 'E-1',
    orgId: 'org-test',
    name: 'Employee One',
    email: 'employee1@test.in',
    role: 'employee',
    department: 'Engineering',
    kycStatus: 'verified',
    status: 'active',
    avatarInitials: 'TT',
    lastActiveAt: past,
    twoFactorEnabled: false,
  };
  const result = evaluatePaymentRules({
    policy: {
      id: 'pol-travel',
      orgId: 'org-test',
      name: 'Travel Policy',
      description: '',
      budgetInr: 50000,
      spentInr: 0,
      status: 'active',
      suspended: false,
      rules,
      rulesHash: 'hash-travel',
      version: 1,
      versions: [],
      createdBy: 'A-1',
      createdByName: 'Admin One',
      approvalHistory: [],
      createdAt: past,
      updatedAt: past,
    },
    allocation: {
      id: 'alloc-travel',
      orgId: 'org-test',
      policyId: 'pol-travel',
      policyName: 'Travel Policy',
      walletId: 'wal-e1',
      assigneeId: 'E-1',
      assigneeName: 'Employee One',
      amountInr: 10000,
      spentInr: 0,
      reservedInr: 0,
      refundedInr: 0,
      remainingInr: 10000,
      expiresAt: future,
      autoRefundScheduled: true,
      rulesHash: 'hash-travel',
      status: 'active',
    },
    actor,
    merchantName: 'Merchant',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(result.decision, 'passed');
  assert.equal(result.reasonCode, 'NONE');
});
