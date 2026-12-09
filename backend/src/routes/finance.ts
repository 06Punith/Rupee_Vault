import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  adjustWalletBalance,
  appendAuditLog,
  applyAccountDeltas,
  getAccountNamesMap,
  getAccounts,
  getAllocationById,
  getAllocations,
  getBills,
  getEscrowById,
  getEscrows,
  getOrgById,
  getPlatformInvoices,
  getPlatformSettings,
  getPolicies,
  getPolicyById,
  getReconciliation,
  getReconciliationSummary,
  getTransactions,
  getVendorById,
  getVendors,
  getWalletPaiseBalance,
  getWallets,
  mapBillRow,
  mapVendorRow,
  mapWalletRow,
} from '../db/repository.js';
import {
  HttpError,
  assertSameOrg,
  requireOrgAdminOrFinance,
  resolveActor,
  resolveAuthContext,
} from '../middleware/auth.js';
import type { Allocation } from '../types.js';

export const financeRouter = Router();

financeRouter.get('/wallets', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: getWallets(db, orgScope) });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/wallets/treasury/topup', (req, res, next) => {
  try {
    const db = getDb();
    const { orgId, amountInr } = req.body as {
      orgId?: string;
      amountInr?: number;
    };

    if (typeof amountInr !== 'number' || !Number.isFinite(amountInr) || amountInr <= 0) {
      throw new HttpError(400, 'Top-up amount must be greater than ₹0.');
    }

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    const targetOrgId = orgId || ctx.orgId;
    assertSameOrg(actor, targetOrgId, ctx.orgId);

    const updatedWallet = db.transaction(() => {
      const treasury = db
        .prepare(
          `SELECT * FROM wallets
           WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')
           ORDER BY CASE WHEN wallet_type = 'ORG_POOL' THEN 0 ELSE 1 END, rowid ASC
           LIMIT 1`
        )
        .get(targetOrgId) as any;
      if (!treasury) throw new HttpError(404, 'Master Treasury wallet not found.');

      adjustWalletBalance(db, treasury.id, amountInr);
      applyAccountDeltas(db, [
        { code: '1101', debitDelta: amountInr },
        { code: '3100', creditDelta: amountInr },
      ]);
      appendAuditLog(db, actor, 'TREASURY_TOPUP', `${treasury.owner_name} (+₹${amountInr})`);

      const row = db.prepare('SELECT * FROM wallets WHERE id = ?').get(treasury.id) as any;
      return mapWalletRow(row);
    })();

    res.json({ data: updatedWallet });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/allocations', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: getAllocations(db, orgScope) });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/allocations/:id', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const alloc = getAllocationById(db, req.params.id);
    if (!alloc) throw new HttpError(404, 'Allocation not found.');
    if (ctx.user.role !== 'super_admin' && alloc.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Allocation not found.');
    }
    if (ctx.user.role !== 'super_admin' && ctx.user.role !== 'org_admin' && ctx.user.role !== 'finance' && alloc.assigneeId !== ctx.user.id) {
      throw new HttpError(403, 'You can only view your own allocation.');
    }
    res.json({ data: alloc });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/allocations', (req, res, next) => {
  try {
    const db = getDb();
    const { orgId, policyId, walletId, amountInr, expiresAt } = req.body as {
      orgId?: string;
      policyId?: string;
      walletId?: string;
      amountInr?: number;
      expiresAt?: string;
    };

    if (!policyId || !walletId || typeof amountInr !== 'number') {
      throw new HttpError(400, 'policyId, walletId, and amountInr are required.');
    }

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);

    const allocation = db.transaction(() => {
      const policy = getPolicyById(db, policyId);
      if (!policy || policy.suspended || policy.status !== 'active') {
        throw new HttpError(400, 'Selected policy is not active (awaiting approval, rejected, or suspended) and cannot be used for new allocations.');
      }
      assertSameOrg(actor, policy.orgId, ctx.orgId);

      const wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(walletId) as any;
      if (!wallet) throw new HttpError(404, 'Target employee wallet not found.');
      if (wallet.org_id !== policy.orgId) {
        throw new HttpError(400, 'Target wallet belongs to a different organisation than the selected policy.');
      }

      const allowedUserIds = policy.rules?.who?.userIds || [];
      if (allowedUserIds.length > 0 && !allowedUserIds.includes(wallet.owner_id)) {
        throw new HttpError(400, `Employee ${wallet.owner_id} is not in the selected policy's WHO allowlist.`);
      }

      if (amountInr <= 0 || amountInr > policy.budgetInr) {
        throw new HttpError(400, `Amount must be between ₹1 and policy cap (₹${policy.budgetInr}).`);
      }

      const effectiveOrgId = orgId || policy.orgId || ctx.orgId;
      assertSameOrg(actor, effectiveOrgId, ctx.orgId);
      const treasury = db
        .prepare(
          `SELECT * FROM wallets
           WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')
           ORDER BY CASE WHEN wallet_type = 'ORG_POOL' THEN 0 ELSE 1 END, rowid ASC
           LIMIT 1`
        )
        .get(effectiveOrgId) as any;
      if (!treasury) {
        throw new HttpError(404, 'Master Treasury wallet (ORG_POOL) not found for this organisation.');
      }
      const treasuryPaise = getWalletPaiseBalance(treasury);
      const amountPaise = Math.round(amountInr * 100);
      if (treasuryPaise < amountPaise) {
        throw new HttpError(400, 'Insufficient Master Treasury e₹ balance.');
      }

      const assignee = db.prepare('SELECT name FROM users WHERE id = ?').get(wallet.owner_id) as { name: string } | undefined;
      const alloc: Allocation = {
        id: `alloc-${Date.now().toString(36)}`,
        orgId: effectiveOrgId,
        policyId: policy.id,
        policyName: policy.name,
        walletId: wallet.id,
        assigneeId: wallet.owner_id,
        assigneeName: assignee?.name || wallet.owner_name,
        amountInr,
        remainingInr: amountInr,
        expiresAt: expiresAt || policy.rules.when.endDate,
        autoRefundScheduled: true,
        rulesHash: policy.rulesHash,
        status: 'active',
      };

      db.prepare(`
        INSERT INTO allocations (id, org_id, policy_id, policy_name, wallet_id, assignee_id, assignee_name, amount_inr, remaining_inr, expires_at, auto_refund_scheduled, rules_hash, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'active')
      `).run(
        alloc.id,
        alloc.orgId,
        alloc.policyId,
        alloc.policyName,
        alloc.walletId,
        alloc.assigneeId,
        alloc.assigneeName,
        alloc.amountInr,
        alloc.remainingInr,
        alloc.expiresAt,
        alloc.rulesHash
      );

      // Deduct from Master Treasury (ORG_POOL) and credit employee sub-wallet (balance_inr & balance_paise)
      adjustWalletBalance(db, treasury.id, -amountInr);
      adjustWalletBalance(db, wallet.id, amountInr);

      applyAccountDeltas(db, [
        { code: '1102', debitDelta: amountInr },
        { code: '1101', creditDelta: amountInr },
      ]);

      // Record allocation movement in Day Book & double-entry ledger lines
      const settings = getPlatformSettings(db);
      const now = new Date().toISOString();
      const org = getOrgById(db, effectiveOrgId);
      const accountNames = getAccountNamesMap(db);
      const txnCount = (db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get() as { cnt: number }).cnt;
      const voucherNo = `RV-${new Date().getFullYear()}-${String(txnCount + 1).padStart(4, '0')}`;
      const txnId = `txn-alloc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
      const ruleResults = [
        { rule: 'WHO', passed: true, detail: `${alloc.assigneeName} (${alloc.assigneeId})` },
        { rule: 'WHERE', passed: true, detail: `${policy.name} • Tagged e₹-R Sub-Wallet` },
        { rule: 'WHEN', passed: true, detail: `Valid until ${alloc.expiresAt.slice(0, 10)}` },
        { rule: 'TRIGGER', passed: true, detail: `Deducted from ${treasury.owner_name}` },
      ];
      db.prepare(`
        INSERT INTO transactions (
          id, org_id, voucher_no, type, actor_id, actor_name, allocation_id,
          counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr,
          decision, reason_code, reason_explanation, rule_results_json,
          erp_sync_status, idempotency_key, timestamp, proof_uploaded
        )
        VALUES (?, ?, ?, 'allocation', ?, ?, ?, ?, '6012', 'Tagged e₹ Allocation', ?, ?, 0, 'passed', 'NONE', ?, ?, 'synced', ?, ?, 0)
      `).run(
        txnId,
        effectiveOrgId,
        voucherNo,
        actor.id,
        actor.name,
        alloc.id,
        alloc.assigneeName,
        org?.city || settings.defaultCity,
        amountInr,
        `Issued ${amountInr} INR tagged e₹ under policy "${policy.name}" from Master Treasury.`,
        JSON.stringify(ruleResults),
        `idem-alloc-${alloc.id}`,
        now
      );
      const insertLine = db.prepare(`
        INSERT INTO transaction_ledger_lines (id, transaction_id, account_code, account_name, debit_inr, credit_inr)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insertLine.run(
        `ll-${Date.now().toString(36)}-dr`,
        txnId,
        '1102',
        accountNames['1102'] || 'Employee Tagged e₹ Wallets (e₹-R)',
        amountInr,
        0
      );
      insertLine.run(
        `ll-${Date.now().toString(36)}-cr`,
        txnId,
        '1101',
        accountNames['1101'] || 'Master e₹ Wholesale Treasury (e₹-W)',
        0,
        amountInr
      );

      appendAuditLog(db, actor, 'ALLOCATION_ISSUED', `${alloc.assigneeName} (${policy.name} • ₹${amountInr})`);
      return alloc;
    })();

    res.status(201).json({ data: allocation });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/allocations/:id/clawback', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);

    const result = db.transaction(() => {
      const alloc = db.prepare('SELECT * FROM allocations WHERE id = ?').get(id) as any;
      if (!alloc) throw new HttpError(404, 'Allocation not found.');
      assertSameOrg(actor, alloc.org_id, ctx.orgId);

      const amount = Number(alloc.remaining_inr) || 0;
      db.prepare(
        "UPDATE allocations SET remaining_inr = 0, status = 'clawed_back', auto_refund_scheduled = 0 WHERE id = ?"
      ).run(id);

      if (amount > 0) {
        const treasury = db
          .prepare(
            `SELECT id FROM wallets
             WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')
             ORDER BY CASE WHEN wallet_type = 'ORG_POOL' THEN 0 ELSE 1 END, rowid ASC
             LIMIT 1`
          )
          .get(alloc.org_id) as { id: string } | undefined;
        if (treasury) {
          adjustWalletBalance(db, treasury.id, amount);
        }
        adjustWalletBalance(db, alloc.wallet_id, -amount, { clampZero: true });
        applyAccountDeltas(db, [
          { code: '1101', debitDelta: amount },
          { code: '1102', creditDelta: amount },
        ]);
      }

      appendAuditLog(db, actor, 'ALLOCATION_CLAWBACK', `${alloc.id} (₹${amount})`);
      return { clawedBackInr: amount };
    })();

    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/bills', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: getBills(db, orgScope) });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/bills/:id/pay', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);

    const paidBill = db.transaction(() => {
      const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id) as any;
      if (!bill) throw new HttpError(404, 'Bill not found.');
      assertSameOrg(actor, bill.org_id, ctx.orgId);
      if (bill.status === 'paid') throw new HttpError(400, 'Bill is already paid.');

      const total = Number(bill.amount_inr) + Number(bill.gst_inr);
      const treasury = db
        .prepare("SELECT * FROM wallets WHERE owner_type = 'treasury' AND org_id = ? LIMIT 1")
        .get(bill.org_id) as any;
      if (treasury && treasury.balance_inr < total) {
        throw new HttpError(400, 'Insufficient Master Treasury e₹ balance to settle this bill.');
      }

      const now = new Date().toISOString();
      const org = getOrgById(db, bill.org_id);
      const orgCity = org?.city || 'Pan-India';
      const accountNames = getAccountNamesMap(db);

      db.prepare("UPDATE bills SET status = 'paid', paid_at = ? WHERE id = ?").run(now, id);

      if (treasury) {
        adjustWalletBalance(db, treasury.id, -total);
      }

      const txnCount = (db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get() as { cnt: number }).cnt;
      const voucherNo = `RV-${new Date().getFullYear()}-${String(txnCount + 1).padStart(4, '0')}`;
      const txnId = `txn-${Date.now().toString(36)}`;
      const ruleResults = [
        { rule: 'WHO', passed: true, detail: `${actor.name} • ${actor.department}` },
        { rule: 'WHERE', passed: true, detail: `${bill.payee_name} • ${bill.category}` },
        { rule: 'WHEN', passed: true, detail: 'Due cycle verified' },
        { rule: 'TRIGGER', passed: true, detail: `Invoice ${bill.invoice_no} approved` },
      ];

      db.prepare(`
        INSERT INTO transactions (id, org_id, voucher_no, type, actor_id, actor_name, counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr, decision, reason_code, reason_explanation, rule_results_json, erp_sync_status, idempotency_key, timestamp, proof_uploaded)
        VALUES (?, ?, ?, 'bill_payment', ?, ?, ?, '4900', ?, ?, ?, ?, 'passed', 'NONE', ?, ?, 'synced', ?, ?, 0)
      `).run(
        txnId,
        bill.org_id,
        voucherNo,
        actor.id,
        actor.name,
        bill.payee_name,
        `Utility / ${bill.category}`,
        orgCity,
        total,
        bill.gst_inr,
        `Company bill ${bill.invoice_no} settled via Master Treasury e₹.`,
        JSON.stringify(ruleResults),
        `idem-bill-${bill.id}`,
        now
      );

      const insertLine = db.prepare(`
        INSERT INTO transaction_ledger_lines (id, transaction_id, account_code, account_name, debit_inr, credit_inr)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insertLine.run(`ll-${Date.now()}-1`, txnId, '5204', accountNames['5204'] || 'Operating Expense', bill.amount_inr, 0);
      if (bill.gst_inr > 0) {
        insertLine.run(`ll-${Date.now()}-2`, txnId, '1405', accountNames['1405'] || 'Input GST Credit', bill.gst_inr, 0);
      }
      insertLine.run(`ll-${Date.now()}-3`, txnId, '1101', accountNames['1101'] || 'Master e₹ Treasury', 0, total);

      applyAccountDeltas(db, [
        { code: '5204', debitDelta: bill.amount_inr },
        ...(bill.gst_inr > 0 ? [{ code: '1405', debitDelta: bill.gst_inr }] : []),
        { code: '1101', creditDelta: total },
      ]);

      appendAuditLog(db, actor, 'COMPANY_BILL_PAID', `${bill.payee_name} (${bill.invoice_no})`);

      const updatedRow = db.prepare('SELECT * FROM bills WHERE id = ?').get(id) as any;
      return mapBillRow(updatedRow);
    })();

    res.json({ data: paidBill });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/vendors', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: getVendors(db, orgScope) });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/vendors/:id', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const vendor = getVendorById(db, req.params.id);
    if (!vendor) throw new HttpError(404, 'Vendor not found.');
    if (ctx.user.role === 'vendor' && vendor.id !== ctx.user.vendorId) {
      throw new HttpError(404, 'Vendor not found.');
    }
    if (ctx.user.role !== 'super_admin' && vendor.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Vendor not found.');
    }
    res.json({ data: vendor });
  } catch (err) {
    next(err);
  }
});

financeRouter.patch('/vendors/:id/kyc', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { kycStatus } = req.body as { kycStatus?: 'verified' | 'pending' };

    const existing = db.prepare('SELECT * FROM vendors WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'Vendor not found.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    assertSameOrg(actor, existing.org_id, ctx.orgId);

    const nextKyc = kycStatus || 'verified';

    db.transaction(() => {
      db.prepare('UPDATE vendors SET kyc_status = ? WHERE id = ?').run(nextKyc, id);
      appendAuditLog(db, actor, 'VENDOR_KYC_VERIFIED', existing.name);
    })();

    const updated = db.prepare('SELECT * FROM vendors WHERE id = ?').get(id) as any;
    res.json({ data: mapVendorRow(updated) });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/escrows', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    const escrows = getEscrows(db, orgScope);
    if (ctx.user.role === 'vendor') {
      res.json({ data: escrows.filter((e) => e.vendorId === ctx.user.vendorId) });
      return;
    }
    res.json({ data: escrows });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/escrows/:id', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const escrow = getEscrowById(db, req.params.id);
    if (!escrow) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role === 'vendor' && escrow.vendorId !== ctx.user.vendorId) {
      throw new HttpError(404, 'Escrow not found.');
    }
    if (ctx.user.role !== 'super_admin' && escrow.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Escrow not found.');
    }
    res.json({ data: escrow });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/escrows', (req, res, next) => {
  try {
    const db = getDb();
    const { orgId, title, vendorId, expiryDate, milestones } = req.body as {
      orgId?: string;
      title?: string;
      vendorId?: string;
      expiryDate?: string;
      milestones?: Array<{ title: string; amountInr: number; dueDate: string }>;
    };

    if (!title?.trim()) throw new HttpError(400, 'Escrow title is required.');
    if (!vendorId) throw new HttpError(400, 'Vendor selection is required.');
    if (!Array.isArray(milestones) || milestones.length === 0) {
      throw new HttpError(400, 'At least one milestone is required.');
    }

    const totalAmountInr = milestones.reduce((s, m) => s + Number(m.amountInr || 0), 0);
    if (totalAmountInr <= 0) throw new HttpError(400, 'Milestone amount must be greater than ₹0.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Org Admin or Finance can create milestone escrows.');
    }
    if (orgId && actor.role !== 'super_admin' && orgId !== ctx.orgId) {
      throw new HttpError(403, 'Cannot create an escrow for another organisation.');
    }
    const settings = getPlatformSettings(db);
    const resolvedExpiry =
      expiryDate || new Date(Date.now() + (settings.defaultEscrowExpiryDays || 60) * 86400000).toISOString();
    const expiryMs = new Date(resolvedExpiry).getTime();
    if (Number.isNaN(expiryMs)) {
      throw new HttpError(400, 'Valid escrow expiry date is required.');
    }

    for (let i = 0; i < milestones.length; i += 1) {
      const m = milestones[i];
      if (!m.title?.trim()) {
        throw new HttpError(400, `Milestone ${i + 1} title is required.`);
      }
      const amt = Number(m.amountInr);
      if (!Number.isFinite(amt) || amt <= 0) {
        throw new HttpError(400, `Milestone ${i + 1} amount must be greater than ₹0.`);
      }
      if (m.dueDate) {
        const dueMs = new Date(m.dueDate).getTime();
        if (Number.isNaN(dueMs)) {
          throw new HttpError(400, `Milestone ${i + 1} has an invalid due date.`);
        }
        if (dueMs > expiryMs) {
          throw new HttpError(400, `Milestone ${i + 1} due date cannot be after the escrow expiry date.`);
        }
      }
    }

    const escrow = db.transaction(() => {
      const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(vendorId) as any;
      if (!vendor) throw new HttpError(404, 'Vendor not found.');

      const effectiveOrgId = orgId || vendor.org_id || ctx.orgId;
      assertSameOrg(actor, effectiveOrgId, ctx.orgId);
      if (vendor.org_id !== effectiveOrgId) {
        throw new HttpError(400, 'Selected vendor belongs to a different organisation.');
      }
      const treasury = db
        .prepare(
          `SELECT * FROM wallets
           WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')
           ORDER BY CASE WHEN wallet_type = 'ORG_POOL' THEN 0 ELSE 1 END, rowid ASC
           LIMIT 1`
        )
        .get(effectiveOrgId) as any;
      if (treasury && getWalletPaiseBalance(treasury) < Math.round(totalAmountInr * 100)) {
        throw new HttpError(400, 'Insufficient Master Treasury e₹ balance to lock escrow.');
      }

      const escrowId = `esc-${Date.now().toString(36)}`;
      db.prepare(`
        INSERT INTO escrows (id, org_id, title, vendor_id, vendor_name, total_amount_inr, released_amount_inr, locked_amount_inr, expiry_date, status)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'locked')
      `).run(
        escrowId,
        effectiveOrgId,
        title.trim(),
        vendor.id,
        vendor.name,
        totalAmountInr,
        totalAmountInr,
        resolvedExpiry
      );

      const insertMs = db.prepare(`
        INSERT INTO escrow_milestones (id, escrow_id, sort_order, title, amount_inr, gst_inr, due_date, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
      `);
      milestones.forEach((m, idx) => {
        const amt = Number(m.amountInr);
        insertMs.run(
          `ms-${Date.now()}-${idx}-${crypto.randomBytes(1).toString('hex')}`,
          escrowId,
          idx,
          m.title.trim(),
          amt,
          Math.round(amt * settings.defaultEscrowGstRate),
          m.dueDate || new Date(Date.now() + (settings.defaultMilestoneDueDays || 30) * 86400000).toISOString()
        );
      });

      if (treasury) {
        adjustWalletBalance(db, treasury.id, -totalAmountInr);
      }
      const escrowWallet = db
        .prepare("SELECT id FROM wallets WHERE owner_type = 'escrow' AND org_id = ? LIMIT 1")
        .get(effectiveOrgId) as { id: string } | undefined;
      if (escrowWallet) {
        adjustWalletBalance(db, escrowWallet.id, totalAmountInr);
      }

      applyAccountDeltas(db, [
        { code: '1103', debitDelta: totalAmountInr },
        { code: '1101', creditDelta: totalAmountInr },
      ]);

      appendAuditLog(db, actor, 'ESCROW_LOCKED', `${title.trim()} (₹${totalAmountInr})`);
      return getEscrowById(db, escrowId)!;
    })();

    res.status(201).json({ data: escrow });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/escrows/:id/dispute/freeze', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const existing = getEscrowById(db, id);
    if (!existing) throw new HttpError(404, 'Escrow not found.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    assertSameOrg(actor, existing.orgId, ctx.orgId);
    const updated = db.transaction(() => {
      db.prepare("UPDATE escrows SET status = 'disputed' WHERE id = ?").run(id);
      appendAuditLog(db, actor, 'ESCROW_FROZEN_DISPUTE', existing.title);
      return getEscrowById(db, id)!;
    })();

    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/escrows/:id/dispute/resolve', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const existing = getEscrowById(db, id);
    if (!existing) throw new HttpError(404, 'Escrow not found.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    assertSameOrg(actor, existing.orgId, ctx.orgId);
    const nextStatus = existing.releasedAmountInr > 0 ? 'partially_released' : 'locked';

    const updated = db.transaction(() => {
      db.prepare('UPDATE escrows SET status = ? WHERE id = ?').run(nextStatus, id);
      db.prepare("UPDATE escrow_disputes SET status = 'resolved' WHERE escrow_id = ?").run(id);
      appendAuditLog(db, actor, 'ESCROW_DISPUTE_RESOLVED', existing.title);
      return getEscrowById(db, id)!;
    })();

    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/escrows/milestones/:milestoneId/verify', (req, res, next) => {
  try {
    const db = getDb();
    const { milestoneId } = req.params;

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Segregation of Duties: Only Org Admin or Finance can verify and release escrow milestones.');
    }

    const result = db.transaction(() => {
      const ms = db.prepare('SELECT * FROM escrow_milestones WHERE id = ?').get(milestoneId) as any;
      if (!ms) throw new HttpError(404, 'Milestone not found.');

      const escrow = getEscrowById(db, ms.escrow_id);
      if (!escrow) throw new HttpError(404, 'Escrow not found.');
      assertSameOrg(actor, escrow.orgId, ctx.orgId);
      if (escrow.status === 'disputed') {
        throw new HttpError(400, 'Escrow is frozen due to an active dispute.');
      }
      if (ms.status === 'released') {
        throw new HttpError(400, 'Milestone already released.');
      }

      const now = new Date().toISOString();
      const org = getOrgById(db, escrow.orgId);
      const orgCity = org?.city || 'Pan-India';
      const accountNames = getAccountNamesMap(db);
      const mccRow = db.prepare("SELECT label FROM mcc_catalog WHERE code = '7372'").get() as
        | { label: string }
        | undefined;

      db.prepare("UPDATE escrow_milestones SET status = 'released', released_at = ? WHERE id = ?").run(
        now,
        milestoneId
      );

      const newReleased = escrow.releasedAmountInr + ms.amount_inr;
      const newLocked = Math.max(0, escrow.totalAmountInr - newReleased);
      const newStatus = newLocked === 0 ? 'released' : 'partially_released';

      db.prepare(
        'UPDATE escrows SET released_amount_inr = ?, locked_amount_inr = ?, status = ? WHERE id = ?'
      ).run(newReleased, newLocked, newStatus, escrow.id);

      db.prepare('UPDATE vendors SET total_received_inr = total_received_inr + ? WHERE id = ?').run(
        ms.amount_inr,
        escrow.vendorId
      );

      const escrowWallet = db
        .prepare("SELECT id FROM wallets WHERE owner_type = 'escrow' AND org_id = ? LIMIT 1")
        .get(escrow.orgId) as { id: string } | undefined;
      if (escrowWallet) {
        adjustWalletBalance(db, escrowWallet.id, -ms.amount_inr, { clampZero: true });
      }

      let vendorWallet = db
        .prepare("SELECT id FROM wallets WHERE owner_type = 'vendor' AND owner_id = ? LIMIT 1")
        .get(escrow.vendorId) as { id: string } | undefined;
      if (!vendorWallet) {
        const cleanVenId = escrow.vendorId.toLowerCase().replace(/[^a-z0-9]/g, '') || 'ven';
        const newVendorWalletId = `wal-ven-${cleanVenId}-${crypto.randomBytes(2).toString('hex')}`;
        const extRef = `CBDC-V-${escrow.vendorId.toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        db.prepare(`
          INSERT INTO wallets (
            id, org_id, owner_type, owner_id, owner_name, rail,
            balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at,
            frozen, external_ref
          )
          VALUES (?, ?, 'vendor', ?, ?, 'e₹-R', 0, 0, 'VENDOR_ESCROW', ?, 'e₹-R', '{}', ?, 0, ?)
        `).run(
          newVendorWalletId,
          escrow.orgId,
          escrow.vendorId,
          escrow.vendorName,
          escrowWallet?.id ?? null,
          now,
          extRef
        );
        vendorWallet = { id: newVendorWalletId };
      }
      adjustWalletBalance(db, vendorWallet.id, ms.amount_inr);

      const txnCount = (db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get() as { cnt: number }).cnt;
      const voucherNo = `RV-${new Date().getFullYear()}-${String(txnCount + 1).padStart(4, '0')}`;
      const txnId = `txn-${Date.now().toString(36)}`;
      const ruleResults = [
        { rule: 'WHO', passed: true, detail: `${escrow.vendorName} • KYC Verified` },
        { rule: 'WHERE', passed: true, detail: 'Vendor Escrow Settlement Rail' },
        { rule: 'WHEN', passed: true, detail: 'Within escrow validity window' },
        { rule: 'TRIGGER', passed: true, detail: `${ms.grn_file_name || 'Trigger'} verified by ${actor.name}` },
      ];

      db.prepare(`
        INSERT INTO transactions (id, org_id, voucher_no, type, actor_id, actor_name, counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr, decision, reason_code, reason_explanation, rule_results_json, erp_sync_status, idempotency_key, timestamp, proof_uploaded)
        VALUES (?, ?, ?, 'escrow_release', ?, ?, ?, '7372', ?, ?, ?, ?, 'passed', 'NONE', ?, ?, 'synced', ?, ?, 0)
      `).run(
        txnId,
        escrow.orgId,
        voucherNo,
        actor.id,
        actor.name,
        escrow.vendorName,
        mccRow?.label || 'Vendor Escrow Milestone',
        orgCity,
        ms.amount_inr,
        ms.gst_inr,
        `Milestone "${ms.title}" verified and released from Escrow Vault.`,
        JSON.stringify(ruleResults),
        `idem-esc-${milestoneId}`,
        now
      );

      const insertLine = db.prepare(`
        INSERT INTO transaction_ledger_lines (id, transaction_id, account_code, account_name, debit_inr, credit_inr)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insertLine.run(`ll-${Date.now()}-1`, txnId, '5204', accountNames['5204'] || 'Vendor Services Expense', ms.amount_inr, 0);
      insertLine.run(`ll-${Date.now()}-2`, txnId, '1103', accountNames['1103'] || 'Vendor Milestone Escrow Vault', 0, ms.amount_inr);

      applyAccountDeltas(db, [
        { code: '5204', debitDelta: ms.amount_inr },
        { code: '1103', creditDelta: ms.amount_inr },
      ]);

      appendAuditLog(db, actor, 'ESCROW_MILESTONE_RELEASED', `${ms.title} (₹${ms.amount_inr})`);
      return { releasedInr: ms.amount_inr };
    })();

    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/transactions', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    const txns = getTransactions(db, orgScope);
    if (ctx.user.role === 'employee') {
      res.json({ data: txns.filter((t) => t.actorId === ctx.user.id) });
      return;
    }
    if (ctx.user.role === 'vendor') {
      res.json({ data: txns.filter((t) => t.type === 'escrow_release') });
      return;
    }
    res.json({ data: txns });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/accounts', (req, res, next) => {
  try {
    const db = getDb();
    resolveActor(db, req);
    res.json({ data: getAccounts(db) });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/reconciliation', (req, res, next) => {
  try {
    const db = getDb();
    resolveActor(db, req);
    res.json({
      data: {
        items: getReconciliation(db),
        summary: getReconciliationSummary(db),
      },
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/reconciliation/summary', (req, res, next) => {
  try {
    const db = getDb();
    resolveActor(db, req);
    res.json({
      data: {
        summary: getReconciliationSummary(db),
      },
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.patch('/reconciliation/:id/toggle', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const item = db.prepare('SELECT * FROM reconciliation WHERE id = ?').get(id) as any;
    if (!item) throw new HttpError(404, 'Reconciliation item not found.');

    const nextStatus = item.status === 'matched' ? 'unmatched' : 'matched';
    const nextBankAmount = nextStatus === 'matched' ? item.ledger_amount_inr : null;
    const actor = resolveActor(db, req);
    requireOrgAdminOrFinance(actor);

    db.transaction(() => {
      db.prepare('UPDATE reconciliation SET status = ?, erp_bank_amount_inr = ? WHERE id = ?').run(
        nextStatus,
        nextBankAmount,
        id
      );
      appendAuditLog(db, actor, 'RECONCILIATION_UPDATED', `${item.voucher_no} -> ${nextStatus}`);
    })();

    const updated = db.prepare('SELECT * FROM reconciliation WHERE id = ?').get(id) as any;
    res.json({
      data: {
        id: updated.id,
        voucherNo: updated.voucher_no,
        description: updated.description,
        source: updated.source,
        ledgerAmountInr: updated.ledger_amount_inr,
        erpBankAmountInr: updated.erp_bank_amount_inr,
        status: updated.status,
      },
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/reports/gst', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    const transactions = getTransactions(db, orgScope);
    const bills = getBills(db, orgScope);
    const org = getOrgById(db, ctx.orgId);
    const eligibleTransactions = transactions.filter((t) => t.decision === 'passed' && t.gstInr > 0);
    const totalInputGstInr =
      eligibleTransactions.reduce((s, t) => s + t.gstInr, 0) + bills.reduce((s, b) => s + b.gstInr, 0);

    const platformInvoices = getPlatformInvoices(db);
    const totalOutputGstInr =
      ctx.user.role === 'super_admin'
        ? platformInvoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.gstInr, 0)
        : 0;
    const outputGstSubtitle =
      ctx.user.role === 'super_admin'
        ? `${platformInvoices.filter((i) => i.status === 'paid').length} paid SaaS invoice(s)`
        : org
          ? `${org.industry} • ${org.name}`
          : 'Organisation ledger';

    res.json({
      data: {
        transactions,
        bills,
        eligibleTransactions,
        totalInputGstInr,
        totalOutputGstInr,
        outputGstSubtitle,
        eligibleVoucherCount: eligibleTransactions.length + bills.filter((b) => b.gstInr > 0).length,
      },
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/reports/summary', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({
      data: {
        transactions: getTransactions(db, orgScope),
        policies: getPolicies(db, orgScope),
        vendors: getVendors(db, orgScope),
      },
    });
  } catch (err) {
    next(err);
  }
});
