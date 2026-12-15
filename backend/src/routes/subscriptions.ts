import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { appendAuditLog } from '../db/repository.js';
import { HttpError, resolveAuthContext } from '../middleware/auth.js';
import {
  getReceiptById,
  getReceiptPdf,
  listReceiptsForOrg,
  mapReceiptRow,
  sendReceiptEmail,
} from '../services/subscriptionReceiptService.js';

export const subscriptionsRouter = Router();

function assertBillingAccess(actor: { role: string }): void {
  if (!['org_admin', 'finance', 'super_admin'].includes(actor.role)) {
    throw new HttpError(403, 'Only organisation administrators can access subscription billing.');
  }
}

function assertReceiptAccess(db: ReturnType<typeof getDb>, receipt: any, orgId: string, role: string): void {
  if (role !== 'super_admin' && receipt.org_id !== orgId) {
    throw new HttpError(404, 'Receipt not found.');
  }
}

subscriptionsRouter.get('/billing-history', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    assertBillingAccess(ctx.user);
    const orgId = ctx.user.role === 'super_admin' && typeof req.query.orgId === 'string'
      ? req.query.orgId
      : ctx.user.orgId;
    res.json({ data: listReceiptsForOrg(db, orgId) });
  } catch (err) {
    next(err);
  }
});

subscriptionsRouter.get('/receipts/:receiptId', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    assertBillingAccess(ctx.user);
    const receipt = getReceiptById(db, req.params.receiptId);
    if (!receipt) throw new HttpError(404, 'Receipt not found.');
    assertReceiptAccess(db, receipt, ctx.user.orgId, ctx.user.role);
    res.json({ data: mapReceiptRow(receipt, db) });
  } catch (err) {
    next(err);
  }
});

subscriptionsRouter.get('/receipts/:receiptId/download', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    assertBillingAccess(ctx.user);
    const receipt = getReceiptById(db, req.params.receiptId);
    if (!receipt) throw new HttpError(404, 'Receipt not found.');
    assertReceiptAccess(db, receipt, ctx.user.orgId, ctx.user.role);
    const pdf = getReceiptPdf(db, req.params.receiptId);
    if (!pdf) throw new HttpError(404, 'Receipt PDF not available.');
    appendAuditLog(
      db,
      ctx.user,
      'SUBSCRIPTION_RECEIPT_DOWNLOADED',
      `${receipt.receipt_number} • ${receipt.razorpay_payment_id}`,
      'platform'
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pdf.fileName.replace(/["\r\n]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf.buffer);
  } catch (err) {
    next(err);
  }
});

subscriptionsRouter.post('/receipts/:receiptId/resend', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    assertBillingAccess(ctx.user);
    if (ctx.user.role !== 'org_admin' && ctx.user.role !== 'super_admin') {
      throw new HttpError(403, 'Only organisation administrators can resend receipts.');
    }
    const receipt = getReceiptById(db, req.params.receiptId);
    if (!receipt) throw new HttpError(404, 'Receipt not found.');
    assertReceiptAccess(db, receipt, ctx.user.orgId, ctx.user.role);
    void sendReceiptEmail(db, receipt.id, { id: ctx.user.id, name: ctx.user.name }).then((result) => {
      res.json({ data: { sent: result.sent, error: result.error || null } });
    });
  } catch (err) {
    next(err);
  }
});
