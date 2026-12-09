import { Router } from 'express';
import type Database from 'better-sqlite3';
import { getDb } from '../db/connection.js';
import {
  getAllocationById,
  getDeploymentTiers,
  getErpIntegrations,
  getOrgs,
  getPlans,
  getPlatformSettings,
  getPolicyById,
  getPublicMarketingContent,
  getReferenceData,
  mapUserRow,
} from '../db/repository.js';
import { HttpError } from '../middleware/auth.js';
import { evaluatePaymentRules } from '../utils/rulesEngine.js';

export const publicRouter = Router();

function buildRulePreview(db: Database.Database, merchantId?: string, mode: 'valid' | 'blocked' = 'valid') {
  const ref = getReferenceData(db);
  const allocRow = db.prepare("SELECT id FROM allocations WHERE status = 'active' ORDER BY rowid ASC LIMIT 1").get() as
    | { id: string }
    | undefined;
  const allocation = allocRow ? getAllocationById(db, allocRow.id) : null;
  const policy = allocation ? getPolicyById(db, allocation.policyId) : null;
  const actorRow = allocation
    ? (db.prepare('SELECT * FROM users WHERE id = ?').get(allocation.assigneeId) as any)
    : null;
  const actor = actorRow ? mapUserRow(actorRow) : null;

  if (!allocation || !policy || !actor || ref.demoQrMerchants.length === 0) {
    return null;
  }

  let merchant = ref.demoQrMerchants.find((m) => m.id === merchantId);
  if (!merchant) {
    if (mode === 'blocked') {
      merchant =
        ref.demoQrMerchants.find((m) => !policy.rules.where.allowedMccs.includes(m.mcc)) ||
        ref.demoQrMerchants[0];
    } else {
      merchant =
        ref.demoQrMerchants.find((m) => policy.rules.where.allowedMccs.includes(m.mcc)) ||
        ref.demoQrMerchants[0];
    }
  }

  const evaluation = evaluatePaymentRules({
    policy,
    allocation,
    actor,
    merchantName: merchant.merchantName,
    mcc: merchant.mcc,
    location: merchant.location,
    amountInr: merchant.suggestedAmount,
  });

  return {
    merchant,
    evaluation,
    allocationId: allocation.id,
  };
}

publicRouter.get('/landing', (_req, res) => {
  const db = getDb();
  const plans = getPlans(db);
  const erpIntegrations = getErpIntegrations(db);
  const referenceData = getReferenceData(db);
  const deploymentTiers = getDeploymentTiers(db);
  const settings = getPlatformSettings(db);
  const marketing = getPublicMarketingContent(db);
  const validPreview = buildRulePreview(db, undefined, 'valid');
  const blockedPreview = buildRulePreview(db, undefined, 'blocked');

  res.json({
    data: {
      plans,
      erpIntegrations,
      roleDefinitions: referenceData.roleDefinitions,
      demoQrMerchants: referenceData.demoQrMerchants,
      deploymentTiers,
      settings,
      marketing,
      previews: {
        valid: validPreview,
        blocked: blockedPreview,
      },
    },
  });
});

publicRouter.post('/preview-rule-check', (req, res, next) => {
  try {
    const db = getDb();
    const { merchantId, mode } = (req.body || {}) as { merchantId?: string; mode?: 'valid' | 'blocked' };
    const preview = buildRulePreview(db, merchantId, mode === 'blocked' ? 'blocked' : 'valid');
    if (!preview) {
      throw new HttpError(404, 'No active policy or allocation available in database for preview.');
    }
    res.json({ data: preview });
  } catch (err) {
    next(err);
  }
});

publicRouter.get('/auth-options', (_req, res) => {
  const db = getDb();
  const orgs = getOrgs(db).filter((o) => o.status.toLowerCase() === 'active');
  const plans = getPlans(db);
  const deploymentTiers = getDeploymentTiers(db);
  const settings = getPlatformSettings(db);
  const referenceData = getReferenceData(db);

  res.json({
    data: {
      orgs,
      plans,
      deploymentTiers,
      settings,
      roleDefinitions: referenceData.roleDefinitions,
    },
  });
});
