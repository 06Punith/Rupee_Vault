import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import type { User } from '../types.js';
import {
  approveEscrowRefund,
  cancelEscrowAgreement,
  createDispute,
  createEscrowAgreement,
  decideReleaseRequest,
  executeEscrowRefund,
  executeReleaseRequest,
  fundEscrow,
  requestEscrowRefund,
  requestMilestoneRelease,
  resolveDispute,
  submitEscrowAgreement,
  updateEscrowAgreement,
  vendorRespondToAgreement,
} from './escrowService.js';

const past = new Date(Date.now() - 86400000).toISOString();

function makeUser(overrides: Partial<User> & Pick<User, 'id' | 'name' | 'role'>): User {
  return {
    orgId: 'org-esc',
    email: `${overrides.id.toLowerCase()}@test.in`,
    department: 'Finance',
    kycStatus: 'verified',
    status: 'active',
    avatarInitials: overrides.id.slice(0, 2).toUpperCase(),
    lastActiveAt: past,
    twoFactorEnabled: false,
    ...overrides,
  };
}

function setup() {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare(
    `INSERT INTO plans (id, name, monthly_price_inr, annual_price_inr, max_users, per_txn_fee_inr, features_json)
     VALUES ('plan-esc', 'Escrow Test', 0, 0, 20, 0, '[]')`
  ).run();
  db.prepare(
    `INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
     VALUES ('org-esc', 'Escrow Test Org', 'Tech', '27ESC00000A1Z5', 'Mumbai', 'plan-esc', 4, 20, 0, 'active')`
  ).run();
  const insertUser = db.prepare(
    `INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials,
       two_factor_enabled, created_at, last_active_at, vendor_id, password_hash)
     VALUES (?, 'org-esc', ?, ?, ?, 'Finance', 'verified', 'active', 'XX', 0, ?, ?, ?, 'x')`
  );
  insertUser.run('VU-1', 'Vendor User', 'vendor@test.in', 'vendor', past, past, 'ven-1');
  insertUser.run('F-1', 'Finance One', 'f1@test.in', 'finance', past, past, null);
  insertUser.run('F-2', 'Finance Two', 'f2@test.in', 'finance', past, past, null);
  insertUser.run('A-1', 'Org Admin', 'a1@test.in', 'org_admin', past, past, null);

  db.prepare(
    `INSERT INTO vendors (id, org_id, name, gstin, pan, bank_account, ifsc, kyc_status, total_received_inr)
     VALUES ('ven-1', 'org-esc', 'Acme Vendor', '27VEND0000A1Z5', 'ABCDE1234F', '1234567890', 'HDFC0000001', 'verified', 0)`
  ).run();
  db.prepare(
    `INSERT INTO wallets (id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise,
       wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref)
     VALUES ('wal-t', 'org-esc', 'treasury', 'org-esc', 'Master Treasury', 'e₹-W', 100000, 10000000,
       'ORG_POOL', NULL, 'e₹-W', '{}', ?, 0, 'TREASURY-1')`
  ).run(past);
  db.prepare(
    `INSERT INTO accounts (code, name, type, debit_total_inr, credit_total_inr)
     VALUES ('1101', 'Master Treasury', 'Asset', 0, 0),
            ('1103', 'Escrow Vault', 'Asset', 0, 0),
            ('5204', 'Vendor Services Expense', 'Expense', 0, 0)`
  ).run();

  return {
    db,
    vendorUser: makeUser({ id: 'VU-1', name: 'Vendor User', role: 'vendor', vendorId: 'ven-1' }),
    finance1: makeUser({ id: 'F-1', name: 'Finance One', role: 'finance' }),
    finance2: makeUser({ id: 'F-2', name: 'Finance Two', role: 'finance' }),
    admin: makeUser({ id: 'A-1', name: 'Org Admin', role: 'org_admin' }),
  };
}

function walletBalance(db: Database.Database, id: string): number {
  return Number((db.prepare('SELECT balance_inr FROM wallets WHERE id = ?').get(id) as { balance_inr: number }).balance_inr);
}

function assertBalanced(db: Database.Database) {
  const rows = db
    .prepare(
      `SELECT transaction_id, COALESCE(SUM(debit_inr),0) AS d, COALESCE(SUM(credit_inr),0) AS c
       FROM transaction_ledger_lines GROUP BY transaction_id`
    )
    .all() as any[];
  assert.ok(rows.length > 0);
  for (const r of rows) assert.ok(Math.abs(r.d - r.c) < 0.005, `unbalanced ${r.transaction_id}: ${r.d} vs ${r.c}`);
}

test('draft escrow can be edited, submitted and cancelled before funding', () => {
  const { db, admin } = setup();
  const draft = createEscrowAgreement(
    db,
    {
      title: 'Draft Agreement',
      vendorId: 'ven-1',
      draft: true,
      milestones: [{ title: 'Phase 1', amountInr: 10000 }],
    },
    admin
  );
  assert.equal(draft.lifecycleStatus, 'DRAFT');
  const updated = updateEscrowAgreement(db, draft.id, admin, {
    title: 'Draft Agreement Revised',
    milestones: [
      { title: 'Phase 1', amountInr: 6000 },
      { title: 'Phase 2', amountInr: 4000 },
    ],
  });
  assert.equal(updated.title, 'Draft Agreement Revised');
  assert.equal(updated.milestones.length, 2);
  assert.equal(updated.totalAmountInr, 10000);
  const submitted = submitEscrowAgreement(db, draft.id, admin);
  assert.equal(submitted.lifecycleStatus, 'PENDING_VENDOR_ACCEPTANCE');
  const cancelled = cancelEscrowAgreement(db, draft.id, admin, 'Superseded by new vendor quote');
  assert.equal(cancelled.lifecycleStatus, 'CANCELLED');
});

test('escrow agreement lifecycle: acceptance, funding, maker-checker release, dispute and refund', () => {
  const { db, vendorUser, finance1, finance2, admin } = setup();
  const escrow = createEscrowAgreement(
    db,
    {
      title: 'Enterprise Software Delivery',
      description: 'Three milestone delivery',
      vendorId: 'ven-1',
      startDate: past,
      completionDate: new Date(Date.now() + 30 * 86400000).toISOString(),
      milestones: [
        { title: 'Initiation', amountInr: 30000 },
        { title: 'Development', amountInr: 40000 },
        { title: 'Final Delivery', amountInr: 30000 },
      ],
    },
    admin
  );
  assert.equal(escrow.lifecycleStatus, 'PENDING_VENDOR_ACCEPTANCE');
  assert.equal(walletBalance(db, 'wal-t'), 100000);

  const accepted = vendorRespondToAgreement(db, escrow.id, vendorUser, true);
  assert.equal(accepted.lifecycleStatus, 'AWAITING_DEPOSIT');

  const funded = fundEscrow(db, escrow.id, finance1, { mode: 'SIMULATED' });
  assert.equal(funded.escrow.lifecycleStatus, 'FUNDED');
  assert.equal(walletBalance(db, 'wal-t'), 0);
  const escrowWalletId = (db.prepare("SELECT id FROM wallets WHERE owner_type = 'escrow'").get() as { id: string }).id;
  assert.equal(walletBalance(db, escrowWalletId), 100000);

  const milestones = db.prepare('SELECT * FROM escrow_milestones ORDER BY sort_order').all() as any[];
  db.prepare("UPDATE escrow_milestones SET status = 'submitted' WHERE id = ?").run(milestones[0].id);
  const request1 = requestMilestoneRelease(db, milestones[0].id, vendorUser);
  assert.equal(request1.status, 'PENDING_APPROVAL');
  decideReleaseRequest(db, request1.id, finance2, 'APPROVED');
  const released1 = executeReleaseRequest(db, request1.id, finance2);
  assert.equal(released1.releasedInr, 30000);
  assert.equal(walletBalance(db, escrowWalletId), 70000);
  const vendorWalletId = (db.prepare("SELECT id FROM wallets WHERE owner_type = 'vendor'").get() as { id: string }).id;
  assert.equal(walletBalance(db, vendorWalletId), 30000);
  assertBalanced(db);

  db.prepare("UPDATE escrow_milestones SET status = 'submitted' WHERE id = ?").run(milestones[1].id);
  const makerRequest = requestMilestoneRelease(db, milestones[1].id, finance1);
  assert.throws(() => decideReleaseRequest(db, makerRequest.id, finance1, 'APPROVED'), /Maker-checker/);
  decideReleaseRequest(db, makerRequest.id, finance2, 'REJECTED', 'Need clearer evidence');

  createDispute(db, escrow.id, vendorUser, { category: 'DELIVERY', description: 'Deliverable disputed' });
  assert.throws(() => requestMilestoneRelease(db, milestones[1].id, vendorUser), /dispute/i);
  resolveDispute(db, (db.prepare('SELECT id FROM escrow_disputes LIMIT 1').get() as any).id, finance1, {
    resolution: 'Vendor to resubmit evidence',
    reason: 'Both parties agreed',
    nextStatus: 'PARTIALLY_RELEASED',
  });

  const request2 = requestMilestoneRelease(db, milestones[1].id, vendorUser);
  decideReleaseRequest(db, request2.id, finance2, 'APPROVED');
  const released2 = executeReleaseRequest(db, request2.id, finance2);
  assert.equal(released2.releasedInr, 40000);
  assert.equal(walletBalance(db, escrowWalletId), 30000);
  assert.equal(walletBalance(db, vendorWalletId), 70000);

  const refund = requestEscrowRefund(db, escrow.id, finance1, 30000, 'Unused escrow balance');
  assert.equal(refund.status, 'PENDING_APPROVAL');
  assert.throws(() => approveEscrowRefund(db, refund.id, finance1), /Maker-checker/);
  approveEscrowRefund(db, refund.id, finance2);
  const refunded = executeEscrowRefund(db, refund.id, finance1);
  assert.equal(refunded.refundedInr, 30000);
  assert.equal(walletBalance(db, 'wal-t'), 30000);
  assert.equal(walletBalance(db, escrowWalletId), 0);
  assert.equal(walletBalance(db, vendorWalletId), 70000);
  assertBalanced(db);

  const escrowAfter = db.prepare('SELECT lifecycle_status, locked_amount_inr, refunded_amount_inr FROM escrows WHERE id = ?').get(escrow.id) as any;
  assert.equal(escrowAfter.lifecycle_status, 'REFUNDED');
  assert.equal(escrowAfter.locked_amount_inr, 0);
  assert.equal(escrowAfter.refunded_amount_inr, 30000);
});
