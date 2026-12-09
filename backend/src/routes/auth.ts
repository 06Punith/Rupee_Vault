import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  appendAuditLog,
  ensureEmployeeSubWallet,
  getOrgById,
  getOrgByIdOrName,
  getPlans,
  getPlatformSettings,
  getRoleDefaultHome,
  mapOrgRow,
  mapUserRow,
} from '../db/repository.js';
import { HttpError, resolveAuthContext } from '../middleware/auth.js';
import { generateSessionToken, hashPassword, verifyPassword } from '../utils/crypto.js';
import { getEnvSetting } from '../utils/env.js';
import { addDaysIso } from '../utils/rulesEngine.js';

export const authRouter = Router();

function authenticateCredentials(
  db: ReturnType<typeof getDb>,
  email?: string,
  password?: string,
  orgId?: string
) {
  if (!email?.trim() || !password?.trim()) {
    throw new HttpError(400, 'Work email or username and password are required.');
  }

  const identifier = email.trim();
  const row = db
    .prepare(
      "SELECT * FROM users WHERE LOWER(email) = LOWER(?) OR (username IS NOT NULL AND TRIM(username) <> '' AND LOWER(username) = LOWER(?))"
    )
    .get(identifier, identifier) as any;
  if (!row || !row.password_hash || !verifyPassword(password, row.password_hash)) {
    throw new HttpError(401, 'Invalid email/username or password.');
  }
  if (row.status !== 'active') {
    throw new HttpError(403, 'User account is inactive.');
  }

  const org = orgId?.trim() ? getOrgByIdOrName(db, orgId) : getOrgById(db, row.org_id);
  if (!org) {
    throw new HttpError(404, 'Selected organisation not found.');
  }
  if (org.status === 'PENDING_PAYMENT') {
    throw new HttpError(403, 'Organisation onboarding payment is pending.');
  }
  if (org.status.toLowerCase() !== 'active') {
    throw new HttpError(403, 'Selected organisation is suspended.');
  }
  const effectiveOrgId = org.id;
  if (row.role !== 'super_admin' && row.org_id !== effectiveOrgId) {
    throw new HttpError(403, 'User does not belong to the selected organisation.');
  }

  return { row, effectiveOrgId };
}

authRouter.post('/request-otp', (req, res, next) => {
  try {
    const db = getDb();
    const { email, password, orgId } = req.body as {
      email?: string;
      password?: string;
      orgId?: string;
    };

    const settings = getPlatformSettings(db);
    const { row, effectiveOrgId } = authenticateCredentials(db, email, password, orgId);
    const now = new Date();
    const expirySecs = settings.otpExpirySeconds || 300;
    const expiresAt = new Date(now.getTime() + expirySecs * 1000).toISOString();
    const otpLen = Math.max(4, Math.min(8, Math.round(settings.otpLength || 6)));
    const minOtp = Math.pow(10, otpLen - 1);
    const maxOtp = Math.pow(10, otpLen);
    const code = String(crypto.randomInt(minOtp, maxOtp));
    const challengeId = `otp-${crypto.randomUUID()}`;

    db.transaction(() => {
      db.prepare('UPDATE login_otps SET used = 1 WHERE user_id = ? AND used = 0').run(row.id);
      db.prepare(
        `INSERT INTO login_otps (id, user_id, org_id, code, expires_at, used, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`
      ).run(challengeId, row.id, effectiveOrgId, code, expiresAt, now.toISOString());
    })();

    res.json({
      data: {
        challengeId,
        expiresInSeconds: expirySecs,
        ...(settings.testMode ? { simulatedOtp: code } : {}),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', (req, res, next) => {
  try {
    const db = getDb();
    const settings = getPlatformSettings(db);
    const { email, password, orgId, otp, challengeId } = req.body as {
      email?: string;
      password?: string;
      orgId?: string;
      otp?: string;
      challengeId?: string;
    };

    const otpLen = Math.max(4, Math.min(8, Math.round(settings.otpLength || 6)));
    const otpRegex = new RegExp(`^\\d{${otpLen}}$`);
    if (!otp || !otpRegex.test(otp.trim())) {
      throw new HttpError(400, `Valid ${otpLen}-digit OTP is required.`);
    }

    const { row, effectiveOrgId } = authenticateCredentials(db, email, password, orgId);
    const now = new Date().toISOString();

    const otpRow = (
      challengeId
        ? db
            .prepare(
              `SELECT * FROM login_otps
               WHERE id = ? AND user_id = ? AND code = ? AND used = 0 AND expires_at > ?`
            )
            .get(challengeId, row.id, otp.trim(), now)
        : db
            .prepare(
              `SELECT * FROM login_otps
               WHERE user_id = ? AND code = ? AND used = 0 AND expires_at > ?
               ORDER BY created_at DESC LIMIT 1`
            )
            .get(row.id, otp.trim(), now)
    ) as any;

    if (!otpRow) {
      throw new HttpError(401, 'Invalid or expired OTP. Request a new OTP and try again.');
    }

    const token = generateSessionToken();
    db.transaction(() => {
      db.prepare('UPDATE login_otps SET used = 1 WHERE id = ?').run(otpRow.id);
      db.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').run(now, row.id);
      db.prepare(
        'INSERT INTO sessions (token, user_id, org_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).run(token, row.id, effectiveOrgId, now, addDaysIso(settings.sessionTtlDays || 7));
    })();

    const user = mapUserRow({ ...row, last_active_at: now });
    const redirectUrl = getRoleDefaultHome(db, user.role);
    res.json({ data: { user, orgId: effectiveOrgId, token, redirectUrl } });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/super-admin/login', (req, res, next) => {
  try {
    const db = getDb();
    const settings = getPlatformSettings(db);
    const { username, password } = req.body as {
      username?: string;
      password?: string;
    };

    const configuredUsername = getEnvSetting('SUPER_ADMIN_USERNAME').trim();
    const configuredPassword = getEnvSetting('SUPER_ADMIN_PASSWORD');

    if (!configuredUsername || !configuredPassword) {
      throw new HttpError(
        400,
        'Super Admin credentials are not configured. Please set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD in .env.'
      );
    }

    if (!username?.trim() || !password) {
      throw new HttpError(400, 'Username and password are required.');
    }

    const inputUserHash = crypto.createHash('sha256').update(username.trim()).digest();
    const expectedUserHash = crypto.createHash('sha256').update(configuredUsername).digest();
    const inputPassHash = crypto.createHash('sha256').update(password).digest();
    const expectedPassHash = crypto.createHash('sha256').update(configuredPassword).digest();

    const userMatches = crypto.timingSafeEqual(inputUserHash, expectedUserHash);
    const passMatches = crypto.timingSafeEqual(inputPassHash, expectedPassHash);
    if (!userMatches || !passMatches) {
      throw new HttpError(401, 'Invalid Super Admin username or password.');
    }

    const row = db
      .prepare("SELECT * FROM users WHERE role = 'super_admin' AND status = 'active' ORDER BY rowid ASC LIMIT 1")
      .get() as any;
    if (!row) {
      throw new HttpError(404, 'No active Super Admin account found in database.');
    }

    const now = new Date().toISOString();
    const token = generateSessionToken();
    db.transaction(() => {
      db.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').run(now, row.id);
      db.prepare(
        'INSERT INTO sessions (token, user_id, org_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).run(token, row.id, row.org_id, now, addDaysIso(settings.sessionTtlDays || 7));
      appendAuditLog(
        db,
        { id: row.id, name: row.name },
        'SUPER_ADMIN_LOGIN',
        `Super Admin portal login (${configuredUsername})`,
        'platform'
      );
    })();

    const user = mapUserRow({ ...row, last_active_at: now });
    const redirectUrl = getRoleDefaultHome(db, user.role);
    res.json({ data: { user, orgId: row.org_id, token, redirectUrl } });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (req, res, next) => {
  try {
    const db = getDb();
    const authHeader = req.header('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      }
    }
    res.json({ data: { loggedOut: true } });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/signup', (req, res, next) => {
  try {
    const db = getDb();
    const { orgName, gstin, city, industry, planId, adminName, adminEmail, adminPassword, inviteEmails } = req.body as {
      orgName?: string;
      gstin?: string;
      city?: string;
      industry?: string;
      planId?: string;
      adminName?: string;
      adminEmail?: string;
      adminPassword?: string;
      inviteEmails?: string;
    };

    if (!orgName?.trim()) throw new HttpError(400, 'Organisation legal name is required.');
    if (!gstin?.trim()) throw new HttpError(400, 'GSTIN is required.');
    if (!adminName?.trim() || !adminEmail?.trim() || !adminPassword?.trim()) {
      throw new HttpError(400, 'Admin name, work email, and password are required.');
    }

    const settings = getPlatformSettings(db);
    const plans = getPlans(db);
    const selectedPlan = plans.find((p) => p.id === planId) || plans[0];
    if (!selectedPlan) {
      throw new HttpError(400, 'No SaaS plan found in database.');
    }

    const existingEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(adminEmail.trim());
    if (existingEmail) {
      throw new HttpError(409, 'A user with this corporate email already exists.');
    }

    const newOrgId = `org-${Date.now().toString(36)}`;
    const adminUserId = `U-${Date.now().toString(36).toUpperCase()}`;
    const now = new Date().toISOString();
    const invitedTempPasswords: Array<{ email: string; temporaryPassword: string }> = [];

    const created = db.transaction(() => {
      const parsedEmails = (inviteEmails || '')
        .split(',')
        .map((e) => e.trim())
        .filter((e) => Boolean(e) && e.toLowerCase() !== adminEmail.trim().toLowerCase());

      db.prepare(`
        INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
      `).run(
        newOrgId,
        orgName.trim(),
        industry?.trim() || settings.defaultIndustry || 'Enterprise Services',
        gstin.trim(),
        city?.trim() || settings.defaultCity || 'Mumbai',
        selectedPlan.id,
        1 + parsedEmails.length,
        selectedPlan.maxUsers,
        selectedPlan.monthlyPriceInr
      );

      const masterWalletId = `wal-tr-${Date.now().toString(36)}`;
      db.prepare(`
        INSERT INTO wallets (
          id, org_id, owner_type, owner_id, owner_name, rail,
          balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at,
          frozen, external_ref
        )
        VALUES (?, ?, 'treasury', ?, ?, 'e₹-W', 0, 0, 'ORG_POOL', NULL, 'e₹-W', '{}', ?, 0, ?)
      `).run(
        masterWalletId,
        newOrgId,
        newOrgId,
        `${orgName.trim()} Master Treasury (ORG_POOL)`,
        now,
        `CBDC-W-${Date.now().toString().slice(-6)}`
      );

      db.prepare(`
        INSERT INTO wallets (
          id, org_id, owner_type, owner_id, owner_name, rail,
          balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at,
          frozen, external_ref
        )
        VALUES (?, ?, 'escrow', ?, ?, 'e₹-W', 0, 0, 'ESCROW_POOL', ?, 'e₹-W', '{}', ?, 0, ?)
      `).run(
        `wal-esc-${Date.now().toString(36)}`,
        newOrgId,
        newOrgId,
        `${orgName.trim()} Milestone Escrow Vault`,
        masterWalletId,
        now,
        `CBDC-ESC-${Date.now().toString().slice(-6)}`
      );

      const adminPwHash = hashPassword(adminPassword);
      const adminInitials = adminName
        .trim()
        .split(/\s+/)
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();

      db.prepare(`
        INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials, two_factor_enabled, last_active_at, password_hash)
        VALUES (?, ?, ?, ?, 'org_admin', ?, 'verified', 'active', ?, 1, ?, ?)
      `).run(adminUserId, newOrgId, adminName.trim(), adminEmail.trim(), settings.defaultAdminDepartment || 'Corporate Controls', adminInitials || 'OA', now, adminPwHash);

      parsedEmails.forEach((email, idx) => {
        const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email);
        if (!existing) {
          const tempPw = crypto.randomBytes(6).toString('base64url');
          const namePart = email.split('@')[0].replace(/[._-]/g, ' ');
          const displayName = namePart.replace(/\b\w/g, (c) => c.toUpperCase());
          const invitedUserId = `E-${Date.now().toString().slice(-4)}${idx}`;
          const invitedRole = idx === 0 ? 'finance' : 'employee';
          db.prepare(`
            INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials, two_factor_enabled, last_active_at, password_hash)
            VALUES (?, ?, ?, ?, ?, ?, 'verified', 'active', ?, 0, ?, ?)
          `).run(
            invitedUserId,
            newOrgId,
            displayName || 'Team Member',
            email,
            invitedRole,
            settings.defaultDepartment || 'Operations',
            (displayName || 'TM').slice(0, 2).toUpperCase(),
            now,
            hashPassword(tempPw)
          );
          if (invitedRole === 'employee') {
            ensureEmployeeSubWallet(db, {
              orgId: newOrgId,
              userId: invitedUserId,
              userName: displayName || 'Team Member',
            });
          }
          invitedTempPasswords.push({ email, temporaryPassword: tempPw });
        }
      });

      const orgRow = db.prepare('SELECT * FROM orgs WHERE id = ?').get(newOrgId) as any;
      const adminRow = db.prepare('SELECT * FROM users WHERE id = ?').get(adminUserId) as any;
      const adminUser = mapUserRow(adminRow);
      appendAuditLog(db, adminUser, 'ORG_ONBOARDED', `${orgName.trim()} (${selectedPlan.name})`, 'platform');

      const token = generateSessionToken();
      db.prepare(
        'INSERT INTO sessions (token, user_id, org_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).run(token, adminUserId, newOrgId, now, addDaysIso(settings.sessionTtlDays || 7));

      return {
        org: mapOrgRow(orgRow),
        user: adminUser,
        userId: adminUser.id,
        token,
        redirectUrl: getRoleDefaultHome(db, adminUser.role),
        invitedTempPasswords,
      };
    })();

    res.status(201).json({ data: created });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/forgot-password', (req, res, next) => {
  try {
    const db = getDb();
    const { email } = req.body as { email?: string };
    if (!email?.trim()) {
      throw new HttpError(400, 'Work email is required.');
    }

    const userRow = db
      .prepare('SELECT id, email, status FROM users WHERE LOWER(email) = LOWER(?)')
      .get(email.trim()) as any;
    if (!userRow) {
      throw new HttpError(404, 'No user account found with this corporate email.');
    }

    const settings = getPlatformSettings(db);
    const now = new Date();
    const resetToken = generateSessionToken();
    const resetMins = settings.passwordResetExpiryMinutes || 30;
    const expiresAt = new Date(now.getTime() + resetMins * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO password_resets (id, user_id, email, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(`pr-${crypto.randomUUID()}`, userRow.id, userRow.email, resetToken, expiresAt, now.toISOString());

    res.json({ data: { sent: true, email: userRow.email } });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const org = getOrgById(db, ctx.orgId);
    res.json({ data: { user: ctx.user, orgId: ctx.orgId, org } });
  } catch (err) {
    next(err);
  }
});
