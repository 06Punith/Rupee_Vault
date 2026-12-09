import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  appendAuditLog,
  getAuditLogs,
  getDeploymentTiers,
  getOrgById,
  getOrgs,
  getPlans,
  getPlatformInvoices,
  getPlatformSettings,
  getSubscriptionOrders,
  getSupportTickets,
  mapOrgRow,
  mapSupportTicketRow,
} from '../db/repository.js';
import { HttpError, requireRoles, resolveActor } from '../middleware/auth.js';

export const platformRouter = Router();

platformRouter.get('/orgs', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireRoles(actor, 'super_admin');
    res.json({ data: getOrgs(db) });
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/orgs/:id', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireRoles(actor, 'super_admin');
    const org = getOrgById(db, req.params.id);
    if (!org) throw new HttpError(404, 'Organisation not found.');
    res.json({ data: org });
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/plans', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireRoles(actor, 'super_admin');
    res.json({ data: getPlans(db) });
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/billing', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireRoles(actor, 'super_admin');
    const invoices = getPlatformInvoices(db);
    const settings = getPlatformSettings(db);
    const subscriptionOrders = getSubscriptionOrders(db);
    res.json({
      data: {
        platformInvoices: invoices,
        subscriptionOrders,
        settings,
      },
    });
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/subscriptions', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Super Admin can view platform subscription orders.');
    }
    res.json({
      data: {
        subscriptionOrders: getSubscriptionOrders(db),
        platformInvoices: getPlatformInvoices(db),
      },
    });
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/audit-logs', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireRoles(actor, 'super_admin');
    const scopeParam = typeof req.query.scope === 'string' ? req.query.scope : undefined;
    const scope =
      scopeParam === 'platform' || scopeParam === 'org'
        ? scopeParam
        : actor.role === 'super_admin'
          ? undefined
          : 'platform';
    res.json({ data: getAuditLogs(db, scope) });
  } catch (err) {
    next(err);
  }
});

platformRouter.patch('/orgs/:id/status', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireRoles(actor, 'super_admin');

    const { id } = req.params;
    const { status } = req.body as { status?: 'active' | 'suspended' };
    if (status !== 'active' && status !== 'suspended') {
      throw new HttpError(400, 'Status must be "active" or "suspended".');
    }

    const existing = db.prepare('SELECT * FROM orgs WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'Organisation not found.');

    db.transaction(() => {
      db.prepare('UPDATE orgs SET status = ? WHERE id = ?').run(status, id);
      appendAuditLog(
        db,
        actor,
        status === 'suspended' ? 'ORG_SUSPENDED' : 'ORG_ACTIVATED',
        existing.name,
        'platform'
      );
    })();

    const updated = db.prepare('SELECT * FROM orgs WHERE id = ?').get(id) as any;
    res.json({ data: mapOrgRow(updated) });
  } catch (err) {
    next(err);
  }
});

platformRouter.patch('/orgs/:id/plan', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Super Admin can change an organisation subscription plan.');
    }

    const { id } = req.params;
    const { planId } = req.body as { planId?: string };
    if (!planId?.trim()) {
      throw new HttpError(400, 'planId is required.');
    }

    const existing = db.prepare('SELECT * FROM orgs WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'Organisation not found.');

    const plans = getPlans(db);
    const nextPlan = plans.find((p) => p.id === planId.trim());
    if (!nextPlan) throw new HttpError(404, 'Target subscription plan not found.');

    const prevPlan = plans.find((p) => p.id === existing.plan_id);
    const latestOrder = db
      .prepare('SELECT deployment_tier FROM onboarding_orders WHERE org_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(id) as { deployment_tier?: string } | undefined;
    const tiers = getDeploymentTiers(db);
    const matchedTier = latestOrder?.deployment_tier
      ? tiers.find((t) => t.id === latestOrder.deployment_tier)
      : undefined;
    const multiplier = matchedTier?.priceMultiplier || 1;
    const nextMrrInr = Math.round(nextPlan.monthlyPriceInr * multiplier);

    db.transaction(() => {
      db.prepare('UPDATE orgs SET plan_id = ?, seat_limit = ?, mrr_inr = ? WHERE id = ?').run(
        nextPlan.id,
        nextPlan.maxUsers,
        nextMrrInr,
        id
      );
      appendAuditLog(
        db,
        actor,
        'ORG_PLAN_CHANGED',
        `${existing.name}: ${prevPlan?.name || existing.plan_id} → ${nextPlan.name} (₹${nextMrrInr}/mo • ${nextPlan.maxUsers} seats)`,
        'platform'
      );
    })();

    const updated = db.prepare('SELECT * FROM orgs WHERE id = ?').get(id) as any;
    res.json({ data: mapOrgRow(updated) });
  } catch (err) {
    next(err);
  }
});

platformRouter.post('/plans', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Super Admin can create subscription plans.');
    }

    const { name, monthlyPriceInr, annualPriceInr, maxUsers, perTxnFeeInr, features } = req.body as {
      name?: string;
      monthlyPriceInr?: number;
      annualPriceInr?: number;
      maxUsers?: number;
      perTxnFeeInr?: number;
      features?: string[];
    };

    const trimmedName = (name || '').trim();
    if (!trimmedName) {
      throw new HttpError(400, 'Plan name is required.');
    }
    const existingPlans = getPlans(db);
    if (existingPlans.some((p) => p.name.toLowerCase() === trimmedName.toLowerCase())) {
      throw new HttpError(409, `A plan named "${trimmedName}" already exists.`);
    }

    const monthly = Number(monthlyPriceInr);
    const annual = Number(annualPriceInr);
    const seats = Math.round(Number(maxUsers));
    const txnFee = Number(perTxnFeeInr);
    if (!Number.isFinite(monthly) || monthly < 0) {
      throw new HttpError(400, 'Valid non-negative monthly price is required.');
    }
    if (!Number.isFinite(annual) || annual < 0) {
      throw new HttpError(400, 'Valid non-negative annual price is required.');
    }
    if (!Number.isFinite(seats) || seats < 1) {
      throw new HttpError(400, 'Max users must be at least 1.');
    }
    if (!Number.isFinite(txnFee) || txnFee < 0) {
      throw new HttpError(400, 'Valid non-negative per-transaction fee is required.');
    }

    const cleanedFeatures = Array.isArray(features)
      ? features.map((f) => String(f).trim()).filter(Boolean)
      : [];
    const slug = trimmedName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'custom';
    const planId = `plan-${slug}-${crypto.randomBytes(2).toString('hex')}`;

    db.transaction(() => {
      db.prepare(`
        INSERT INTO plans (id, name, monthly_price_inr, annual_price_inr, max_users, per_txn_fee_inr, features_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(planId, trimmedName, monthly, annual, seats, txnFee, JSON.stringify(cleanedFeatures));
      appendAuditLog(
        db,
        actor,
        'PLAN_CREATED',
        `${trimmedName} (₹${monthly}/mo • ₹${annual}/yr • ${seats} users • ₹${txnFee}/txn)`,
        'platform'
      );
    })();

    const created = getPlans(db).find((p) => p.id === planId);
    res.status(201).json({ data: created });
  } catch (err) {
    next(err);
  }
});

platformRouter.put('/plans/:id', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const actor = resolveActor(db, req);
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Super Admin can update SaaS plans.');
    }

    const existing = db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'Plan not found.');

    const { name, monthlyPriceInr, annualPriceInr, maxUsers, perTxnFeeInr, features } = req.body as {
      name?: string;
      monthlyPriceInr?: number;
      annualPriceInr?: number;
      maxUsers?: number;
      perTxnFeeInr?: number;
      features?: string[];
    };

    const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
    const nextMonthly =
      typeof monthlyPriceInr === 'number' && Number.isFinite(monthlyPriceInr) && monthlyPriceInr >= 0
        ? monthlyPriceInr
        : Number(existing.monthly_price_inr);
    const nextAnnual =
      typeof annualPriceInr === 'number' && Number.isFinite(annualPriceInr) && annualPriceInr >= 0
        ? annualPriceInr
        : Number(existing.annual_price_inr);
    const nextMaxUsers =
      typeof maxUsers === 'number' && Number.isFinite(maxUsers) && maxUsers >= 1
        ? Math.round(maxUsers)
        : Number(existing.max_users);
    const nextFee =
      typeof perTxnFeeInr === 'number' && Number.isFinite(perTxnFeeInr) && perTxnFeeInr >= 0
        ? perTxnFeeInr
        : Number(existing.per_txn_fee_inr);
    const nextFeatures = Array.isArray(features) ? features : JSON.parse(existing.features_json);

    db.transaction(() => {
      db.prepare(`
        UPDATE plans
        SET name = ?, monthly_price_inr = ?, annual_price_inr = ?, max_users = ?, per_txn_fee_inr = ?, features_json = ?
        WHERE id = ?
      `).run(nextName, nextMonthly, nextAnnual, nextMaxUsers, nextFee, JSON.stringify(nextFeatures), id);
      appendAuditLog(
        db,
        actor,
        'PLAN_UPDATED',
        `${nextName} (₹${nextMonthly}/mo • ${nextMaxUsers} users • ₹${nextFee}/txn)`,
        'platform'
      );
    })();

    const updated = getPlans(db).find((p) => p.id === id);
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

platformRouter.put('/settings', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireRoles(actor, 'super_admin');
    const body = (req.body || {}) as Record<string, unknown>;

    const numericKeys = [
      'defaultPerTxnFeeInr',
      'defaultSpendGstRate',
      'defaultEscrowGstRate',
      'minTopupInr',
      'maxTestTopupInr',
      'otpExpirySeconds',
      'sessionTtlDays',
      'expiringSoonThresholdDays',
      'defaultAllocationValidityDays',
      'defaultEscrowExpiryDays',
      'defaultMilestoneDueDays',
    ];

    const updates: Array<[string, string]> = [];
    for (const key of numericKeys) {
      if (body[key] !== undefined) {
        const val = Number(body[key]);
        if (!Number.isFinite(val) || val < 0) {
          throw new HttpError(400, `Valid non-negative number required for ${key}.`);
        }
        updates.push([key, String(val)]);
      }
    }
    if (typeof body.testMode === 'boolean') {
      updates.push(['testMode', String(body.testMode)]);
    }

    if (updates.length === 0) {
      throw new HttpError(400, 'At least one valid setting field is required.');
    }

    const upsert = db.prepare(
      'INSERT INTO platform_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    db.transaction(() => {
      for (const [k, v] of updates) {
        upsert.run(k, v);
      }
      const summary = updates.map(([k, v]) => `${k}=${v}`).join(', ');
      appendAuditLog(db, actor, 'PLATFORM_SETTINGS_UPDATED', summary, 'platform');
    })();

    res.json({ data: getPlatformSettings(db) });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// Super Admin Ticket Tracking & Resolution
// ============================================================================

platformRouter.get('/tickets', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Super Admin can access platform ticket tracking.');
    }
    res.json({ data: getSupportTickets(db, actor) });
  } catch (err) {
    next(err);
  }
});

platformRouter.patch('/tickets/:id', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Super Admin can update or solve support tickets.');
    }

    const { id } = req.params;
    const { status, resolutionNote } = (req.body || {}) as {
      status?: 'open' | 'in_progress' | 'resolved' | 'closed';
      resolutionNote?: string;
    };

    const existing = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'Support ticket not found.');

    const validStatuses = new Set(['open', 'in_progress', 'resolved', 'closed']);
    const nextStatus = status && validStatuses.has(status) ? status : existing.status;
    const cleanNote = resolutionNote !== undefined ? resolutionNote.trim() : existing.resolution_note;

    if ((nextStatus === 'resolved' || nextStatus === 'closed') && !cleanNote) {
      throw new HttpError(400, 'Please enter a resolution note when marking a ticket solved or closed.');
    }

    const now = new Date().toISOString();
    const isSolved = nextStatus === 'resolved' || nextStatus === 'closed';

    db.transaction(() => {
      db.prepare(`
        UPDATE support_tickets
        SET status = ?,
            resolution_note = ?,
            resolved_by = ?,
            resolved_by_name = ?,
            updated_at = ?,
            resolved_at = ?
        WHERE id = ?
      `).run(
        nextStatus,
        cleanNote || null,
        isSolved ? actor.id : existing.resolved_by,
        isSolved ? actor.name : existing.resolved_by_name,
        now,
        isSolved ? existing.resolved_at || now : null,
        id
      );

      db.prepare(`
        INSERT INTO notifications (id, title, message, target_roles_json, read, timestamp)
        VALUES (?, ?, ?, ?, 0, ?)
      `).run(
        `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        isSolved ? `Ticket ${existing.ticket_no} Solved` : `Ticket ${existing.ticket_no} Updated`,
        `Super Admin (${actor.name}) marked "${existing.subject}" as ${nextStatus.replace('_', ' ')}${cleanNote ? `: ${cleanNote}` : ''}.`,
        JSON.stringify([existing.reporter_role]),
        now
      );

      appendAuditLog(
        db,
        actor,
        isSolved ? 'SUPPORT_TICKET_RESOLVED' : 'SUPPORT_TICKET_UPDATED',
        `${existing.ticket_no} -> ${nextStatus}`,
        'platform'
      );
    })();

    const updated = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id);
    res.json({ data: mapSupportTicketRow(updated) });
  } catch (err) {
    next(err);
  }
});
