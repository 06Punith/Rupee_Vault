import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  appendAuditLog,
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
import { isSmtpConfigured, maskEmail, sendMail } from '../utils/mailer.js';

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

function otpConfig(settings: ReturnType<typeof getPlatformSettings>) {
  const length = Math.max(4, Math.min(8, Math.round(settings.otpLength || 6)));
  return {
    length,
    expirySeconds: Math.max(30, Math.round(settings.otpExpirySeconds || 300)),
    cooldownSeconds: Math.max(0, Math.round(settings.otpResendCooldownSeconds || 30)),
    maxAttempts: Math.max(1, Math.round(settings.otpMaxAttempts || 5)),
  };
}

async function issueOtpChallenge(
  db: ReturnType<typeof getDb>,
  userRow: any,
  orgId: string,
  settings: ReturnType<typeof getPlatformSettings>
) {
  if (!isSmtpConfigured()) {
    throw new HttpError(503, 'Email OTP is not configured. Contact your administrator.');
  }
  const cfg = otpConfig(settings);
  const now = new Date();
  const latest = db
    .prepare('SELECT created_at FROM login_otps WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(userRow.id) as { created_at?: string } | undefined;
  if (latest?.created_at) {
    const elapsed = (now.getTime() - new Date(latest.created_at).getTime()) / 1000;
    if (elapsed < cfg.cooldownSeconds) {
      throw new HttpError(
        429,
        `Please wait ${Math.ceil(cfg.cooldownSeconds - elapsed)} seconds before requesting another OTP.`
      );
    }
  }

  const minOtp = 10 ** (cfg.length - 1);
  const maxOtp = 10 ** cfg.length;
  const code = String(crypto.randomInt(minOtp, maxOtp));
  const challengeId = `otp-${crypto.randomUUID()}`;
  const expiresAt = new Date(now.getTime() + cfg.expirySeconds * 1000).toISOString();
  const codeHash = hashPassword(code);

  db.transaction(() => {
    db.prepare('UPDATE login_otps SET used = 1, used_at = ? WHERE user_id = ? AND used = 0').run(
      now.toISOString(),
      userRow.id
    );
    db.prepare(
      `INSERT INTO login_otps (id, user_id, org_id, code, code_hash, attempts, expires_at, used, sent_at, created_at)
       VALUES (?, ?, ?, '', ?, 0, ?, 0, ?, ?)`
    ).run(challengeId, userRow.id, orgId, codeHash, expiresAt, now.toISOString(), now.toISOString());
  })();

  try {
    await sendMail({
      to: userRow.email,
      subject: 'Your Rupee Vault sign-in code',
      text: `Your Rupee Vault OTP is ${code}. It expires in ${Math.round(cfg.expirySeconds / 60)} minute(s). If you did not request this, ignore this email.`,
      html: `<p>Your Rupee Vault sign-in code is:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in ${Math.round(cfg.expirySeconds / 60)} minute(s). If you did not request this, ignore this email.</p>`,
    });
  } catch {
    db.prepare('UPDATE login_otps SET used = 1, used_at = ? WHERE id = ?').run(now.toISOString(), challengeId);
    throw new HttpError(502, 'Unable to send the OTP email. Please try again later.');
  }

  return {
    challengeId,
    expiresInSeconds: cfg.expirySeconds,
    resendAfterSeconds: cfg.cooldownSeconds,
    maskedEmail: maskEmail(userRow.email),
    otpLength: cfg.length,
  };
}

function verifyOtpChallenge(
  db: ReturnType<typeof getDb>,
  userRow: any,
  challengeId: string | undefined,
  otp: string | undefined,
  settings: ReturnType<typeof getPlatformSettings>
): any {
  const cfg = otpConfig(settings);
  if (!challengeId?.trim()) throw new HttpError(400, 'Challenge ID is required. Request a new OTP.');
  const cleanOtp = (otp || '').trim();
  if (!new RegExp(`^\\d{${cfg.length}}$`).test(cleanOtp)) {
    throw new HttpError(400, `Valid ${cfg.length}-digit OTP is required.`);
  }
  const row = db
    .prepare('SELECT * FROM login_otps WHERE id = ? AND user_id = ? LIMIT 1')
    .get(challengeId.trim(), userRow.id) as any;
  if (!row || row.used) throw new HttpError(401, 'Invalid or already-used OTP. Request a new OTP.');
  if (!row.code_hash) throw new HttpError(401, 'Invalid OTP challenge. Request a new OTP.');
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('UPDATE login_otps SET used = 1, used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    throw new HttpError(401, 'OTP has expired. Request a new OTP.');
  }
  if (Number(row.attempts) >= cfg.maxAttempts) {
    db.prepare('UPDATE login_otps SET used = 1, used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    throw new HttpError(429, 'Too many incorrect OTP attempts. Request a new OTP.');
  }
  if (!verifyPassword(cleanOtp, row.code_hash)) {
    const attempts = Number(row.attempts) + 1;
    db.prepare('UPDATE login_otps SET attempts = ?, used = ? WHERE id = ?').run(
      attempts,
      attempts >= cfg.maxAttempts ? 1 : 0,
      row.id
    );
    const remaining = Math.max(0, cfg.maxAttempts - attempts);
    throw new HttpError(
      401,
      remaining > 0
        ? `Incorrect OTP. ${remaining} attempt(s) remaining.`
        : 'Too many incorrect OTP attempts. Request a new OTP.'
    );
  }
  return row;
}

async function validateSuperAdminCredentials(
  db: ReturnType<typeof getDb>,
  username?: string,
  password?: string
) {
  const configuredUsername = getEnvSetting('SUPER_ADMIN_USERNAME').trim();
  const configuredPassword = getEnvSetting('SUPER_ADMIN_PASSWORD');
  if (!configuredUsername || !configuredPassword) {
    throw new HttpError(
      400,
      'Super Admin credentials are not configured. Please set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD in .env.'
    );
  }
  if (!username?.trim() || !password) throw new HttpError(400, 'Username and password are required.');
  const inputUserHash = crypto.createHash('sha256').update(username.trim()).digest();
  const expectedUserHash = crypto.createHash('sha256').update(configuredUsername).digest();
  const inputPassHash = crypto.createHash('sha256').update(password).digest();
  const expectedPassHash = crypto.createHash('sha256').update(configuredPassword).digest();
  if (
    !crypto.timingSafeEqual(inputUserHash, expectedUserHash) ||
    !crypto.timingSafeEqual(inputPassHash, expectedPassHash)
  ) {
    throw new HttpError(401, 'Invalid Super Admin username or password.');
  }
  const row = db
    .prepare("SELECT * FROM users WHERE role = 'super_admin' AND status = 'active' ORDER BY rowid ASC LIMIT 1")
    .get() as any;
  if (!row) throw new HttpError(404, 'No active Super Admin account found in database.');
  return { row, configuredUsername };
}

authRouter.post('/request-otp', async (req, res, next) => {
  try {
    const db = getDb();
    const { email, password, orgId } = req.body as {
      email?: string;
      password?: string;
      orgId?: string;
    };

    const settings = getPlatformSettings(db);
    const { row, effectiveOrgId } = authenticateCredentials(db, email, password, orgId);
    const data = await issueOtpChallenge(db, row, effectiveOrgId, settings);
    res.json({ data });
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

    const { row, effectiveOrgId } = authenticateCredentials(db, email, password, orgId);
    const now = new Date().toISOString();
    const otpRow = verifyOtpChallenge(db, row, challengeId, otp, settings);

    const token = generateSessionToken();
    db.transaction(() => {
      db.prepare('UPDATE login_otps SET used = 1, used_at = ? WHERE id = ?').run(now, otpRow.id);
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

authRouter.post('/super-admin/request-otp', async (req, res, next) => {
  try {
    const db = getDb();
    const settings = getPlatformSettings(db);
    const { username, password } = req.body as { username?: string; password?: string };
    const { row } = await validateSuperAdminCredentials(db, username, password);
    const data = await issueOtpChallenge(db, row, row.org_id, settings);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/super-admin/login', (req, res, next) => {
  try {
    const db = getDb();
    const settings = getPlatformSettings(db);
    const { username, password, otp, challengeId } = req.body as {
      username?: string;
      password?: string;
      otp?: string;
      challengeId?: string;
    };

    return (async () => {
      const { row, configuredUsername } = await validateSuperAdminCredentials(db, username, password);
      const otpRow = verifyOtpChallenge(db, row, challengeId, otp, settings);
      const now = new Date().toISOString();
      const token = generateSessionToken();
      db.transaction(() => {
        db.prepare('UPDATE login_otps SET used = 1, used_at = ? WHERE id = ?').run(now, otpRow.id);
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
    })().catch(next);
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
            VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, 0, ?, ?)
          `).run(
            invitedUserId,
            newOrgId,
            displayName || 'Team Member',
            email,
            invitedRole,
            settings.defaultDepartment || 'Operations',
            invitedRole === 'employee' ? 'pending' : 'verified',
            (displayName || 'TM').slice(0, 2).toUpperCase(),
            now,
            hashPassword(tempPw)
          );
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
