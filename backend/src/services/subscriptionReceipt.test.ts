import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import {
  createSubscriptionReceiptForOrder,
  getReceiptById,
  getReceiptPdf,
  listReceiptsForOrg,
} from './subscriptionReceiptService.js';

const now = new Date().toISOString();

function setup() {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare("INSERT INTO platform_settings (key, value) VALUES ('defaultEscrowGstRate', '0.18')").run();
  db.prepare(
    `INSERT INTO plans (id, name, monthly_price_inr, annual_price_inr, max_users, per_txn_fee_inr, features_json)
     VALUES ('plan-growth', 'Growth', 1000, 10000, 100, 1.5, '[]')`
  ).run();
  db.prepare(
    `INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
     VALUES ('org-r', 'Receipt Org', 'Tech', '27REC00000A1Z5', 'Mumbai', 'plan-growth', 1, 100, 1000, 'ACTIVE')`
  ).run();
  db.prepare(
    `INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials,
       two_factor_enabled, created_at, last_active_at, password_hash)
     VALUES ('U-1', 'org-r', 'Org Admin', 'billing@receiptorg.in', 'org_admin', 'Finance', 'verified', 'active', 'OA', 1, ?, ?, 'x')`
  ).run(now, now);
  return db;
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'onb-1',
    org_id: 'org-r',
    plan_id: 'plan-growth',
    billing_cycle: 'monthly',
    amount_paise: 118000,
    razorpay_order_id: 'order_test_123',
    admin_email: 'billing@receiptorg.in',
    ...overrides,
  };
}

test('successful subscription payment generates one receipt with a PDF and correct tax totals', async () => {
  const db = setup();
  const receipt = await createSubscriptionReceiptForOrder(db, {
    orderRow: order(),
    paymentId: 'pay_test_123',
    paymentMethod: 'card',
    skipEmail: true,
  });
  assert.match(receipt.receiptNumber, /^RVSUB-/);
  assert.equal(receipt.totalAmountInr, 1180);
  assert.equal(receipt.amountInr, 1000);
  assert.equal(receipt.taxAmountInr, 180);
  assert.equal(receipt.razorpayPaymentId, 'pay_test_123');
  assert.equal(receipt.planName, 'Growth');
  assert.equal(receipt.paymentStatus, 'SUCCESS');
  assert.equal(receipt.hasPdf, true);
  const pdf = getReceiptPdf(db, receipt.id);
  assert.ok(pdf);
  assert.equal(pdf!.buffer.subarray(0, 4).toString(), '%PDF');
});

test('duplicate payment verification returns the existing receipt without a second record', async () => {
  const db = setup();
  const first = await createSubscriptionReceiptForOrder(db, {
    orderRow: order(),
    paymentId: 'pay_dup_1',
    skipEmail: true,
  });
  const second = await createSubscriptionReceiptForOrder(db, {
    orderRow: order(),
    paymentId: 'pay_dup_1',
    skipEmail: true,
  });
  assert.equal(first.id, second.id);
  assert.equal((db.prepare('SELECT COUNT(*) c FROM subscription_receipts').get() as { c: number }).c, 1);
});

test('annual subscription receipt preserves cycle and is listed in billing history', async () => {
  const db = setup();
  const receipt = await createSubscriptionReceiptForOrder(db, {
    orderRow: order({ billing_cycle: 'annual', amount_paise: 1180000, razorpay_order_id: 'order_annual' }),
    paymentId: 'pay_annual_1',
    skipEmail: true,
  });
  assert.equal(receipt.billingCycle, 'annual');
  assert.equal(receipt.totalAmountInr, 11800);
  const history = listReceiptsForOrg(db, 'org-r');
  assert.equal(history.length, 1);
  assert.equal(history[0].id, receipt.id);
  const row = getReceiptById(db, receipt.id);
  assert.ok(row.receipt_pdf_base64);
});
