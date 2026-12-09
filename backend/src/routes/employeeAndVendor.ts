import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  adjustWalletBalance,
  appendAuditLog,
  applyAccountDeltas,
  createUserSavedView,
  deleteUserSavedView,
  getAccountNamesMap,
  getAuditLogs,
  getEscrowById,
  getExpenseReceipts,
  getNotifications,
  getPlatformSettings,
  getPolicyById,
  getReferenceData,
  getSupportTickets,
  getTransactionById,
  getUserPreferences,
  getUserSavedViews,
  mapExpenseReceiptRow,
  mapSupportTicketRow,
  upsertUserPreferences,
} from '../db/repository.js';
import {
  HttpError,
  assertSameOrg,
  requireOrgAdminOrFinance,
  resolveActor,
  resolveAuthContext,
} from '../middleware/auth.js';
import type { Allocation, Role } from '../types.js';
import { verifyAuditChain } from '../utils/hash.js';
import { evaluatePaymentRules } from '../utils/rulesEngine.js';

export const employeeAndVendorRouter = Router();

employeeAndVendorRouter.get('/reference-data', (req, res, next) => {
  try {
    const db = getDb();
    resolveActor(db, req);
    res.json({ data: getReferenceData(db) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.get('/notifications', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const roleParam = req.query.role as Role | undefined;
    res.json({ data: getNotifications(db, roleParam || actor.role) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/payments/authorize', (req, res, next) => {
  try {
    const db = getDb();
    const { allocationId, merchantName, mcc, location, amountInr, idempotencyKey } = req.body as {
      allocationId?: string;
      merchantName?: string;
      mcc?: string;
      location?: string;
      amountInr?: number;
      idempotencyKey?: string;
    };

    if (!allocationId || !merchantName || !mcc || !location || typeof amountInr !== 'number' || !idempotencyKey) {
      throw new HttpError(400, 'allocationId, merchantName, mcc, location, amountInr, and idempotencyKey are required.');
    }

    const existingRow = db.prepare('SELECT id FROM transactions WHERE idempotency_key = ?').get(idempotencyKey) as
      | { id: string }
      | undefined;
    if (existingRow) {
      res.json({ data: getTransactionById(db, existingRow.id) });
      return;
    }

    const actor = resolveActor(db, req);
    const settings = getPlatformSettings(db);
    const accountNames = getAccountNamesMap(db);
    const mccRow = db.prepare('SELECT label FROM mcc_catalog WHERE code = ?').get(mcc) as { label: string } | undefined;

    const txnId = db.transaction(() => {
      const allocRow = db.prepare('SELECT * FROM allocations WHERE id = ?').get(allocationId) as any;
      if (!allocRow) throw new HttpError(404, 'Allocation not found.');

      const alloc: Allocation = {
        id: allocRow.id,
        orgId: allocRow.org_id,
        policyId: allocRow.policy_id,
        policyName: allocRow.policy_name,
        walletId: allocRow.wallet_id,
        assigneeId: allocRow.assignee_id,
        assigneeName: allocRow.assignee_name,
        amountInr: allocRow.amount_inr,
        remainingInr: allocRow.remaining_inr,
        expiresAt: allocRow.expires_at,
        autoRefundScheduled: Boolean(allocRow.auto_refund_scheduled),
        rulesHash: allocRow.rules_hash,
        status: allocRow.status,
      };

      const policy = getPolicyById(db, alloc.policyId);
      if (!policy) throw new HttpError(404, 'Policy for allocation not found.');

      const evaluation = evaluatePaymentRules({
        policy,
        allocation: alloc,
        actor,
        merchantName,
        mcc,
        location,
        amountInr,
      });

      const txnCount = (db.prepare('SELECT COUNT(*) AS cnt FROM transactions').get() as { cnt: number }).cnt;
      const voucherNo = `RV-${new Date().getFullYear()}-${String(txnCount + 1).padStart(4, '0')}`;
      const gstInr = evaluation.decision === 'passed' ? Math.round(amountInr * settings.defaultSpendGstRate) : 0;
      const id = `txn-${Date.now().toString(36)}`;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO transactions (id, org_id, voucher_no, type, actor_id, actor_name, allocation_id, counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr, decision, reason_code, reason_explanation, failed_rule, rule_results_json, erp_sync_status, idempotency_key, timestamp, proof_uploaded)
        VALUES (?, ?, ?, 'spend', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', ?, ?, 0)
      `).run(
        id,
        policy.orgId,
        voucherNo,
        actor.id,
        actor.name,
        alloc.id,
        merchantName,
        mcc,
        mccRow?.label || `MCC ${mcc}`,
        location,
        amountInr,
        gstInr,
        evaluation.decision,
        evaluation.reasonCode,
        evaluation.reasonExplanation,
        evaluation.failedRule ?? null,
        JSON.stringify(evaluation.ruleResults),
        idempotencyKey,
        now
      );

      if (evaluation.decision === 'passed') {
        const insertLine = db.prepare(`
          INSERT INTO transaction_ledger_lines (id, transaction_id, account_code, account_name, debit_inr, credit_inr)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        insertLine.run(`ll-${Date.now()}-1`, id, '5101', accountNames['5101'] || 'Travel & Business Expense', amountInr - gstInr, 0);
        insertLine.run(`ll-${Date.now()}-2`, id, '1405', accountNames['1405'] || 'Input GST Credit', gstInr, 0);
        insertLine.run(`ll-${Date.now()}-3`, id, '1102', accountNames['1102'] || 'Employee Tagged e₹ Wallet', 0, amountInr);

        db.prepare('UPDATE allocations SET remaining_inr = MAX(0, remaining_inr - ?) WHERE id = ?').run(
          amountInr,
          alloc.id
        );
        db.prepare('UPDATE policies SET spent_inr = spent_inr + ? WHERE id = ?').run(amountInr, policy.id);
        adjustWalletBalance(db, alloc.walletId, -amountInr, { clampZero: true });

        applyAccountDeltas(db, [
          { code: '5101', debitDelta: amountInr - gstInr },
          { code: '1405', debitDelta: gstInr },
          { code: '1102', creditDelta: amountInr },
        ]);
      }

      appendAuditLog(
        db,
        actor,
        evaluation.decision === 'passed' ? 'TXN_AUTHORIZED' : 'TXN_DECLINED',
        `${voucherNo} • ${merchantName} (${evaluation.reasonCode})`
      );

      return id;
    })();

    res.status(201).json({ data: getTransactionById(db, txnId) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/transactions/:id/proof', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { proofFileName, proofNotes } = req.body as {
      proofFileName?: string;
      proofNotes?: string;
    };

    const existing = getTransactionById(db, id);
    if (!existing) throw new HttpError(404, 'Transaction not found.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'super_admin' && existing.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Transaction not found.');
    }
    if (actor.role === 'employee' && existing.actorId !== actor.id) {
      throw new HttpError(403, 'You can only upload proof for your own transactions.');
    }
    const fileName = proofFileName?.trim();
    if (!fileName) throw new HttpError(400, 'Receipt file name is required.');

    db.transaction(() => {
      db.prepare('UPDATE transactions SET proof_uploaded = 1, proof_file_name = ?, proof_notes = ? WHERE id = ?').run(
        fileName,
        proofNotes || null,
        id
      );
      appendAuditLog(db, actor, 'PROOF_UPLOADED', `${existing.voucherNo} (${fileName})`);
    })();

    res.json({ data: getTransactionById(db, id) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/escrows/milestones/:milestoneId/submit', (req, res, next) => {
  try {
    const db = getDb();
    const { milestoneId } = req.params;
    const { invoiceNumber, grnFileName } = req.body as {
      invoiceNumber?: string;
      grnFileName?: string;
    };

    if (!invoiceNumber?.trim()) {
      throw new HttpError(400, 'Invoice number is required.');
    }

    const ms = db.prepare('SELECT * FROM escrow_milestones WHERE id = ?').get(milestoneId) as any;
    if (!ms) throw new HttpError(404, 'Milestone not found.');
    if (ms.status === 'released') throw new HttpError(400, 'Milestone is already released.');

    const escrowForMs = getEscrowById(db, ms.escrow_id);
    if (!escrowForMs) throw new HttpError(404, 'Escrow not found.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role === 'vendor') {
      if (escrowForMs.vendorId !== actor.vendorId) {
        throw new HttpError(404, 'Milestone not found.');
      }
    } else if (actor.role !== 'super_admin' && escrowForMs.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Milestone not found.');
    }
    const now = new Date().toISOString();
    const file = grnFileName?.trim();
    if (!file) throw new HttpError(400, 'Signed GRN proof file is required.');

    db.transaction(() => {
      db.prepare(`
        UPDATE escrow_milestones
        SET status = 'submitted', invoice_number = ?, grn_file_name = ?, submitted_at = ?
        WHERE id = ?
      `).run(invoiceNumber.trim(), file, now, milestoneId);
      appendAuditLog(db, actor, 'ESCROW_MILESTONE_SUBMITTED', `${ms.title} (${invoiceNumber.trim()})`);
    })();

    res.json({ data: getEscrowById(db, ms.escrow_id) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/escrows/disputes/:disputeId/reply', (req, res, next) => {
  try {
    const db = getDb();
    const { disputeId } = req.params;
    const { text } = req.body as { text?: string };
    if (!text?.trim()) throw new HttpError(400, 'Reply message cannot be empty.');

    const dispute = db.prepare('SELECT * FROM escrow_disputes WHERE id = ?').get(disputeId) as any;
    if (!dispute) throw new HttpError(404, 'Dispute not found.');

    const disputeEscrow = getEscrowById(db, dispute.escrow_id);
    if (!disputeEscrow) throw new HttpError(404, 'Dispute not found.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role === 'vendor') {
      if (disputeEscrow.vendorId !== actor.vendorId) {
        throw new HttpError(404, 'Dispute not found.');
      }
    } else if (actor.role !== 'super_admin' && disputeEscrow.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Dispute not found.');
    }
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO escrow_dispute_messages (dispute_id, sender, role, text, timestamp)
        VALUES (?, ?, ?, ?, ?)
      `).run(disputeId, actor.name, actor.role, text.trim(), now);
      appendAuditLog(db, actor, 'ESCROW_DISPUTE_REPLY', dispute.reason);
    })();

    res.json({ data: getEscrowById(db, dispute.escrow_id) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.patch('/notifications/:id/read', (req, res, next) => {
  try {
    const db = getDb();
    resolveActor(db, req);
    const { id } = req.params;
    const { read } = req.body as { read?: boolean };

    const existing = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'Notification not found.');

    const nextRead = typeof read === 'boolean' ? read : !Boolean(existing.read);
    db.prepare('UPDATE notifications SET read = ? WHERE id = ?').run(nextRead ? 1 : 0, id);

    const updated = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as any;
    res.json({
      data: {
        id: updated.id,
        title: updated.title,
        message: updated.message,
        targetRoles: JSON.parse(updated.target_roles_json),
        read: Boolean(updated.read),
        timestamp: updated.timestamp,
      },
    });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/notifications/mark-all-read', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const { role } = req.body as { role?: string };
    const targetRole = role || actor.role;

    const rows = db.prepare('SELECT id, target_roles_json FROM notifications').all() as any[];
    const stmt = db.prepare('UPDATE notifications SET read = 1 WHERE id = ?');
    db.transaction(() => {
      for (const r of rows) {
        const roles = JSON.parse(r.target_roles_json) as string[];
        if (roles.includes(targetRole)) {
          stmt.run(r.id);
        }
      }
    })();

    res.json({ data: { markedRead: true } });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.get('/audit-logs', (req, res, next) => {
  try {
    const db = getDb();
    resolveActor(db, req);
    const scope = req.query.scope === 'platform' || req.query.scope === 'org' ? req.query.scope : undefined;
    res.json({ data: getAuditLogs(db, scope) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.get('/audit-logs/verify', (req, res, next) => {
  try {
    const db = getDb();
    resolveActor(db, req);
    const logs = getAuditLogs(db);
    res.json({ data: verifyAuditChain(logs) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.get('/preferences', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    res.json({
      data: {
        preferences: getUserPreferences(db, actor.id),
        savedViews: getUserSavedViews(db, actor.id),
      },
    });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.put('/preferences', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const body = (req.body || {}) as {
      theme?: 'light' | 'dark';
      orgTagline?: string;
      notifyPolicyApprovals?: boolean;
      notifyEscrowUpdates?: boolean;
      notifyExpiryAlerts?: boolean;
    };
    const preferences = upsertUserPreferences(db, actor.id, body);
    res.json({ data: { preferences } });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.get('/preferences/views', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const tableKey = typeof req.query.tableKey === 'string' ? req.query.tableKey : undefined;
    res.json({ data: getUserSavedViews(db, actor.id, tableKey) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/preferences/views', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const { tableKey, name, tabIndex, searchQuery } = (req.body || {}) as {
      tableKey?: string;
      name?: string;
      tabIndex?: number;
      searchQuery?: string;
    };
    if (!tableKey?.trim()) {
      throw new HttpError(400, 'tableKey is required.');
    }
    const created = createUserSavedView(db, actor.id, {
      tableKey: tableKey.trim(),
      name,
      tabIndex: Number.isFinite(tabIndex) ? Number(tabIndex) : 0,
      searchQuery: typeof searchQuery === 'string' ? searchQuery : '',
    });
    res.status(201).json({ data: created });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.delete('/preferences/views/:id', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const deleted = deleteUserSavedView(db, actor.id, req.params.id);
    if (!deleted) {
      throw new HttpError(404, 'Saved view not found.');
    }
    res.json({ data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// SAP Concur–style Receipt Capture & Expense Reports
// ============================================================================

employeeAndVendorRouter.get('/employee/receipts', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const orgScope = actor.role === 'super_admin' ? undefined : actor.orgId;
    const all = getExpenseReceipts(db, orgScope);
    const filtered = actor.role === 'employee' ? all.filter((r) => r.userId === actor.id) : all;
    res.json({ data: filtered });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/employee/receipts', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const {
      transactionId,
      expenseType,
      merchantName,
      receiptDate,
      amountInr,
      gstInr,
      invoiceNumber,
      paymentMethod,
      fileName,
      fileSizeBytes,
      mimeType,
      previewDataUrl,
      notes,
      submitImmediately,
    } = (req.body || {}) as {
      transactionId?: string | null;
      expenseType?: string;
      merchantName?: string;
      receiptDate?: string;
      amountInr?: number;
      gstInr?: number;
      invoiceNumber?: string;
      paymentMethod?: 'programmable_erupee' | 'out_of_pocket';
      fileName?: string;
      fileSizeBytes?: number;
      mimeType?: string;
      previewDataUrl?: string | null;
      notes?: string;
      submitImmediately?: boolean;
    };

    const cleanFileName = fileName?.trim();
    if (!cleanFileName) throw new HttpError(400, 'Receipt file is required.');
    const cleanMerchant = merchantName?.trim();
    if (!cleanMerchant) throw new HttpError(400, 'Merchant or vendor name is required.');
    if (typeof amountInr !== 'number' || !Number.isFinite(amountInr) || amountInr <= 0) {
      throw new HttpError(400, 'Amount must be greater than ₹0.');
    }

    const cleanTxnId = transactionId?.trim() || null;
    if (cleanTxnId) {
      const existingTxn = getTransactionById(db, cleanTxnId);
      if (!existingTxn) throw new HttpError(404, 'Linked transaction not found.');
    }

    const id = `rcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const status = submitImmediately ? 'submitted' : cleanTxnId ? 'attached' : 'available';
    const resolvedMethod =
      paymentMethod === 'out_of_pocket' || paymentMethod === 'programmable_erupee'
        ? paymentMethod
        : cleanTxnId
          ? 'programmable_erupee'
          : 'out_of_pocket';

    db.transaction(() => {
      db.prepare(`
        INSERT INTO expense_receipts (
          id, org_id, user_id, user_name, transaction_id, expense_type, merchant_name,
          receipt_date, amount_inr, gst_inr, invoice_number, payment_method,
          file_name, file_size_bytes, mime_type, preview_data_url, notes, status, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        actor.orgId,
        actor.id,
        actor.name,
        cleanTxnId,
        expenseType?.trim() || 'Other Business Expense',
        cleanMerchant,
        receiptDate?.trim() || now.slice(0, 10),
        amountInr,
        typeof gstInr === 'number' && Number.isFinite(gstInr) && gstInr >= 0 ? gstInr : 0,
        invoiceNumber?.trim() || null,
        resolvedMethod,
        cleanFileName,
        typeof fileSizeBytes === 'number' && Number.isFinite(fileSizeBytes) ? fileSizeBytes : 0,
        mimeType?.trim() || null,
        previewDataUrl || null,
        notes?.trim() || null,
        status,
        now
      );

      if (cleanTxnId) {
        db.prepare('UPDATE transactions SET proof_uploaded = 1, proof_file_name = ?, proof_notes = ? WHERE id = ?').run(
          cleanFileName,
          notes?.trim() || invoiceNumber?.trim() || null,
          cleanTxnId
        );
      }

      if (status === 'submitted') {
        db.prepare(`
          INSERT INTO notifications (id, title, message, target_roles_json, read, timestamp)
          VALUES (?, ?, ?, ?, 0, ?)
        `).run(
          `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          'Expense Report Awaiting Review',
          `${actor.name} submitted ${cleanMerchant} (₹${amountInr}) for verification.`,
          JSON.stringify(['org_admin', 'finance']),
          now
        );
      }
      appendAuditLog(
        db,
        actor,
        status === 'submitted' ? 'EXPENSE_REPORT_SUBMITTED' : 'RECEIPT_UPLOADED',
        `${cleanMerchant} • ${cleanFileName} (₹${amountInr})`
      );
    })();

    const row = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id);
    res.status(201).json({ data: mapExpenseReceiptRow(row) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/employee/receipts/:id/link', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const { id } = req.params;
    const { transactionId } = (req.body || {}) as { transactionId?: string };

    const receipt = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id) as any;
    if (!receipt) throw new HttpError(404, 'Receipt not found.');
    if (receipt.user_id !== actor.id && actor.role === 'employee') {
      throw new HttpError(403, 'You can only link your own receipts.');
    }
    if (!transactionId?.trim()) throw new HttpError(400, 'transactionId is required.');

    const txn = getTransactionById(db, transactionId.trim());
    if (!txn) throw new HttpError(404, 'Transaction not found.');

    db.transaction(() => {
      const nextStatus = receipt.status === 'submitted' || receipt.status === 'approved' ? receipt.status : 'attached';
      db.prepare('UPDATE expense_receipts SET transaction_id = ?, payment_method = ?, status = ? WHERE id = ?').run(
        txn.id,
        'programmable_erupee',
        nextStatus,
        id
      );
      db.prepare('UPDATE transactions SET proof_uploaded = 1, proof_file_name = ?, proof_notes = ? WHERE id = ?').run(
        receipt.file_name,
        receipt.notes || receipt.invoice_number || null,
        txn.id
      );
      appendAuditLog(db, actor, 'PROOF_UPLOADED', `${txn.voucherNo} (${receipt.file_name})`);
    })();

    const updated = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id);
    res.json({ data: mapExpenseReceiptRow(updated) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/employee/receipts/:id/submit', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const { id } = req.params;

    const receipt = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id) as any;
    if (!receipt) throw new HttpError(404, 'Receipt not found.');
    if (receipt.user_id !== actor.id && actor.role === 'employee') {
      throw new HttpError(403, 'You can only submit your own receipts.');
    }
    if (receipt.status === 'submitted' || receipt.status === 'approved') {
      throw new HttpError(400, 'Receipt has already been submitted for review.');
    }

    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`
        UPDATE expense_receipts
        SET status = 'submitted', reviewed_by = NULL, reviewed_by_name = NULL, reviewed_at = NULL, review_note = NULL
        WHERE id = ?
      `).run(id);
      db.prepare(`
        INSERT INTO notifications (id, title, message, target_roles_json, read, timestamp)
        VALUES (?, ?, ?, ?, 0, ?)
      `).run(
        `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        'Expense Report Awaiting Review',
        `${receipt.user_name} submitted ${receipt.merchant_name} (₹${receipt.amount_inr}) for verification.`,
        JSON.stringify(['org_admin', 'finance']),
        now
      );
      appendAuditLog(
        db,
        actor,
        'EXPENSE_REPORT_SUBMITTED',
        `${receipt.merchant_name} • ${receipt.file_name} (₹${receipt.amount_inr})`
      );
    })();

    const updated = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id);
    res.json({ data: mapExpenseReceiptRow(updated) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/employee/receipts/:id/decision', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);

    const { id } = req.params;
    const { decision, note } = (req.body || {}) as {
      decision?: 'approved' | 'rejected';
      note?: string;
    };
    if (decision !== 'approved' && decision !== 'rejected') {
      throw new HttpError(400, 'Decision must be "approved" or "rejected".');
    }

    const receipt = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id) as any;
    if (!receipt) throw new HttpError(404, 'Expense report not found.');
    assertSameOrg(actor, receipt.org_id, ctx.orgId);
    if (receipt.status !== 'submitted') {
      throw new HttpError(400, 'Only submitted expense reports can be reviewed.');
    }
    if (decision === 'rejected' && !note?.trim()) {
      throw new HttpError(400, 'Please add a review note when rejecting an expense report.');
    }

    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`
        UPDATE expense_receipts
        SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, review_note = ?
        WHERE id = ?
      `).run(decision, actor.id, actor.name, now, note?.trim() || null, id);
      appendAuditLog(
        db,
        actor,
        decision === 'approved' ? 'EXPENSE_REPORT_APPROVED' : 'EXPENSE_REPORT_REJECTED',
        `${receipt.merchant_name} • ${receipt.file_name} (₹${receipt.amount_inr})${note?.trim() ? ` — ${note.trim()}` : ''}`
      );
    })();

    const updated = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id);
    res.json({ data: mapExpenseReceiptRow(updated) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.delete('/employee/receipts/:id', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const { id } = req.params;

    const receipt = db.prepare('SELECT * FROM expense_receipts WHERE id = ?').get(id) as any;
    if (!receipt) throw new HttpError(404, 'Receipt not found.');
    if (receipt.user_id !== actor.id && actor.role === 'employee') {
      throw new HttpError(403, 'You can only delete your own receipts.');
    }
    if (receipt.status === 'submitted' || receipt.status === 'approved') {
      throw new HttpError(400, 'Submitted or approved expense reports cannot be deleted.');
    }

    db.prepare('DELETE FROM expense_receipts WHERE id = ?').run(id);
    res.json({ data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// Support Tickets (Raise & Track Issues -> Super Admin Queue)
// ============================================================================

employeeAndVendorRouter.get('/support/tickets', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    res.json({ data: getSupportTickets(db, actor) });
  } catch (err) {
    next(err);
  }
});

employeeAndVendorRouter.post('/support/tickets', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    const { category, priority, subject, description } = (req.body || {}) as {
      category?: string;
      priority?: 'low' | 'medium' | 'high' | 'critical';
      subject?: string;
      description?: string;
    };

    const cleanSubject = subject?.trim();
    const cleanDesc = description?.trim();
    if (!cleanSubject) throw new HttpError(400, 'Issue subject is required.');
    if (!cleanDesc) throw new HttpError(400, 'Issue description is required.');

    const validPriorities = new Set(['low', 'medium', 'high', 'critical']);
    const resolvedPriority = priority && validPriorities.has(priority) ? priority : 'medium';
    const cleanCategory = category?.trim() || 'Other';

    const orgRow = db.prepare('SELECT name FROM orgs WHERE id = ?').get(actor.orgId) as { name: string } | undefined;
    const orgName = orgRow?.name || 'Workspace';

    const id = `tkt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();

    const createdId = db.transaction(() => {
      const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM support_tickets').get() as { cnt: number };
      const ticketNo = `TKT-${1001 + countRow.cnt}`;

      db.prepare(`
        INSERT INTO support_tickets (
          id, ticket_no, org_id, org_name, reporter_id, reporter_name, reporter_role,
          category, priority, subject, description, status, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
      `).run(
        id,
        ticketNo,
        actor.orgId,
        orgName,
        actor.id,
        actor.name,
        actor.role,
        cleanCategory,
        resolvedPriority,
        cleanSubject,
        cleanDesc,
        now,
        now
      );

      db.prepare(`
        INSERT INTO notifications (id, title, message, target_roles_json, read, timestamp)
        VALUES (?, ?, ?, ?, 0, ?)
      `).run(
        `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        `New [${resolvedPriority.toUpperCase()}] Ticket ${ticketNo}`,
        `${actor.name} (${orgName}): ${cleanSubject}`,
        JSON.stringify(['super_admin']),
        now
      );

      appendAuditLog(
        db,
        actor,
        'SUPPORT_TICKET_RAISED',
        `${ticketNo} [${resolvedPriority.toUpperCase()}] ${cleanSubject}`,
        'platform'
      );

      return id;
    })();

    const row = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(createdId);
    res.status(201).json({ data: mapSupportTicketRow(row) });
  } catch (err) {
    next(err);
  }
});
