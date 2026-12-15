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
  getMccCatalogItem,
  getMccCatalogPage,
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
  importMccCatalogRows,
  mapBillRow,
  mapVendorRow,
  mapWalletRow,
  upsertMccCatalogItem,
} from '../db/repository.js';
import {
  HttpError,
  assertSameOrg,
  requireOrgAdminOrFinance,
  resolveActor,
  resolveAuthContext,
} from '../middleware/auth.js';
import type { Allocation } from '../types.js';
import {
  getRefundByAllocationId,
  getRefundPreview,
  getRefundRow,
  getRefundSummary,
  listRefunds,
  mapRefundRow,
  processAllocationRefund,
  retryRefund,
} from '../services/refundService.js';
import { postJournal } from '../services/ledgerService.js';
import { buildFinancialReconciliationReport } from '../services/reconciliationService.js';
import { assertPolicyCapacity } from '../services/allocationService.js';
import { assertWalletUsable } from '../services/walletGuard.js';
import {
  addEscrowDocument,
  approveEscrowRefund,
  cancelEscrowAgreement,
  createDispute,
  decideReleaseRequest,
  executeEscrowRefund,
  executeReleaseRequest,
  fundEscrow,
  getEscrowDocument,
  getEscrowStatusHistory,
  listEscrowDocuments,
  listEscrowRefunds,
  listEscrowReleaseRequests,
  requestEscrowRefund,
  requestMilestoneRelease,
  resolveDispute,
  replyToDispute,
  submitEscrowAgreement,
  updateEscrowAgreement,
  vendorRespondToAgreement,
} from '../services/escrowService.js';

export const financeRouter = Router();

function toHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  return new HttpError(400, err instanceof Error ? err.message : 'Escrow operation failed.');
}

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

financeRouter.get('/mcc-catalog', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    requireOrgAdminOrFinance(ctx.user);
    res.json({
      data: getMccCatalogPage(db, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
      }),
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/mcc-catalog', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    const { code, label, category, description, examples, status, source } = req.body as {
      code?: string;
      label?: string;
      category?: string;
      description?: string;
      examples?: string;
      status?: 'active' | 'inactive';
      source?: string;
    };
    const normalizedCode = (code || '').trim();
    if (!/^\d{4}$/.test(normalizedCode)) throw new HttpError(400, 'MCC code must be exactly 4 digits.');
    if (!label?.trim()) throw new HttpError(400, 'MCC label is required.');
    if (getMccCatalogItem(db, normalizedCode)) throw new HttpError(409, `MCC ${normalizedCode} already exists.`);
    if (status && status !== 'active' && status !== 'inactive') throw new HttpError(400, 'Status must be active or inactive.');

    const item = db.transaction(() => {
      const created = upsertMccCatalogItem(db, {
        code: normalizedCode,
        label: label.trim(),
        category,
        description,
        examples,
        status,
        source: source || 'Finance manual entry',
      });
      appendAuditLog(db, actor, 'MCC_CREATED', `${created.code} • ${created.label}`);
      return created;
    })();
    res.status(201).json({ data: item });
  } catch (err) {
    next(err);
  }
});

financeRouter.patch('/mcc-catalog/:code', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    const existing = getMccCatalogItem(db, req.params.code);
    if (!existing) throw new HttpError(404, 'MCC record not found.');
    const { label, category, description, examples, status, source } = req.body as {
      label?: string;
      category?: string;
      description?: string;
      examples?: string;
      status?: 'active' | 'inactive';
      source?: string;
    };
    if (status && status !== 'active' && status !== 'inactive') throw new HttpError(400, 'Status must be active or inactive.');
    if (label !== undefined && !label.trim()) throw new HttpError(400, 'MCC label cannot be empty.');

    const item = db.transaction(() => {
      const updated = upsertMccCatalogItem(db, {
        code: existing.code,
        label: label ?? existing.label,
        category: category ?? existing.category,
        description: description ?? existing.description,
        examples: examples ?? existing.examples,
        status: status ?? existing.status,
        source: source ?? existing.source,
      });
      appendAuditLog(db, actor, 'MCC_UPDATED', `${updated.code} • ${updated.label}`);
      return updated;
    })();
    res.json({ data: item });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/mcc-catalog/import', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    const { rows, source, fileName } = req.body as {
      rows?: Array<{
        code?: string;
        label?: string;
        category?: string;
        description?: string;
        examples?: string;
        status?: 'active' | 'inactive';
        source?: string;
      }>;
      source?: string;
      fileName?: string;
    };
    if (!Array.isArray(rows) || rows.length === 0) throw new HttpError(400, 'Import file contains no MCC rows.');
    if (rows.length > 5000) throw new HttpError(400, 'Import is limited to 5,000 MCC rows per file.');

    const importSource = source?.trim() || (fileName ? `Imported: ${fileName}` : 'Imported MCC file');
    const result = db.transaction(() => {
      const summary = importMccCatalogRows(
        db,
        rows.map((r) => ({
          code: String(r.code || ''),
          label: String(r.label || ''),
          category: r.category,
          description: r.description,
          examples: r.examples,
          status: r.status,
          source: r.source,
        })),
        importSource
      );
      appendAuditLog(
        db,
        actor,
        'MCC_CATALOG_IMPORTED',
        `${importSource} • ${summary.inserted} inserted, ${summary.updated} updated, ${summary.skipped} skipped`
      );
      return summary;
    })();
    res.json({ data: result });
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
    const targetOrg = getOrgById(db, targetOrgId);
    if (!targetOrg || targetOrg.kybStatus !== 'verified') {
      throw new HttpError(409, 'Complete organisation KYB, bank account and Treasury wallet setup before topping up.');
    }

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
      const org = getOrgById(db, targetOrgId);
      postJournal(db, {
        orgId: targetOrgId,
        type: 'TREASURY_TOPUP',
        actorId: actor.id,
        actorName: actor.name,
        counterpartyName: treasury.owner_name,
        mcc: '6012',
        mccLabel: 'Treasury Top-up',
        location: org?.city || 'Pan-India',
        amountInr,
        decision: 'passed',
        reasonCode: 'NONE',
        reasonExplanation: `Manual Treasury top-up of ₹${amountInr} by ${actor.name}.`,
        ruleResults: [
          { rule: 'WHO', passed: true, detail: `${actor.name} (${actor.role})` },
          { rule: 'WHERE', passed: true, detail: `Treasury ${treasury.id}` },
          { rule: 'WHEN', passed: true, detail: new Date().toISOString() },
          { rule: 'TRIGGER', passed: true, detail: `Top-up ₹${amountInr}` },
        ],
        idempotencyKey: `idem-treasury-topup-${crypto.randomUUID()}`,
        lines: [
          { accountCode: '1101', debitInr: amountInr },
          { accountCode: '3100', creditInr: amountInr },
        ],
      });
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
    const { orgId, policyId, walletId, employeeId, amountInr, expiresAt } = req.body as {
      orgId?: string;
      policyId?: string;
      walletId?: string;
      employeeId?: string;
      amountInr?: number;
      expiresAt?: string;
    };

    if (!policyId || (!walletId && !employeeId) || typeof amountInr !== 'number') {
      throw new HttpError(400, 'policyId, employeeId (or walletId), and amountInr are required.');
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
      const policyOrg = getOrgById(db, policy.orgId);
      if (!policyOrg || policyOrg.kybStatus !== 'verified') {
        throw new HttpError(409, 'Complete organisation KYB, bank account and Treasury wallet setup before issuing allocations.');
      }
      try {
        assertPolicyCapacity(db, policy.id, policy.budgetInr, amountInr);
      } catch (e) {
        throw new HttpError(400, e instanceof Error ? e.message : 'Allocation exceeds policy budget cap.');
      }

      const requestedUserId = employeeId?.trim();
      const userRow = requestedUserId
        ? (db
            .prepare('SELECT id, name, kyc_status, org_id FROM users WHERE id = ?')
            .get(requestedUserId) as { id: string; name: string; kyc_status: string; org_id: string } | undefined)
        : null;
      if (requestedUserId && (!userRow || userRow.org_id !== policy.orgId)) {
        throw new HttpError(404, 'Target employee not found in this organisation.');
      }

      let wallet = walletId
        ? (db.prepare('SELECT * FROM wallets WHERE id = ?').get(walletId) as any)
        : (db
            .prepare("SELECT * FROM wallets WHERE org_id = ? AND owner_type = 'employee' AND owner_id = ? LIMIT 1")
            .get(policy.orgId, requestedUserId) as any);
      const targetUserId = userRow?.id || wallet?.owner_id;
      const targetUserRow = targetUserId
        ? (db.prepare('SELECT id, name, kyc_status FROM users WHERE id = ?').get(targetUserId) as
            | { id: string; name: string; kyc_status: string }
            | undefined)
        : undefined;
      const kycVerified = targetUserRow?.kyc_status === 'verified';

      if (!wallet && targetUserRow) {
        wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(
          (db
            .prepare("SELECT id FROM wallets WHERE org_id = ? AND owner_type = 'employee' AND owner_id = ? LIMIT 1")
            .get(policy.orgId, targetUserRow.id) as { id: string } | undefined)?.id || ''
        ) as any;
      }
      if (!wallet && targetUserRow) {
        const created = db.prepare(
          `INSERT INTO wallets (
             id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise,
             wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref
           ) VALUES (?, ?, 'employee', ?, ?, 'e₹-R', 0, 0, 'EMPLOYEE_SUB', ?, 'e₹-R', '{}', ?, ?, ?)`
        );
        const newWalletId = `wal-emp-${targetUserRow.id.toLowerCase().replace(/[^a-z0-9]/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
        const master = db
          .prepare(
            `SELECT id FROM wallets WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury') ORDER BY rowid ASC LIMIT 1`
          )
          .get(policy.orgId) as { id: string } | undefined;
        const nowWallet = new Date().toISOString();
        created.run(
          newWalletId,
          policy.orgId,
          targetUserRow.id,
          `${targetUserRow.name} (${targetUserRow.id})`,
          master?.id ?? null,
          nowWallet,
          kycVerified ? 0 : 1,
          `CBDC-R-${targetUserRow.id}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
        );
        wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(newWalletId) as any;
      }

      if (!wallet) throw new HttpError(404, 'Target employee wallet not found.');
      if (wallet.owner_type !== 'employee') {
        throw new HttpError(400, 'Allocation target must be an employee wallet.');
      }
      if (wallet.org_id !== policy.orgId) {
        throw new HttpError(400, 'Target wallet belongs to a different organisation than the selected policy.');
      }
      if (kycVerified) {
        try {
          assertWalletUsable(wallet, 'Target employee wallet');
        } catch (e) {
          throw new HttpError(409, e instanceof Error ? e.message : 'Target employee wallet is unavailable.');
        }
      } else {
        db.prepare('UPDATE wallets SET frozen = 1 WHERE id = ?').run(wallet.id);
        wallet.frozen = 1;
      }

      const allowedUserIds = policy.rules?.who?.userIds || [];
      if (allowedUserIds.length > 0 && !allowedUserIds.includes(targetUserId || wallet.owner_id)) {
        throw new HttpError(400, `Employee ${targetUserId || wallet.owner_id} is not in the selected policy's WHO allowlist.`);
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
      try {
        assertWalletUsable(treasury, 'Master Treasury wallet');
      } catch (e) {
        throw new HttpError(409, e instanceof Error ? e.message : 'Master Treasury wallet is unavailable.');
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
        spentInr: 0,
        reservedInr: 0,
        kycLockedInr: kycVerified ? 0 : amountInr,
        refundedInr: 0,
        remainingInr: amountInr,
        expiresAt: expiresAt || policy.rules.when.endDate,
        autoRefundScheduled: true,
        rulesHash: policy.rulesHash,
        status: 'active',
        treasuryWalletId: treasury.id,
        refundStatus: 'PENDING',
      };

      db.prepare(`
        INSERT INTO allocations (
          id, org_id, policy_id, policy_name, wallet_id, treasury_wallet_id, assignee_id, assignee_name,
          amount_inr, spent_inr, reserved_inr, kyc_locked_inr, refunded_inr, remaining_inr, expires_at,
          auto_refund_scheduled, rules_hash, status, refund_status, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?, 1, ?, 'active', 'PENDING', ?, ?)
      `).run(
        alloc.id,
        alloc.orgId,
        alloc.policyId,
        alloc.policyName,
        alloc.walletId,
        treasury.id,
        alloc.assigneeId,
        alloc.assigneeName,
        alloc.amountInr,
        alloc.kycLockedInr || 0,
        alloc.remainingInr,
        alloc.expiresAt,
        alloc.rulesHash,
        new Date().toISOString(),
        new Date().toISOString()
      );

      // Treasury is debited immediately. Pending-KYC employees are credited
      // only after KYC; until then the funds sit in allocation 1150.
      adjustWalletBalance(db, treasury.id, -amountInr);
      if (kycVerified) {
        adjustWalletBalance(db, wallet.id, amountInr);
      }

      const settings = getPlatformSettings(db);
      const now = new Date().toISOString();
      const org = getOrgById(db, effectiveOrgId);
      const ruleResults = [
        { rule: 'WHO' as const, passed: true, detail: `${alloc.assigneeName} (${alloc.assigneeId})` },
        { rule: 'WHERE' as const, passed: true, detail: `${policy.name} • Tagged e₹-R Sub-Wallet` },
        { rule: 'WHEN' as const, passed: true, detail: `Valid until ${alloc.expiresAt.slice(0, 10)}` },
        { rule: 'TRIGGER' as const, passed: true, detail: `Deducted from ${treasury.owner_name}` },
      ];
      postJournal(db, {
        orgId: effectiveOrgId,
        type: 'allocation',
        actorId: actor.id,
        actorName: actor.name,
        allocationId: alloc.id,
        counterpartyName: alloc.assigneeName,
        mcc: '6012',
        mccLabel: 'Tagged e₹ Allocation',
        location: org?.city || settings.defaultCity,
        amountInr,
        decision: 'passed',
        reasonCode: 'NONE',
        reasonExplanation: `Issued ${amountInr} INR tagged e₹ under policy "${policy.name}" from Master Treasury.`,
        ruleResults,
        idempotencyKey: `idem-alloc-${alloc.id}`,
        timestamp: now,
        lines: kycVerified
          ? [
              { accountCode: '1102', debitInr: amountInr },
              { accountCode: '1101', creditInr: amountInr },
            ]
          : [
              { accountCode: '1150', debitInr: amountInr },
              { accountCode: '1101', creditInr: amountInr },
            ],
      });

      appendAuditLog(
        db,
        actor,
        kycVerified ? 'ALLOCATION_ISSUED' : 'ALLOCATION_ISSUED_KYC_HELD',
        `${alloc.assigneeName} (${policy.name} • ₹${amountInr})`
      );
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

    const alloc = db.prepare('SELECT * FROM allocations WHERE id = ?').get(id) as any;
    if (!alloc) throw new HttpError(404, 'Allocation not found.');
    assertSameOrg(actor, alloc.org_id, ctx.orgId);

    const result = processAllocationRefund(db, id, {
      actor: { id: actor.id, name: actor.name },
      manual: true,
    });

    res.json({
      data: {
        clawedBackInr: result.refundAmountInr,
        status: result.status,
        refund: result.refund,
        transactionId: result.transactionId || null,
        journalReference: result.journalReference || null,
        message: result.message,
      },
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/refunds/summary', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    requireOrgAdminOrFinance(ctx.user);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: getRefundSummary(db, orgScope) });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/refunds', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    requireOrgAdminOrFinance(ctx.user);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    const q = req.query as Record<string, string | undefined>;
    res.json({
      data: listRefunds(db, {
        orgId: orgScope,
        status: q.status,
        employeeId: q.employeeId,
        policyId: q.policyId,
        treasuryWalletId: q.treasuryWalletId,
        from: q.from,
        to: q.to,
      }),
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/refunds/:id', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    requireOrgAdminOrFinance(ctx.user);
    const row = getRefundRow(db, req.params.id);
    if (!row) throw new HttpError(404, 'Refund not found.');
    if (ctx.user.role !== 'super_admin') assertSameOrg(ctx.user, row.org_id, ctx.orgId);
    res.json({ data: mapRefundRow(row, db) });
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/refunds/:id/retry', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    const row = getRefundRow(db, req.params.id);
    if (!row) throw new HttpError(404, 'Refund not found.');
    if (actor.role !== 'super_admin') assertSameOrg(actor, row.org_id, ctx.orgId);
    const result = retryRefund(db, req.params.id, { id: actor.id, name: actor.name });
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/allocations/:id/refund-preview', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    const alloc = db.prepare('SELECT * FROM allocations WHERE id = ?').get(req.params.id) as any;
    if (!alloc) throw new HttpError(404, 'Allocation not found.');
    if (actor.role === 'employee') {
      if (alloc.assignee_id !== actor.id) throw new HttpError(403, 'You can only view your own allocation refund.');
    } else if (actor.role !== 'super_admin') {
      assertSameOrg(actor, alloc.org_id, ctx.orgId);
    }
    const preview = getRefundPreview(db, req.params.id);
    const refund = getRefundByAllocationId(db, req.params.id);
    res.json({ data: { ...preview, refund: refund ? mapRefundRow(refund, db) : null } });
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
    const {
      orgId,
      title,
      vendorId,
      expiryDate,
      milestones,
      description,
      projectDetails,
      startDate,
      completionDate,
      depositDeadline,
      paymentConditions,
      disputeResolutionConditions,
      draft,
    } = req.body as {
      orgId?: string;
      title?: string;
      vendorId?: string;
      expiryDate?: string;
      milestones?: Array<{ title: string; amountInr: number; dueDate: string; percentage?: number; completionRequirements?: string; requiredDocuments?: string }>;
      description?: string;
      projectDetails?: string;
      startDate?: string;
      completionDate?: string;
      depositDeadline?: string;
      paymentConditions?: string;
      disputeResolutionConditions?: string;
      draft?: boolean;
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
    if (startDate && completionDate && new Date(completionDate) < new Date(startDate)) {
      throw new HttpError(400, 'Completion date cannot be before the start date.');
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
      const escrowId = `esc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
      const now = new Date().toISOString();
      const treasuryCandidates = db
        .prepare(
          `SELECT id FROM wallets
           WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')
           ORDER BY CASE WHEN wallet_type = 'ORG_POOL' THEN 0 ELSE 1 END, rowid ASC`
        )
        .all(effectiveOrgId) as Array<{ id: string }>;
      const fundingTreasuryWalletId = treasuryCandidates.length === 1 ? treasuryCandidates[0].id : null;
      db.prepare(`
        INSERT INTO escrows (
          id, org_id, title, vendor_id, vendor_name, total_amount_inr, released_amount_inr, locked_amount_inr,
          expiry_date, status, description, project_details, start_date, completion_date, deposit_deadline,
          payment_conditions, dispute_resolution_conditions, lifecycle_status, agreement_version,
          deposited_amount_inr, refunded_amount_inr, funding_treasury_wallet_id, funding_status, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 'locked', ?, ?, ?, ?, ?, ?, ?, 'PENDING_VENDOR_ACCEPTANCE', 1, 0, 0, ?, 'UNFUNDED', ?, ?)
      `).run(
        escrowId,
        effectiveOrgId,
        title.trim(),
        vendor.id,
        vendor.name,
        totalAmountInr,
        resolvedExpiry,
        (description || '').trim(),
        (projectDetails || '').trim(),
        startDate || '',
        completionDate || '',
        depositDeadline || '',
        (paymentConditions || '').trim(),
        (disputeResolutionConditions || '').trim(),
        fundingTreasuryWalletId,
        now,
        now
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

      if (draft) {
        db.prepare("UPDATE escrows SET lifecycle_status = 'DRAFT' WHERE id = ?").run(escrowId);
      }
      db.prepare(
        `INSERT INTO escrow_status_history (id, escrow_id, from_status, to_status, actor_id, actor_name, reason, timestamp)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`
      ).run(
        `esh-${crypto.randomUUID()}`,
        escrowId,
        draft ? 'DRAFT' : 'PENDING_VENDOR_ACCEPTANCE',
        actor.id,
        actor.name,
        draft ? 'Agreement saved as draft.' : 'Agreement created; awaiting vendor acceptance.',
        now
      );
      appendAuditLog(db, actor, 'ESCROW_AGREEMENT_CREATED', `${title.trim()} (₹${totalAmountInr})`);
      return getEscrowById(db, escrowId)!;
    })();

    res.status(201).json({ data: escrow });
  } catch (err) {
    next(err);
  }
});

financeRouter.patch('/escrows/:id', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const escrow = updateEscrowAgreement(db, req.params.id, ctx.user, req.body as any);
    res.json({ data: escrow });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/:id/submit', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const escrow = submitEscrowAgreement(db, req.params.id, ctx.user);
    res.json({ data: escrow });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/:id/cancel', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { reason } = req.body as { reason?: string };
    const escrow = cancelEscrowAgreement(db, req.params.id, ctx.user, reason || '');
    res.json({ data: escrow });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.get('/escrows/:id/release-requests', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const escrow = getEscrowById(db, req.params.id);
    if (!escrow) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role === 'vendor' && escrow.vendorId !== ctx.user.vendorId) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role !== 'vendor' && ctx.user.role !== 'super_admin' && escrow.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Escrow not found.');
    }
    res.json({ data: listEscrowReleaseRequests(db, req.params.id) });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.get('/escrows/:id/refunds', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const escrow = getEscrowById(db, req.params.id);
    if (!escrow) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role === 'vendor' && escrow.vendorId !== ctx.user.vendorId) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role !== 'vendor' && ctx.user.role !== 'super_admin' && escrow.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Escrow not found.');
    }
    res.json({ data: listEscrowRefunds(db, req.params.id) });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/:id/vendor-response', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { accept, reason } = req.body as { accept?: boolean; reason?: string };
    if (typeof accept !== 'boolean') throw new HttpError(400, 'accept must be true or false.');
    const escrow = vendorRespondToAgreement(db, req.params.id, ctx.user, accept, reason);
    res.json({ data: escrow });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/:id/fund', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { mode, idempotencyKey } = req.body as { mode?: 'SIMULATED' | 'EXTERNAL'; idempotencyKey?: string };
    const result = fundEscrow(db, req.params.id, ctx.user, { mode, idempotencyKey });
    res.json({ data: result });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/milestones/:milestoneId/release-request', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const request = requestMilestoneRelease(db, req.params.milestoneId, ctx.user);
    res.status(201).json({ data: request });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/release-requests/:id/decision', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { decision, reason } = req.body as { decision?: 'APPROVED' | 'REJECTED'; reason?: string };
    if (decision !== 'APPROVED' && decision !== 'REJECTED') throw new HttpError(400, 'decision must be APPROVED or REJECTED.');
    const request = decideReleaseRequest(db, req.params.id, ctx.user, decision, reason);
    res.json({ data: request });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/release-requests/:id/execute', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const result = executeReleaseRequest(db, req.params.id, ctx.user);
    res.json({ data: result });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.get('/escrows/:id/status-history', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const escrow = getEscrowById(db, req.params.id);
    if (!escrow) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role === 'vendor' && escrow.vendorId !== ctx.user.vendorId) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role !== 'vendor' && ctx.user.role !== 'super_admin' && escrow.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Escrow not found.');
    }
    res.json({ data: getEscrowStatusHistory(db, req.params.id) });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/:id/documents', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { category, fileName, mimeType, contentBase64 } = req.body as {
      category?: string;
      fileName?: string;
      mimeType?: string;
      contentBase64?: string;
    };
    if (!category?.trim() || !fileName || !mimeType || !contentBase64) {
      throw new HttpError(400, 'category, fileName, mimeType and contentBase64 are required.');
    }
    const doc = addEscrowDocument(db, req.params.id, ctx.user, {
      category: category.trim(),
      fileName,
      mimeType,
      contentBase64,
    });
    res.status(201).json({ data: doc });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.get('/escrows/:id/documents', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const escrow = getEscrowById(db, req.params.id);
    if (!escrow) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role === 'vendor' && escrow.vendorId !== ctx.user.vendorId) throw new HttpError(404, 'Escrow not found.');
    if (ctx.user.role !== 'vendor' && ctx.user.role !== 'super_admin' && escrow.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Escrow not found.');
    }
    res.json({ data: listEscrowDocuments(db, req.params.id) });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.get('/escrows/documents/:documentId/download', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const doc = getEscrowDocument(db, req.params.documentId);
    if (!doc) throw new HttpError(404, 'Document not found.');
    const escrow = getEscrowById(db, doc.escrow_id);
    if (!escrow) throw new HttpError(404, 'Document not found.');
    if (ctx.user.role === 'vendor' && escrow.vendorId !== ctx.user.vendorId) throw new HttpError(404, 'Document not found.');
    if (ctx.user.role !== 'vendor' && ctx.user.role !== 'super_admin' && escrow.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Document not found.');
    }
    const safeName = doc.file_name.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(Buffer.from(doc.content_base64, 'base64'));
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/:id/disputes', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { category, description, reason } = req.body as { category?: string; description?: string; reason?: string };
    const escrow = createDispute(db, req.params.id, ctx.user, { category, description, reason });
    res.status(201).json({ data: escrow });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/disputes/:disputeId/reply', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { text } = req.body as { text?: string };
    const escrow = replyToDispute(db, req.params.disputeId, ctx.user, text || '');
    res.json({ data: escrow });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/disputes/:disputeId/resolve', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { resolution, reason, nextStatus } = req.body as {
      resolution?: string;
      reason?: string;
      nextStatus?: 'IN_PROGRESS' | 'PARTIALLY_RELEASED' | 'REFUND_PENDING';
    };
    const escrow = resolveDispute(db, req.params.disputeId, ctx.user, {
      resolution: resolution || '',
      reason: reason || '',
      nextStatus,
    });
    res.json({ data: escrow });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/:id/refunds', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const { amountInr, reason } = req.body as { amountInr?: number; reason?: string };
    if (typeof amountInr !== 'number') throw new HttpError(400, 'amountInr is required.');
    const refund = requestEscrowRefund(db, req.params.id, ctx.user, amountInr, reason || '');
    res.status(201).json({ data: refund });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/refunds/:id/approve', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const refund = approveEscrowRefund(db, req.params.id, ctx.user);
    res.json({ data: refund });
  } catch (err) {
    next(toHttpError(err));
  }
});

financeRouter.post('/escrows/refunds/:id/execute', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const result = executeEscrowRefund(db, req.params.id, ctx.user);
    res.json({ data: result });
  } catch (err) {
    next(toHttpError(err));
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

    // Legacy endpoint now routes through the maker-checker release service.
    const releaseRequest = requestMilestoneRelease(db, milestoneId, actor);
    if (releaseRequest.makerId !== actor.id) {
      decideReleaseRequest(db, releaseRequest.id, actor, 'APPROVED');
      const executed = executeReleaseRequest(db, releaseRequest.id, actor);
      res.json({ data: { ...executed, requestId: releaseRequest.id } });
      return;
    }
    res.json({
      data: {
        releasedInr: 0,
        pendingApproval: true,
        request: releaseRequest,
        message: 'Release request created. A different Org Admin or Finance user must approve it.',
      },
    });
    return;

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

financeRouter.get('/reconciliation/financial', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    requireOrgAdminOrFinance(ctx.user);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: buildFinancialReconciliationReport(db, orgScope) });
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
