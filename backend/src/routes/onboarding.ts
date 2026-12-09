import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  appendAuditLog,
  getDeploymentTiers,
  getOrgById,
  getPlans,
  getPlatformSettings,
  getRoleDefaultHome,
  mapOrgRow,
  mapUserRow,
  mapWalletRow,
} from '../db/repository.js';
import { HttpError } from '../middleware/auth.js';
import type { DeploymentTier, Plan } from '../types.js';
import { generateSessionToken, hashPassword } from '../utils/crypto.js';
import { createRazorpayClient, getRazorpayCredentials, verifyRazorpaySignature } from '../utils/razorpay.js';
import { addDaysIso } from '../utils/rulesEngine.js';

export const onboardingRouter = Router();

type BillingCycle = 'monthly' | 'annual';

function resolvePlanFromDb(db: ReturnType<typeof getDb>, rawPlanId?: string): Plan {
  const raw = (rawPlanId || '').trim();
  const normalized = raw.toLowerCase().replace(/^plan-/, '');
  const plans = getPlans(db);
  const matched = plans.find(
    (p) =>
      p.id.toLowerCase() === raw.toLowerCase() ||
      p.id.toLowerCase() === `plan-${normalized}` ||
      p.name.toLowerCase() === normalized
  );
  if (!matched) {
    throw new HttpError(400, 'Selected plan not found in database.');
  }
  return matched;
}

function resolveDeploymentTierFromDb(db: ReturnType<typeof getDb>, rawTier?: string): DeploymentTier {
  const tiers = getDeploymentTiers(db);
  const id = (rawTier || 'shared').trim().toLowerCase();
  const matched = tiers.find((t) => t.id.toLowerCase() === id);
  if (!matched) {
    throw new HttpError(400, 'Selected deployment tier not found in database.');
  }
  return matched;
}

function computeOrderAmountPaise(plan: Plan, billingCycle: BillingCycle, tier: DeploymentTier): number {
  const baseInr = billingCycle === 'annual' ? plan.annualPriceInr : plan.monthlyPriceInr;
  return Math.round(baseInr * tier.priceMultiplier * 100);
}

/**
 * POST /api/onboarding/create-order
 * Server-computes subscription price in paise, creates a Razorpay order,
 * and saves a PENDING_PAYMENT onboarding & organization record.
 */
onboardingRouter.post('/create-order', async (req, res, next) => {
  try {
    const db = getDb();
    const settings = getPlatformSettings(db);
    const {
      planId,
      billingCycle,
      deployment,
      companyName,
      orgName,
      industry,
      gstin,
      city,
      adminName,
      adminEmail,
      adminPassword,
    } = (req.body || {}) as {
      planId?: string;
      billingCycle?: string;
      deployment?: string;
      companyName?: string;
      orgName?: string;
      industry?: string;
      gstin?: string;
      city?: string;
      adminName?: string;
      adminEmail?: string;
      adminPassword?: string;
    };

    const resolvedCompanyName = (companyName || orgName || '').trim();
    const normalizedCycle = (billingCycle || 'monthly').trim().toLowerCase();
    if (normalizedCycle !== 'monthly' && normalizedCycle !== 'annual') {
      throw new HttpError(400, 'billingCycle must be "monthly" or "annual".');
    }
    const cycle: BillingCycle = normalizedCycle;

    if (!resolvedCompanyName) {
      throw new HttpError(400, 'Company / Organisation name is required.');
    }
    if (!adminName?.trim() || !adminEmail?.trim() || !adminPassword?.trim()) {
      throw new HttpError(400, 'Admin name, email, and password are required.');
    }

    const existingEmail = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
      .get(adminEmail.trim());
    if (existingEmail) {
      throw new HttpError(409, 'A user with this corporate email already exists.');
    }

    const plan = resolvePlanFromDb(db, planId);
    const tier = resolveDeploymentTierFromDb(db, deployment);
    const amountPaise = computeOrderAmountPaise(plan, cycle, tier);
    const { client: razorpay, keyId } = createRazorpayClient();

    const pendingOrgId = `org-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const receipt = `rcpt_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: settings.currencyCode || 'INR',
      receipt,
      notes: {
        orgId: pendingOrgId,
        planId: plan.id,
        billingCycle: cycle,
        deployment: tier.id,
        companyName: resolvedCompanyName,
        adminEmail: adminEmail.trim(),
      },
    });

    const now = new Date().toISOString();
    const onboardingId = `onb-${crypto.randomUUID()}`;
    const resolvedGstin = (gstin || '').trim() || settings.defaultGstinPlaceholder;
    const resolvedIndustry = (industry || '').trim() || settings.defaultIndustry;
    const resolvedCity = (city || '').trim() || settings.defaultCity;
    const adminPasswordHash = hashPassword(adminPassword);
    const monthlyMrrInr = Math.round(plan.monthlyPriceInr * tier.priceMultiplier);

    db.transaction(() => {
      db.prepare(`
        INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'PENDING_PAYMENT')
      `).run(
        pendingOrgId,
        resolvedCompanyName,
        resolvedIndustry,
        resolvedGstin,
        resolvedCity,
        plan.id,
        plan.maxUsers,
        monthlyMrrInr
      );

      db.prepare(`
        INSERT INTO onboarding_orders (
          id, razorpay_order_id, org_id, plan_id, billing_cycle, amount_paise, currency,
          company_name, industry, gstin, city, admin_name, admin_email, admin_password_hash,
          status, deployment_tier, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', ?, ?)
      `).run(
        onboardingId,
        order.id,
        pendingOrgId,
        plan.id,
        cycle,
        amountPaise,
        settings.currencyCode || 'INR',
        resolvedCompanyName,
        resolvedIndustry,
        resolvedGstin,
        resolvedCity,
        adminName.trim(),
        adminEmail.trim(),
        adminPasswordHash,
        tier.id,
        now
      );
    })();

    res.status(201).json({
      orderId: order.id,
      amount: amountPaise,
      currency: order.currency || settings.currencyCode || 'INR',
      keyId,
      orgId: pendingOrgId,
      planId: plan.id,
      billingCycle: cycle,
      deployment: tier.id,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/onboarding/verify-payment
 * Verifies Razorpay HMAC-SHA256 signature and atomically activates the org,
 * provisions its Master Treasury Wallet (ORG_POOL, 0 paise), activates the admin user,
 * and returns a session token + redirectUrl.
 */
onboardingRouter.post('/verify-payment', (req, res, next) => {
  try {
    const db = getDb();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = (req.body || {}) as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
    };

    if (!razorpay_order_id?.trim() || !razorpay_payment_id?.trim() || !razorpay_signature?.trim()) {
      throw new HttpError(400, 'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.');
    }

    const orderId = razorpay_order_id.trim();
    const paymentId = razorpay_payment_id.trim();
    const signature = razorpay_signature.trim();

    const orderRow = db
      .prepare('SELECT * FROM onboarding_orders WHERE razorpay_order_id = ?')
      .get(orderId) as any;
    if (!orderRow) {
      throw new HttpError(404, 'Onboarding order not found.');
    }

    const { keySecret } = getRazorpayCredentials();
    const signatureValid = verifyRazorpaySignature({ orderId, paymentId, signature, keySecret });

    if (!signatureValid) {
      if (orderRow.status === 'PENDING_PAYMENT') {
        db.prepare("UPDATE onboarding_orders SET status = 'FAILED' WHERE id = ?").run(orderRow.id);
      }
      throw new HttpError(400, 'Invalid Razorpay payment signature.');
    }

    const plan = resolvePlanFromDb(db, orderRow.plan_id);
    const tier = resolveDeploymentTierFromDb(db, orderRow.deployment_tier);
    const settings = getPlatformSettings(db);
    const monthlyMrrInr = Math.round(plan.monthlyPriceInr * tier.priceMultiplier);
    const now = new Date().toISOString();

    const provisioned = db.transaction(() => {
      // Idempotent handling if already verified
      if (orderRow.status === 'ACTIVE' && orderRow.admin_user_id) {
        const existingOrg = getOrgById(db, orderRow.org_id);
        const existingUserRow = db.prepare('SELECT * FROM users WHERE id = ?').get(orderRow.admin_user_id) as any;
        const existingWalletRow = db
          .prepare("SELECT * FROM wallets WHERE org_id = ? AND wallet_type = 'ORG_POOL' LIMIT 1")
          .get(orderRow.org_id) as any;
        if (existingOrg && existingUserRow && existingWalletRow) {
          const token = generateSessionToken();
          db.prepare(
            'INSERT INTO sessions (token, user_id, org_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
          ).run(token, existingUserRow.id, orderRow.org_id, now, addDaysIso(settings.sessionTtlDays));
          const adminUser = mapUserRow(existingUserRow);
          return {
            token,
            user: adminUser,
            org: existingOrg,
            wallet: mapWalletRow(existingWalletRow),
            redirectUrl: getRoleDefaultHome(db, adminUser.role),
          };
        }
      }

      // 1. Activate organization with plan limits
      db.prepare(`
        UPDATE orgs
        SET status = 'ACTIVE', plan_id = ?, seat_limit = ?, mrr_inr = ?, active_users = 1
        WHERE id = ?
      `).run(plan.id, plan.maxUsers, monthlyMrrInr, orderRow.org_id);

      // 2. Provision Master Treasury Wallet (ORG_POOL) initialized at 0 paise + companion Escrow Pool
      let masterWalletRow = db
        .prepare("SELECT * FROM wallets WHERE org_id = ? AND wallet_type = 'ORG_POOL' LIMIT 1")
        .get(orderRow.org_id) as any;

      if (!masterWalletRow) {
        const masterWalletId = `wal-pool-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
        const escrowWalletId = `wal-esc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
        const extSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();

        db.prepare(`
          INSERT INTO wallets (
            id, org_id, owner_type, owner_id, owner_name, rail,
            balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at,
            frozen, external_ref
          )
          VALUES (?, ?, 'treasury', ?, ?, 'e₹-W', 0, 0, 'ORG_POOL', NULL, 'e₹-W', '{}', ?, 0, ?)
        `).run(
          masterWalletId,
          orderRow.org_id,
          orderRow.org_id,
          `${orderRow.company_name} Master Treasury (ORG_POOL)`,
          now,
          `CBDC-POOL-${extSuffix}`
        );

        db.prepare(`
          INSERT INTO wallets (
            id, org_id, owner_type, owner_id, owner_name, rail,
            balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at,
            frozen, external_ref
          )
          VALUES (?, ?, 'escrow', ?, ?, 'e₹-W', 0, 0, 'ESCROW_POOL', ?, 'e₹-W', '{}', ?, 0, ?)
        `).run(
          escrowWalletId,
          orderRow.org_id,
          orderRow.org_id,
          `${orderRow.company_name} Milestone Escrow Pool`,
          masterWalletId,
          now,
          `CBDC-ESC-${extSuffix}`
        );

        masterWalletRow = db.prepare('SELECT * FROM wallets WHERE id = ?').get(masterWalletId) as any;
      }

      // 3. Create or activate the Admin User
      let adminUserRow = db
        .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
        .get(orderRow.admin_email) as any;

      const adminInitials =
        orderRow.admin_name
          .trim()
          .split(/\s+/)
          .map((p: string) => p[0])
          .join('')
          .slice(0, 2)
          .toUpperCase() || 'OA';

      if (adminUserRow) {
        db.prepare(`
          UPDATE users
          SET org_id = ?, name = ?, role = 'org_admin', status = 'active',
              kyc_status = 'verified', two_factor_enabled = 1, last_active_at = ?, password_hash = ?
          WHERE id = ?
        `).run(
          orderRow.org_id,
          orderRow.admin_name,
          now,
          orderRow.admin_password_hash,
          adminUserRow.id
        );
        adminUserRow = db.prepare('SELECT * FROM users WHERE id = ?').get(adminUserRow.id) as any;
      } else {
        const adminUserId = `U-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        db.prepare(`
          INSERT INTO users (
            id, org_id, name, email, role, department, kyc_status, status,
            avatar_initials, two_factor_enabled, last_active_at, password_hash
          )
          VALUES (?, ?, ?, ?, 'org_admin', ?, 'verified', 'active', ?, 1, ?, ?)
        `).run(
          adminUserId,
          orderRow.org_id,
          orderRow.admin_name,
          orderRow.admin_email,
          settings.defaultAdminDepartment || 'Corporate Controls',
          adminInitials,
          now,
          orderRow.admin_password_hash
        );
        adminUserRow = db.prepare('SELECT * FROM users WHERE id = ?').get(adminUserId) as any;
      }

      // 4. Finalize onboarding order
      db.prepare(`
        UPDATE onboarding_orders
        SET status = 'ACTIVE', razorpay_payment_id = ?, razorpay_signature = ?, admin_user_id = ?, verified_at = ?
        WHERE id = ?
      `).run(paymentId, signature, adminUserRow.id, now, orderRow.id);

      // 5. Record subscription invoice & platform audit log
      const amountInr = Math.round(orderRow.amount_paise / 100);
      const gstRate = settings.defaultEscrowGstRate;
      const baseInr = Math.round(amountInr / (1 + gstRate));
      const gstInr = amountInr - baseInr;
      db.prepare(`
        INSERT INTO platform_invoices (id, org_id, org_name, plan_name, period, amount_inr, gst_inr, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'paid')
      `).run(
        `inv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
        orderRow.org_id,
        orderRow.company_name,
        `${plan.name} (${orderRow.billing_cycle} • ${tier.label})`,
        now.slice(0, 7),
        baseInr,
        gstInr
      );

      const adminUser = mapUserRow(adminUserRow);
      appendAuditLog(
        db,
        adminUser,
        'ORG_ONBOARDED_RAZORPAY',
        `${orderRow.company_name} (${plan.name} • ${orderRow.billing_cycle} • ${tier.label} • ${paymentId})`,
        'platform'
      );

      // 6. Issue authenticated session token
      const token = generateSessionToken();
      db.prepare(
        'INSERT INTO sessions (token, user_id, org_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).run(token, adminUser.id, orderRow.org_id, now, addDaysIso(settings.sessionTtlDays));

      const orgRow = db.prepare('SELECT * FROM orgs WHERE id = ?').get(orderRow.org_id) as any;
      return {
        token,
        user: adminUser,
        org: mapOrgRow(orgRow),
        wallet: mapWalletRow(masterWalletRow),
        redirectUrl: getRoleDefaultHome(db, adminUser.role),
      };
    })();

    res.json({
      token: provisioned.token,
      user: provisioned.user,
      org: provisioned.org,
      wallet: provisioned.wallet,
      redirectUrl: provisioned.redirectUrl,
    });
  } catch (err) {
    next(err);
  }
});
