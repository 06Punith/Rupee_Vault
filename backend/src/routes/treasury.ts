import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  appendAuditLog,
  applyAccountDeltas,
  getAccountNamesMap,
  getOrgById,
  getPlatformSettings,
} from '../db/repository.js';
import { HttpError, resolveAuthContext } from '../middleware/auth.js';
import {
  createRazorpayClient,
  getRazorpayCredentials,
  verifyRazorpaySignature,
} from '../utils/razorpay.js';

export const treasuryRouter = Router();

function findMasterTreasuryWallet(db: ReturnType<typeof getDb>, orgId: string): any {
  return db
    .prepare(
      `SELECT * FROM wallets
       WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')
       ORDER BY CASE WHEN wallet_type = 'ORG_POOL' THEN 0 ELSE 1 END, rowid ASC
       LIMIT 1`
    )
    .get(orgId);
}

function getWalletPaise(wallet: any): number {
  const fromInr = Math.round(Number(wallet.balance_inr || 0) * 100);
  if (typeof wallet.balance_paise === 'number' && wallet.balance_paise === fromInr) {
    return wallet.balance_paise;
  }
  return fromInr;
}

/**
 * POST /api/treasury/topup/create-order
 * Validates amount in INR, converts to paise, creates a Razorpay order,
 * and records a PENDING top-up transaction in SQLite.
 */
treasuryRouter.post('/topup/create-order', async (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    if (!['org_admin', 'finance', 'super_admin'].includes(ctx.user.role)) {
      throw new HttpError(403, 'Only Org Admin or Finance roles can top up Master Treasury.');
    }

    const { amountInRupees, orgId } = (req.body || {}) as {
      amountInRupees?: number;
      orgId?: string;
    };

    const settings = getPlatformSettings(db);
    const minTopupInr = settings.minTopupInr;
    const maxTopupInr = settings.maxTestTopupInr;
    const minTopupPaise = Math.round(minTopupInr * 100);
    const maxTopupPaise = Math.round(maxTopupInr * 100);
    const currencyCode = settings.currencyCode || 'INR';

    if (typeof amountInRupees !== 'number' || !Number.isFinite(amountInRupees) || amountInRupees < minTopupInr) {
      throw new HttpError(400, `amountInRupees must be at least ₹${minTopupInr}.`);
    }

    const amountPaise = Math.round(amountInRupees * 100);
    if (amountPaise < minTopupPaise) {
      throw new HttpError(400, `Top-up amount must be at least ₹${minTopupInr} (${minTopupPaise} paise).`);
    }
    if (maxTopupPaise > 0 && amountPaise > maxTopupPaise) {
      throw new HttpError(
        400,
        `Amount exceeds configured single-order limit of ₹${maxTopupInr.toLocaleString(settings.locale || 'en-IN')}.`
      );
    }

    const targetOrgId = orgId?.trim() || ctx.orgId;
    if (ctx.user.role !== 'super_admin' && targetOrgId !== ctx.orgId) {
      throw new HttpError(403, 'Cannot initiate a treasury top-up for another organisation.');
    }

    const org = getOrgById(db, targetOrgId);
    if (!org) {
      throw new HttpError(404, 'Organisation not found.');
    }
    if (org.kybStatus !== 'verified') {
      throw new HttpError(409, 'Complete organisation KYB, bank account and Treasury wallet setup before topping up.');
    }

    const wallet = findMasterTreasuryWallet(db, targetOrgId);
    if (!wallet) {
      throw new HttpError(404, 'Master Treasury wallet (ORG_POOL) not found for this organisation.');
    }

    const { client: razorpay, keyId } = createRazorpayClient();
    const receipt = `topup_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: currencyCode,
      receipt,
      notes: {
        orgId: targetOrgId,
        walletId: wallet.id,
        actorId: ctx.user.id,
        purpose: 'TREASURY_TOPUP',
      },
    });

    const topupId = `topup-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO treasury_topups (
        id, org_id, wallet_id, actor_id, actor_name,
        razorpay_order_id, amount_paise, currency, status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
    `).run(topupId, targetOrgId, wallet.id, ctx.user.id, ctx.user.name, order.id, amountPaise, currencyCode, now);

    res.status(201).json({
      orderId: order.id,
      amount: amountPaise,
      currency: order.currency || currencyCode,
      keyId,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/treasury/topup/verify
 * Verifies Razorpay HMAC-SHA256 signature and atomically credits ORG_POOL
 * and writes a balanced TREASURY_TOPUP entry to the Day Book and Ledger.
 */
treasuryRouter.post('/topup/verify', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    if (!['org_admin', 'finance', 'super_admin'].includes(ctx.user.role)) {
      throw new HttpError(403, 'Only Org Admin or Finance roles can verify treasury top-ups.');
    }

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orgId,
      amountPaise,
    } = (req.body || {}) as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      orgId?: string;
      amountPaise?: number;
    };

    if (!razorpay_order_id?.trim() || !razorpay_payment_id?.trim() || !razorpay_signature?.trim()) {
      throw new HttpError(400, 'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.');
    }

    const orderId = razorpay_order_id.trim();
    const paymentId = razorpay_payment_id.trim();
    const signature = razorpay_signature.trim();

    const topupRow = db
      .prepare('SELECT * FROM treasury_topups WHERE razorpay_order_id = ?')
      .get(orderId) as any;
    if (!topupRow) {
      throw new HttpError(404, 'Treasury top-up order not found.');
    }

    if (ctx.user.role !== 'super_admin' && topupRow.org_id !== ctx.orgId) {
      throw new HttpError(403, 'Cannot verify a treasury top-up belonging to another organisation.');
    }
    const topupOrg = getOrgById(db, topupRow.org_id);
    if (!topupOrg || topupOrg.kybStatus !== 'verified') {
      throw new HttpError(409, 'Organisation KYB and Treasury wallet setup must be completed before this top-up can be verified.');
    }
    if (orgId?.trim() && orgId.trim() !== topupRow.org_id) {
      throw new HttpError(400, 'orgId does not match the top-up order.');
    }

    const { keySecret } = getRazorpayCredentials();
    if (!verifyRazorpaySignature({ orderId, paymentId, signature, keySecret })) {
      if (topupRow.status === 'PENDING') {
        db.prepare("UPDATE treasury_topups SET status = 'FAILED' WHERE id = ?").run(topupRow.id);
      }
      throw new HttpError(400, 'Invalid Razorpay payment signature.');
    }

    if (typeof amountPaise === 'number' && Number.isFinite(amountPaise) && amountPaise !== topupRow.amount_paise) {
      throw new HttpError(400, 'Payment amount mismatch against server order.');
    }

    const result = db.transaction(() => {
      // Idempotency check by paymentId or already-CAPTURED order
      const alreadyCaptured = db
        .prepare("SELECT * FROM treasury_topups WHERE (razorpay_payment_id = ? OR id = ?) AND status = 'CAPTURED' LIMIT 1")
        .get(paymentId, topupRow.id) as any;

      if (alreadyCaptured) {
        const wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(alreadyCaptured.wallet_id) as any;
        return {
          success: true,
          newBalancePaise: wallet ? getWalletPaise(wallet) : 0,
        };
      }

      const wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(topupRow.wallet_id) as any;
      if (!wallet) {
        throw new HttpError(404, 'Master Treasury wallet (ORG_POOL) not found.');
      }

      const creditPaise = Number(topupRow.amount_paise);
      const creditInr = Number((creditPaise / 100).toFixed(2));
      const currentPaise = getWalletPaise(wallet);
      const newBalancePaise = currentPaise + creditPaise;
      const newBalanceInr = Number((newBalancePaise / 100).toFixed(2));
      const now = new Date().toISOString();

      db.prepare('UPDATE wallets SET balance_paise = ?, balance_inr = ? WHERE id = ?').run(
        newBalancePaise,
        newBalanceInr,
        wallet.id
      );

      applyAccountDeltas(db, [
        { code: '1101', debitDelta: creditInr },
        { code: '3100', creditDelta: creditInr },
      ]);

      const settings = getPlatformSettings(db);
      const org = getOrgById(db, topupRow.org_id);
      const orgCity = org?.city || settings.defaultCity || 'Mumbai';
      const accountNames = getAccountNamesMap(db);
      const txnCount = (db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get() as { cnt: number }).cnt;
      const voucherNo = `RV-${new Date().getFullYear()}-${String(txnCount + 1).padStart(4, '0')}`;
      const txnId = `txn-topup-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

      const ruleResults = [
        { rule: 'WHO', passed: true, detail: `${ctx.user.name} • Authorised Treasury Admin` },
        { rule: 'WHERE', passed: true, detail: `${wallet.owner_name} • ORG_POOL` },
        { rule: 'WHEN', passed: true, detail: `Captured via Razorpay (${paymentId})` },
        { rule: 'TRIGGER', passed: true, detail: `HMAC-SHA256 verified (${creditInr.toLocaleString(settings.locale || 'en-IN')} ${settings.currencyCode || 'INR'})` },
      ];

      db.prepare(`
        INSERT INTO transactions (
          id, org_id, voucher_no, type, actor_id, actor_name,
          counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr,
          decision, reason_code, reason_explanation, rule_results_json,
          erp_sync_status, idempotency_key, timestamp, proof_uploaded
        )
        VALUES (?, ?, ?, 'TREASURY_TOPUP', ?, ?, ?, '6012', 'TREASURY_TOPUP', ?, ?, 0, 'passed', 'NONE', ?, ?, 'synced', ?, ?, 0)
      `).run(
        txnId,
        topupRow.org_id,
        voucherNo,
        ctx.user.id,
        ctx.user.name,
        settings.testMode ? 'Razorpay Checkout (Test Mode)' : 'Razorpay Checkout',
        orgCity,
        creditInr,
        `Master Treasury (ORG_POOL) topped up via Razorpay payment ${paymentId}.`,
        JSON.stringify(ruleResults),
        `idem-rzp-topup-${paymentId}`,
        now
      );

      const insertLine = db.prepare(`
        INSERT INTO transaction_ledger_lines (id, transaction_id, account_code, account_name, debit_inr, credit_inr)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insertLine.run(
        `ll-${Date.now().toString(36)}-dr`,
        txnId,
        '1101',
        accountNames['1101'] || 'Master e₹ Wholesale Treasury (e₹-W)',
        creditInr,
        0
      );
      insertLine.run(
        `ll-${Date.now().toString(36)}-cr`,
        txnId,
        '3100',
        accountNames['3100'] || 'Corporate Treasury Capital Pool',
        0,
        creditInr
      );

      db.prepare(`
        UPDATE treasury_topups
        SET status = 'CAPTURED', razorpay_payment_id = ?, razorpay_signature = ?, transaction_id = ?, captured_at = ?
        WHERE id = ?
      `).run(paymentId, signature, txnId, now, topupRow.id);

      appendAuditLog(
        db,
        ctx.user,
        'TREASURY_TOPUP',
        `${wallet.owner_name} (+₹${creditInr.toLocaleString('en-IN')} • ${paymentId})`
      );

      return {
        success: true,
        newBalancePaise,
      };
    })();

    res.json(result);
  } catch (err) {
    next(err);
  }
});
