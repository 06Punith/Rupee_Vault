import type { Request } from 'express';
import type Database from 'better-sqlite3';
import type { Role, User } from '../types.js';
import { mapUserRow } from '../db/repository.js';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AuthContext {
  user: User;
  orgId: string;
  token: string;
}

export function resolveAuthContext(db: Database.Database, req: Request): AuthContext {
  const authHeader = req.header('authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    throw new HttpError(401, 'Authentication required: Bearer session token missing.');
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new HttpError(401, 'Authentication required: empty session token.');
  }

  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.*, s.org_id AS session_org_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`
    )
    .get(token, now) as any;

  if (!row) {
    throw new HttpError(401, 'Session expired or invalid. Please sign in again.');
  }
  if (row.status !== 'active') {
    throw new HttpError(403, 'User account is inactive.');
  }

  const user = mapUserRow(row);
  return {
    user,
    orgId: row.session_org_id || user.orgId,
    token,
  };
}

export function resolveActor(db: Database.Database, req: Request): User {
  return resolveAuthContext(db, req).user;
}

const ORGANISATION_ADMIN_ROLES: Role[] = ['org_admin', 'finance', 'super_admin'];

/**
 * Enforces that the authenticated actor holds one of the allowed roles.
 * Authentication only proves identity; this is the authorization gate that
 * must be called by every sensitive route.
 */
export function requireRoles(actor: User, ...roles: Role[]): void {
  if (!roles.includes(actor.role)) {
    throw new HttpError(403, 'You do not have permission to perform this action.');
  }
}

/** Convenience guard for organisation-level money / policy administration. */
export function requireOrgAdminOrFinance(actor: User): void {
  requireRoles(actor, ...ORGANISATION_ADMIN_ROLES);
}

/**
 * Ensures a non-super-admin can only act on their own organisation.
 * Super Admin retains cross-tenant access for platform governance.
 */
export function assertSameOrg(actor: User, orgId: string, ctxOrgId: string): void {
  if (actor.role !== 'super_admin' && orgId !== ctxOrgId) {
    throw new HttpError(403, 'Cannot access another organisation’s data.');
  }
}
