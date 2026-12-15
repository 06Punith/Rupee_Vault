import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import {
  ensureOrgEmployeeWallets,
  getWallets,
  provisionOrgTreasuryWallets,
} from '../db/repository.js';
import { evaluatePaymentRules } from '../utils/rulesEngine.js';
import type { Allocation, Policy, User } from '../types.js';
import { hashPassword } from '../utils/crypto.js';

const past = new Date(Date.now() - 86400000).toISOString();
const future = new Date(Date.now() + 86400000 * 30).toISOString();

function setup() {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare(
    `INSERT INTO plans (id, name, monthly_price_inr, annual_price_inr, max_users, per_txn_fee_inr, features_json)
     VALUES ('plan-k', 'K', 0, 0, 10, 0, '[]')`
  ).run();
  db.prepare(
    `INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
     VALUES ('org-new', 'New Org', 'Tech', '27NEW00000A1Z5', 'Mumbai', 'plan-k', 1, 10, 0, 'ACTIVE')`
  ).run();
  db.prepare(
    `INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials,
       two_factor_enabled, created_at, last_active_at, password_hash)
     VALUES ('A-1', 'org-new', 'Admin', 'admin@new.in', 'org_admin', 'Controls', 'verified', 'active', 'AD', 0, ?, ?, 'x')`
  ).run(past, past);
  return db;
}

test('new organisation starts with no ORG_POOL or ESCROW_POOL wallet', () => {
  const db = setup();
  const wallets = getWallets(db, 'org-new');
  assert.equal(wallets.filter((w) => w.walletType === 'ORG_POOL').length, 0);
  assert.equal(wallets.filter((w) => w.walletType === 'ESCROW_POOL').length, 0);
});

test('KYB wallet provisioning creates PIN-protected Treasury and Escrow wallets at zero', () => {
  const db = setup();
  const result = provisionOrgTreasuryWallets(db, {
    orgId: 'org-new',
    orgName: 'New Org',
    pinHash: hashPassword('4821'),
  });
  assert.equal(result.treasury.walletType, 'ORG_POOL');
  assert.equal(result.treasury.balanceInr, 0);
  assert.equal(result.treasury.pinSet, true);
  assert.equal(result.escrow.walletType, 'ESCROW_POOL');
  assert.equal(result.escrow.balanceInr, 0);
  const row = db.prepare("SELECT pin_hash FROM wallets WHERE id = ?").get(result.treasury.id) as { pin_hash: string };
  assert.ok(row.pin_hash.includes(':'));
});

test('employee with pending KYC gets no wallet until KYC is verified', () => {
  const db = setup();
  db.prepare(
    `INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials,
       two_factor_enabled, created_at, last_active_at, password_hash)
     VALUES ('E-1', 'org-new', 'Employee', 'e1@new.in', 'employee', 'Ops', 'pending', 'active', 'E1', 0, ?, ?, 'x')`
  ).run(past, past);

  ensureOrgEmployeeWallets(db, 'org-new');
  assert.equal(
    (db.prepare("SELECT COUNT(*) c FROM wallets WHERE owner_type = 'employee' AND owner_id = 'E-1'").get() as { c: number }).c,
    0
  );

  db.prepare("UPDATE users SET kyc_status = 'verified' WHERE id = 'E-1'").run();
  ensureOrgEmployeeWallets(db, 'org-new');
  assert.equal(
    (db.prepare("SELECT COUNT(*) c FROM wallets WHERE owner_type = 'employee' AND owner_id = 'E-1'").get() as { c: number }).c,
    1
  );
});

test('spending is blocked by WHO before KYC and passes after KYC', () => {
  const db = setup();
  const rules = {
    who: { userIds: ['E-1'], vendorIds: [], requireKyc: true },
    where: { allowedMccs: ['4511'], merchantAllowlist: [], allowedLocations: ['Mumbai'] },
    when: { startDate: past, endDate: future, preset: 'custom' as const },
    trigger: { type: 'none' as const, requiresProof: false },
    onExpiry: 'refund_to_treasury' as const,
  };
  const policy: Policy = {
    id: 'pol-1',
    orgId: 'org-new',
    name: 'Policy',
    description: '',
    budgetInr: 10000,
    spentInr: 0,
    status: 'active',
    suspended: false,
    rules,
    rulesHash: 'h',
    version: 1,
    versions: [],
    createdBy: 'A-1',
    createdByName: 'Admin',
    approvalHistory: [],
    createdAt: past,
    updatedAt: past,
  };
  const allocation: Allocation = {
    id: 'alloc-1',
    orgId: 'org-new',
    policyId: 'pol-1',
    policyName: 'Policy',
    walletId: 'wal-e',
    assigneeId: 'E-1',
    assigneeName: 'Employee',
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
  const pendingActor: User = {
    id: 'E-1',
    orgId: 'org-new',
    name: 'Employee',
    email: 'e1@new.in',
    role: 'employee',
    department: 'Ops',
    kycStatus: 'pending',
    status: 'active',
    avatarInitials: 'E1',
    lastActiveAt: past,
    twoFactorEnabled: false,
  };
  const blocked = evaluatePaymentRules({
    policy,
    allocation,
    actor: pendingActor,
    merchantName: 'Merchant',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(blocked.decision, 'declined');
  assert.equal(blocked.reasonCode, 'WHO_UNAUTHORIZED');

  const unlocked = evaluatePaymentRules({
    policy,
    allocation,
    actor: { ...pendingActor, kycStatus: 'verified' },
    merchantName: 'Merchant',
    mcc: '4511',
    location: 'Mumbai',
    amountInr: 100,
  });
  assert.equal(unlocked.decision, 'passed');
});
