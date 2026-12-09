import crypto from 'node:crypto';
import { Router } from 'express';
import { getDb } from '../db/connection.js';
import {
  appendAuditLog,
  ensureEmployeeSubWallet,
  getErpEvents,
  getErpIntegrations,
  getPlatformSettings,
  getPolicies,
  getPolicyById,
  getReferenceData,
  getUsers,
  mapUserRow,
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
import type { PolicyRules, Role } from '../types.js';
import { hashPassword } from '../utils/crypto.js';
import { computeRulesHash } from '../utils/hash.js';

export const orgAdminRouter = Router();

function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || 'U';
}

function notifyRoles(
  db: ReturnType<typeof getDb>,
  title: string,
  message: string,
  roles: Role[],
  now: string
): void {
  db.prepare(`
    INSERT INTO notifications (id, title, message, target_roles_json, read, timestamp)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(`ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, title, message, JSON.stringify(roles), now);
}

orgAdminRouter.get('/users', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    requireOrgAdminOrFinance(ctx.user);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: getUsers(db, orgScope) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/users', (req, res, next) => {
  try {
    const db = getDb();
    const {
      orgId,
      name,
      email,
      role,
      department,
      password,
      confirmPassword,
      employeeId,
      username,
      mobileNumber,
    } = req.body as {
      orgId?: string;
      name?: string;
      email?: string;
      role?: Role;
      department?: string;
      password?: string;
      confirmPassword?: string;
      employeeId?: string;
      username?: string;
      mobileNumber?: string;
    };

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Org Admin or Finance can register users.');
    }

    if (!name?.trim() || !email?.trim() || !role || !department?.trim()) {
      throw new HttpError(400, 'Name, email, role, and department are required.');
    }

    const inviteableRoles = getReferenceData(db)
      .roleDefinitions.filter((r) => r.allowInvite)
      .map((r) => r.role);
    if (!inviteableRoles.includes(role)) {
      throw new HttpError(400, `Role must be one of: ${inviteableRoles.join(', ')}.`);
    }

    const targetOrgId = actor.role === 'super_admin' ? orgId || ctx.orgId : ctx.orgId;
    if (orgId && actor.role !== 'super_admin' && orgId !== ctx.orgId) {
      throw new HttpError(403, 'Cannot register users for another organisation.');
    }

    const existingEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email.trim());
    if (existingEmail) {
      throw new HttpError(409, 'A user with this email address already exists.');
    }

    const now = new Date().toISOString();

    if (role === 'employee') {
      const cleanEmpId = (employeeId || '').trim();
      const cleanUsername = (username || '').trim();
      const cleanMobile = (mobileNumber || '').trim();
      const initialPassword = password || '';

      if (!cleanEmpId) {
        throw new HttpError(400, 'Employee ID is required.');
      }
      if (!cleanUsername) {
        throw new HttpError(400, 'Employee Username is required.');
      }
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(cleanUsername)) {
        throw new HttpError(400, 'Employee Username must be 3–40 characters (letters, numbers, ., _, -).');
      }
      if (!cleanMobile || cleanMobile.replace(/\D/g, '').length < 10) {
        throw new HttpError(400, 'Valid Mobile Number (at least 10 digits) is required.');
      }
      if (!initialPassword || initialPassword.length < 6) {
        throw new HttpError(400, 'Initial Password must be at least 6 characters.');
      }
      if (confirmPassword !== undefined && initialPassword !== confirmPassword) {
        throw new HttpError(400, 'Initial Password and Confirm Password do not match.');
      }

      const duplicateEmpId = db.prepare('SELECT id FROM users WHERE LOWER(id) = LOWER(?)').get(cleanEmpId);
      if (duplicateEmpId) {
        throw new HttpError(409, `Employee ID "${cleanEmpId}" already exists.`);
      }

      const duplicateUsername = db
        .prepare("SELECT id FROM users WHERE username IS NOT NULL AND TRIM(username) <> '' AND LOWER(username) = LOWER(?)")
        .get(cleanUsername);
      if (duplicateUsername) {
        throw new HttpError(409, `Employee Username "${cleanUsername}" is already taken.`);
      }

      const duplicateWallet = db
        .prepare("SELECT id FROM wallets WHERE org_id = ? AND owner_type = 'employee' AND LOWER(owner_id) = LOWER(?)")
        .get(targetOrgId, cleanEmpId);
      if (duplicateWallet) {
        throw new HttpError(409, `An employee wallet is already linked to Employee ID "${cleanEmpId}".`);
      }

      const pwHash = hashPassword(initialPassword);
      let createdWallet: ReturnType<typeof ensureEmployeeSubWallet> | null = null;

      db.transaction(() => {
        db.prepare(`
          INSERT INTO users (id, org_id, name, email, username, mobile_number, role, department, kyc_status, status, avatar_initials, two_factor_enabled, created_at, last_active_at, vendor_id, password_hash)
          VALUES (?, ?, ?, ?, ?, ?, 'employee', ?, 'verified', 'active', ?, 0, ?, ?, NULL, ?)
        `).run(
          cleanEmpId,
          targetOrgId,
          name.trim(),
          email.trim(),
          cleanUsername,
          cleanMobile,
          department.trim(),
          computeInitials(name),
          now,
          now,
          pwHash
        );
        db.prepare('UPDATE orgs SET active_users = active_users + 1 WHERE id = ?').run(targetOrgId);
        createdWallet = ensureEmployeeSubWallet(db, {
          orgId: targetOrgId,
          userId: cleanEmpId,
          userName: name.trim(),
        });
        appendAuditLog(
          db,
          actor,
          'EMPLOYEE_REGISTERED',
          `${name.trim()} (${cleanEmpId} • @${cleanUsername} • Wallet ${createdWallet.id})`
        );
      })();

      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(cleanEmpId) as any;
      res.status(201).json({ data: { ...mapUserRow(row), wallet: createdWallet } });
      return;
    }

    // Existing vendor registration flow (unchanged)
    const id = `V-${Date.now().toString().slice(-4)}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const temporaryPassword = password?.trim() || crypto.randomBytes(6).toString('base64url');
    const pwHash = hashPassword(temporaryPassword);

    db.transaction(() => {
      const linkedVendorId = `ven-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
      db.prepare(`
        INSERT INTO vendors (id, org_id, name, gstin, pan, bank_account, ifsc, kyc_status, total_received_inr)
        VALUES (?, ?, ?, '', '', '', '', 'verified', 0)
      `).run(linkedVendorId, targetOrgId, name.trim());

      db.prepare(`
        INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials, two_factor_enabled, created_at, last_active_at, vendor_id, password_hash)
        VALUES (?, ?, ?, ?, ?, ?, 'verified', 'active', ?, 0, ?, ?, ?, ?)
      `).run(
        id,
        targetOrgId,
        name.trim(),
        email.trim(),
        role,
        department.trim(),
        computeInitials(name),
        now,
        now,
        linkedVendorId,
        pwHash
      );
      db.prepare('UPDATE orgs SET active_users = active_users + 1 WHERE id = ?').run(targetOrgId);
      appendAuditLog(db, actor, 'USER_ADDED', `${name.trim()} (${role})`);
    })();

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    res.status(201).json({ data: { ...mapUserRow(row), temporaryPassword } });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/users/bulk', (req, res, next) => {
  try {
    const db = getDb();
    const { orgId, users: items } = req.body as {
      orgId?: string;
      users?: Array<{ name: string; email: string; role: Role; department: string; password?: string }>;
    };

    if (!Array.isArray(items) || items.length === 0) {
      throw new HttpError(400, 'At least one user row is required for bulk import.');
    }

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Org Admin or Finance can bulk import users.');
    }
    const settings = getPlatformSettings(db);
    const inviteableRoles = getReferenceData(db)
      .roleDefinitions.filter((r) => r.allowInvite)
      .map((r) => r.role);
    const defaultRole: Role = inviteableRoles.includes('employee') ? 'employee' : inviteableRoles[0] || 'employee';
    const targetOrgId = orgId || ctx.orgId;
    const now = new Date().toISOString();
    const stamp = Date.now().toString().slice(-3);
    const createdIds: string[] = [];

    db.transaction(() => {
      const insertStmt = db.prepare(`
        INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials, two_factor_enabled, last_active_at, vendor_id, password_hash)
        VALUES (?, ?, ?, ?, ?, ?, 'verified', 'active', ?, 0, ?, ?, ?)
      `);
      items.forEach((p, idx) => {
        const safeRole = inviteableRoles.includes(p.role) ? p.role : defaultRole;
        const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(p.email.trim());
        if (!exists) {
          const prefix = safeRole === 'vendor' ? 'V' : 'E';
          const id = `${prefix}-${stamp}${idx}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
          const pwHash = hashPassword(p.password?.trim() || crypto.randomBytes(6).toString('base64url'));
          let linkedVendorId: string | null = null;
          if (safeRole === 'vendor') {
            linkedVendorId = `ven-${Date.now().toString(36)}-${idx}-${crypto.randomBytes(1).toString('hex')}`;
            db.prepare(`
              INSERT INTO vendors (id, org_id, name, gstin, pan, bank_account, ifsc, kyc_status, total_received_inr)
              VALUES (?, ?, ?, '', '', '', '', 'verified', 0)
            `).run(linkedVendorId, targetOrgId, p.name.trim());
          }
          insertStmt.run(
            id,
            targetOrgId,
            p.name.trim(),
            p.email.trim(),
            safeRole,
            (p.department || settings.defaultDepartment).trim(),
            computeInitials(p.name),
            now,
            linkedVendorId,
            pwHash
          );
          if (safeRole === 'employee') {
            ensureEmployeeSubWallet(db, {
              orgId: targetOrgId,
              userId: id,
              userName: p.name.trim(),
            });
          }
          createdIds.push(id);
        }
      });
      if (createdIds.length > 0) {
        db.prepare('UPDATE orgs SET active_users = active_users + ? WHERE id = ?').run(createdIds.length, targetOrgId);
      }
      appendAuditLog(db, actor, 'USERS_BULK_IMPORTED', `${createdIds.length} users`);
    })();

    const created = createdIds.map((id) => mapUserRow(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
    res.status(201).json({ data: created });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.patch('/users/:id', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { kycStatus, status, twoFactorEnabled } = req.body as {
      kycStatus?: 'verified' | 'pending' | 'rejected';
      status?: 'active' | 'inactive';
      twoFactorEnabled?: boolean;
    };

    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'User not found.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only Org Admin or Finance can update users.');
    }
    if (actor.role !== 'super_admin' && existing.org_id !== ctx.orgId) {
      throw new HttpError(403, 'Cannot update users from another organisation.');
    }

    db.transaction(() => {
      if (kycStatus) {
        db.prepare('UPDATE users SET kyc_status = ? WHERE id = ?').run(kycStatus, id);
        appendAuditLog(db, actor, 'USER_KYC_UPDATED', `${existing.name} (${kycStatus})`);
      }
      if (status) {
        db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, id);
        appendAuditLog(db, actor, status === 'active' ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', existing.name);
      }
      if (typeof twoFactorEnabled === 'boolean') {
        db.prepare('UPDATE users SET two_factor_enabled = ? WHERE id = ?').run(twoFactorEnabled ? 1 : 0, id);
        appendAuditLog(db, actor, 'USER_2FA_UPDATED', `${existing.name} (${twoFactorEnabled ? 'enabled' : 'disabled'})`);
      }
    })();

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    res.json({ data: mapUserRow(updated) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.get('/users/:id', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only authorized Org Admin or Finance administrators can view user details.');
    }

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as any;
    if (!row) throw new HttpError(404, 'User not found.');
    if (actor.role !== 'super_admin' && row.org_id !== ctx.orgId) {
      throw new HttpError(403, 'Cannot view details for users in another organisation.');
    }

    const user = mapUserRow(row);
    if (row.role === 'employee') {
      const walletRow = db
        .prepare("SELECT * FROM wallets WHERE org_id = ? AND owner_type = 'employee' AND owner_id = ? LIMIT 1")
        .get(row.org_id, row.id) as any;
      res.json({
        data: {
          user,
          wallet: walletRow ? mapWalletRow(walletRow) : null,
        },
      });
      return;
    }

    if (row.role === 'vendor') {
      const vendorRow = row.vendor_id
        ? (db.prepare('SELECT * FROM vendors WHERE id = ?').get(row.vendor_id) as any)
        : null;
      res.json({
        data: {
          user,
          vendor: vendorRow ? mapVendorRow(vendorRow) : null,
        },
      });
      return;
    }

    res.json({ data: { user } });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/users/:id/reset-password', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    if (actor.role !== 'org_admin' && actor.role !== 'finance' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Only authorized Org Admin or Finance administrators can reset passwords.');
    }

    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as any;
    if (!target) throw new HttpError(404, 'User not found.');
    if (actor.role !== 'super_admin' && target.org_id !== ctx.orgId) {
      throw new HttpError(403, 'Cannot reset password for users in another organisation.');
    }
    if (target.role === 'super_admin' && actor.role !== 'super_admin') {
      throw new HttpError(403, 'Cannot reset Super Admin password.');
    }

    const { newPassword, confirmPassword } = (req.body || {}) as {
      newPassword?: string;
      confirmPassword?: string;
    };

    const pw = typeof newPassword === 'string' ? newPassword : '';
    if (pw.length < 8) {
      throw new HttpError(400, 'Password must contain at least 8 characters.');
    }
    if (!/[A-Z]/.test(pw)) {
      throw new HttpError(400, 'Password must contain at least one uppercase letter.');
    }
    if (!/[a-z]/.test(pw)) {
      throw new HttpError(400, 'Password must contain at least one lowercase letter.');
    }
    if (!/[0-9]/.test(pw)) {
      throw new HttpError(400, 'Password must contain at least one number.');
    }
    if (!/[^A-Za-z0-9]/.test(pw)) {
      throw new HttpError(400, 'Password must contain at least one special character.');
    }
    if (confirmPassword !== undefined && confirmPassword !== pw) {
      throw new HttpError(400, 'New Password and Confirm New Password must match.');
    }

    const newHash = hashPassword(pw);
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, target.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      db.prepare('UPDATE login_otps SET used = 1 WHERE user_id = ? AND used = 0').run(target.id);
      appendAuditLog(
        db,
        actor,
        'USER_PASSWORD_RESET',
        `Admin ${actor.id} (${actor.name}) reset password for ${target.id} (${target.name} • ${target.role}) at ${now}`,
        'org'
      );
    })();

    res.json({
      data: {
        reset: true,
        userId: target.id,
        sessionsInvalidated: true,
        timestamp: now,
      },
    });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.get('/policies', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const orgScope = ctx.user.role === 'super_admin' ? undefined : ctx.orgId;
    res.json({ data: getPolicies(db, orgScope) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.get('/policies/:id', (req, res, next) => {
  try {
    const db = getDb();
    const ctx = resolveAuthContext(db, req);
    const policy = getPolicyById(db, req.params.id);
    if (!policy) throw new HttpError(404, 'Policy not found.');
    if (ctx.user.role !== 'super_admin' && policy.orgId !== ctx.orgId) {
      throw new HttpError(404, 'Policy not found.');
    }
    res.json({ data: policy });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/policies', (req, res, next) => {
  try {
    const db = getDb();
    const { orgId, name, description, budgetInr, rules } = req.body as {
      orgId?: string;
      name?: string;
      description?: string;
      budgetInr?: number;
      rules?: PolicyRules;
      submitImmediately?: boolean;
    };

    if (!name?.trim()) throw new HttpError(400, 'Policy name is required.');
    if (typeof budgetInr !== 'number' || !Number.isFinite(budgetInr) || budgetInr <= 0) {
      throw new HttpError(400, 'Budget cap must be greater than ₹0.');
    }
    if (!rules) throw new HttpError(400, 'Policy rules are required.');

    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    const targetOrgId = orgId || ctx.orgId;
    assertSameOrg(actor, targetOrgId, ctx.orgId);
    const rulesHash = computeRulesHash(rules, budgetInr);
    const now = new Date().toISOString();
    const id = `pol-${Date.now().toString(36)}`;
    const status = 'pending_approval';

    db.transaction(() => {
      db.prepare(`
        INSERT INTO policies (id, org_id, name, description, budget_inr, spent_inr, status, suspended, suspended_at, rules_json, rules_hash, version, created_by, created_by_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, 0, NULL, ?, ?, 1, ?, ?, ?, ?)
      `).run(
        id,
        targetOrgId,
        name.trim(),
        (description || '').trim(),
        budgetInr,
        status,
        JSON.stringify(rules),
        rulesHash,
        actor.id,
        actor.name,
        now,
        now
      );

      db.prepare(`
        INSERT INTO policy_versions (policy_id, version, budget_inr, rules_hash, summary, changed_by, changed_at)
        VALUES (?, 1, ?, ?, ?, ?, ?)
      `).run(
        id,
        budgetInr,
        rulesHash,
        'Created in Rule Engine.',
        actor.name,
        now
      );

      db.prepare(`
        INSERT INTO policy_approval_events (id, policy_id, actor_id, actor_name, actor_role, action, comment, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `ah-${Date.now()}`,
        id,
        actor.id,
        actor.name,
        actor.role,
        'created',
        'Policy created.',
        now
      );

      notifyRoles(
        db,
        'Policy Awaiting Approval',
        `${actor.name} submitted "${name.trim()}" (₹${budgetInr}) for verification.`,
        ['org_admin', 'finance'],
        now
      );

      appendAuditLog(db, actor, 'POLICY_CREATED', name.trim());
    })();

    res.status(201).json({ data: getPolicyById(db, id) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.patch('/policies/:id/suspend', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { suspended } = req.body as { suspended?: boolean };

    const existing = getPolicyById(db, id);
    if (!existing) throw new HttpError(404, 'Policy not found.');
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    assertSameOrg(actor, existing.orgId, ctx.orgId);
    if (existing.status === 'pending_approval' || existing.status === 'rejected') {
      throw new HttpError(400, 'Only approved (active) or suspended policies can be suspended or restored.');
    }
    const nextSuspended = typeof suspended === 'boolean' ? suspended : !existing.suspended;
    const nextStatus = nextSuspended ? 'suspended' : 'active';
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare(
        'UPDATE policies SET suspended = ?, status = ?, suspended_at = ?, updated_at = ? WHERE id = ?'
      ).run(nextSuspended ? 1 : 0, nextStatus, nextSuspended ? now : null, now, id);
      appendAuditLog(db, actor, nextSuspended ? 'POLICY_SUSPENDED' : 'POLICY_RESTORED', existing.name);
    })();

    res.json({ data: getPolicyById(db, id) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/policies/:id/submit', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const existing = getPolicyById(db, id);
    if (!existing) throw new HttpError(404, 'Policy not found.');
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    assertSameOrg(actor, existing.orgId, ctx.orgId);
    if (existing.status === 'active' || existing.status === 'suspended') {
      throw new HttpError(400, 'Policy is already approved. Suspend it instead of resubmitting.');
    }
    if (existing.status === 'pending_approval') {
      res.json({ data: getPolicyById(db, id) });
      return;
    }
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare(
        "UPDATE policies SET suspended = 0, status = 'pending_approval', suspended_at = NULL, updated_at = ? WHERE id = ?"
      ).run(now, id);
      db.prepare(`
        INSERT INTO policy_approval_events (id, policy_id, actor_id, actor_name, actor_role, action, comment, timestamp)
        VALUES (?, ?, ?, ?, ?, 'submitted', ?, ?)
      `).run(`ah-${Date.now()}`, id, actor.id, actor.name, actor.role, 'Submitted for approval.', now);
      notifyRoles(
        db,
        'Policy Awaiting Approval',
        `${actor.name} resubmitted "${existing.name}" (₹${existing.budgetInr}) for verification.`,
        ['org_admin', 'finance'],
        now
      );
      appendAuditLog(db, actor, 'POLICY_SUBMITTED', existing.name);
    })();

    res.json({ data: getPolicyById(db, id) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/policies/:id/comments', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { comment } = req.body as { comment?: string };
    if (!comment?.trim()) throw new HttpError(400, 'Comment text is required.');

    const existing = getPolicyById(db, id);
    if (!existing) throw new HttpError(404, 'Policy not found.');
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    assertSameOrg(actor, existing.orgId, ctx.orgId);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO policy_approval_events (id, policy_id, actor_id, actor_name, actor_role, action, comment, timestamp)
      VALUES (?, ?, ?, ?, ?, 'commented', ?, ?)
    `).run(`ah-${Date.now()}`, id, actor.id, actor.name, actor.role, comment.trim(), now);

    res.json({ data: getPolicyById(db, id) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/policies/:id/decision', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { decision, reason } = req.body as {
      decision?: 'approved' | 'rejected';
      reason?: string;
    };
    if (decision !== 'approved' && decision !== 'rejected') {
      throw new HttpError(400, 'Decision must be "approved" or "rejected".');
    }

    const existing = getPolicyById(db, id);
    if (!existing) throw new HttpError(404, 'Policy not found.');
    const ctx = resolveAuthContext(db, req);
    const actor = ctx.user;
    requireOrgAdminOrFinance(actor);
    assertSameOrg(actor, existing.orgId, ctx.orgId);
    if (existing.status !== 'pending_approval') {
      throw new HttpError(400, 'Policy is not awaiting approval.');
    }

    if (decision === 'approved' && existing.createdBy === actor.id) {
      throw new HttpError(403, 'Maker-Checker Violation: Policy creator cannot approve their own policy.');
    }

    const now = new Date().toISOString();
    const comment = reason?.trim() || (decision === 'approved' ? 'Approved by Finance.' : 'Returned for revision.');
    const nextStatus = decision === 'approved' ? 'active' : 'rejected';

    db.transaction(() => {
      db.prepare('UPDATE policies SET status = ?, suspended = 0, suspended_at = NULL, updated_at = ? WHERE id = ?').run(
        nextStatus,
        now,
        id
      );
      db.prepare(`
        INSERT INTO policy_approval_events (id, policy_id, actor_id, actor_name, actor_role, action, comment, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(`ah-${Date.now()}`, id, actor.id, actor.name, actor.role, decision, comment, now);
      notifyRoles(
        db,
        decision === 'approved' ? 'Policy Approved' : 'Policy Returned for Revision',
        `${actor.name} ${decision} "${existing.name}".${comment ? ` ${comment}` : ''}`,
        ['org_admin', 'finance'],
        now
      );
      appendAuditLog(db, actor, decision === 'approved' ? 'POLICY_APPROVED' : 'POLICY_REJECTED', existing.name);
    })();

    res.json({ data: getPolicyById(db, id) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.get('/erp/integrations', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireOrgAdminOrFinance(actor);
    res.json({ data: getErpIntegrations(db) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.get('/erp/events', (req, res, next) => {
  try {
    const db = getDb();
    const actor = resolveActor(db, req);
    requireOrgAdminOrFinance(actor);
    res.json({ data: getErpEvents(db) });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.patch('/erp/integrations/:id', (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;
    const { endpointUrl, connected } = req.body as {
      endpointUrl?: string;
      connected?: boolean;
    };

    const existing = db.prepare('SELECT * FROM erp_integrations WHERE id = ?').get(id) as any;
    if (!existing) throw new HttpError(404, 'ERP integration not found.');

    const actor = resolveActor(db, req);
    requireOrgAdminOrFinance(actor);
    const nextUrl = endpointUrl?.trim() || existing.endpoint_url;
    const nextConn = typeof connected === 'boolean' ? connected : true;

    db.transaction(() => {
      db.prepare('UPDATE erp_integrations SET connected = ?, endpoint_url = ? WHERE id = ?').run(
        nextConn ? 1 : 0,
        nextUrl,
        id
      );
      appendAuditLog(db, actor, 'ERP_CONNECTOR_UPDATED', `${existing.name} (${nextUrl})`);
    })();

    const updated = db.prepare('SELECT * FROM erp_integrations WHERE id = ?').get(id) as any;
    res.json({
      data: {
        id: updated.id,
        name: updated.name,
        method: updated.method,
        connected: Boolean(updated.connected),
        endpointUrl: updated.endpoint_url,
        fieldMappings: JSON.parse(updated.field_mappings_json),
      },
    });
  } catch (err) {
    next(err);
  }
});

orgAdminRouter.post('/erp/sync', (req, res, next) => {
  try {
    const db = getDb();
    const { system, voucherNo } = req.body as {
      orgId?: string;
      system?: string;
      voucherNo?: string;
    };
    if (!system?.trim()) throw new HttpError(400, 'ERP system name is required.');

    const actor = resolveActor(db, req);
    requireOrgAdminOrFinance(actor);
    const now = new Date().toISOString();

    db.transaction(() => {
      if (voucherNo) {
        db.prepare(`
          UPDATE erp_events
          SET status = 'success', attempts = attempts + 1, error_message = NULL, timestamp = ?
          WHERE voucher_no = ? AND system = ?
        `).run(now, voucherNo, system);
      } else {
        const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM erp_events').get() as { cnt: number };
        db.prepare(`
          INSERT INTO erp_events (id, system, voucher_no, event_type, attempts, status, error_message, timestamp)
          VALUES (?, ?, ?, 'MANUAL_BATCH_SYNC', 1, 'success', NULL, ?)
        `).run(
          `ee-${Date.now()}`,
          system,
          `RV-SYNC-${String(countRow.cnt + 1).padStart(3, '0')}`,
          now
        );
      }
      appendAuditLog(db, actor, 'ERP_SYNC_EXECUTED', system);
    })();

    res.json({ data: { synced: true } });
  } catch (err) {
    next(err);
  }
});
