import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  AccountBalance,
  Allocation,
  AuditLogEntry,
  BillCategory,
  BillCategoryOption,
  CompanyBill,
  DeploymentTier,
  ErpEvent,
  ErpIntegration,
  Escrow,
  EscrowDispute,
  EscrowMilestone,
  ExpenseReceipt,
  KeyboardShortcutItem,
  LedgerLine,
  MarketingFaq,
  MarketingHighlightItem,
  MarketingNavLink,
  MarketingPartner,
  MarketingRoadmapItem,
  MarketingRuleShowcaseItem,
  MarketingSupportChannel,
  MarketingTestimonial,
  MarketingWorkflowItem,
  MccCatalogItem,
  NavItemConfig,
  NotificationItem,
  Organisation,
  Plan,
  PlatformInvoice,
  PlatformSettings,
  Policy,
  PolicyApprovalEvent,
  PolicyTriggerTypeOption,
  PolicyValidityPreset,
  PolicyVersion,
  PublicMarketingContent,
  ReconciliationItem,
  ReferenceData,
  Role,
  RoleDefinition,
  SavedTableView,
  SubscriptionOrder,
  SupportTicket,
  Transaction,
  User,
  UserPreferences,
  Vendor,
  Wallet,
} from '../types.js';
import { computeAuditEntryHash } from '../utils/hash.js';

export interface DatabaseSnapshot {
  users: User[];
  orgs: Organisation[];
  plans: Plan[];
  platformInvoices: PlatformInvoice[];
  subscriptionOrders?: SubscriptionOrder[];
  wallets: Wallet[];
  policies: Policy[];
  allocations: Allocation[];
  bills: CompanyBill[];
  vendors: Vendor[];
  escrows: Escrow[];
  transactions: Transaction[];
  expenseReceipts: ExpenseReceipt[];
  supportTickets: SupportTicket[];
  accounts: AccountBalance[];
  reconciliation: ReconciliationItem[];
  erpIntegrations: ErpIntegration[];
  erpEvents: ErpEvent[];
  auditLogs: AuditLogEntry[];
  notifications: NotificationItem[];
  settings: PlatformSettings;
  referenceData: ReferenceData;
  userPreferences?: UserPreferences;
  savedViews?: SavedTableView[];
}

export function mapUserRow(row: any): User {
  return {
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    email: row.email,
    ...(row.username ? { username: row.username } : {}),
    ...(row.mobile_number ? { mobileNumber: row.mobile_number } : {}),
    role: row.role,
    department: row.department,
    kycStatus: row.kyc_status,
    status: row.status,
    avatarInitials: row.avatar_initials,
    twoFactorEnabled: Boolean(row.two_factor_enabled),
    createdAt: row.created_at || row.last_active_at,
    lastActiveAt: row.last_active_at,
    ...(row.vendor_id ? { vendorId: row.vendor_id } : {}),
  };
}

export function mapOrgRow(row: any): Organisation {
  return {
    id: row.id,
    name: row.name,
    industry: row.industry,
    gstin: row.gstin,
    city: row.city,
    planId: row.plan_id,
    activeUsers: row.active_users,
    seatLimit: row.seat_limit,
    mrrInr: row.mrr_inr,
    status: row.status,
    kybStatus: row.kyb_status || 'pending',
    kybPan: row.kyb_pan || null,
    kybCin: row.kyb_cin || null,
    kybSignatoryName: row.kyb_signatory_name || null,
    bankAccountHolderName: row.bank_account_holder_name || null,
    bankName: row.bank_name || null,
    bankAccountMasked: row.bank_account_masked || null,
    bankIfsc: row.bank_ifsc || null,
    kybVerifiedAt: row.kyb_verified_at || null,
  };
}

export function mapWalletRow(w: any): Wallet {
  let rules = undefined;
  if (w.rules_json && typeof w.rules_json === 'string' && w.rules_json !== '{}') {
    try {
      rules = JSON.parse(w.rules_json);
    } catch {
      rules = undefined;
    }
  }
  return {
    id: w.id,
    orgId: w.org_id,
    ownerType: w.owner_type,
    ownerId: w.owner_id,
    ownerName: w.owner_name,
    rail: w.rail,
    balanceInr: w.balance_inr,
    balancePaise: typeof w.balance_paise === 'number' ? w.balance_paise : Math.round((w.balance_inr || 0) * 100),
    walletType: w.wallet_type || 'ORG_POOL',
    parentWalletId: w.parent_wallet_id ?? null,
    tokenRail: w.token_rail || w.rail,
    ...(rules ? { rules } : {}),
    ...(w.created_at ? { createdAt: w.created_at } : {}),
    frozen: Boolean(w.frozen),
    externalRef: w.external_ref,
    pinSet: Boolean(w.pin_hash),
  };
}

export function mapAllocationRow(a: any): Allocation {
  return {
    id: a.id,
    orgId: a.org_id,
    policyId: a.policy_id,
    policyName: a.policy_name,
    walletId: a.wallet_id,
    assigneeId: a.assignee_id,
    assigneeName: a.assignee_name,
    amountInr: a.amount_inr,
    spentInr: Number(a.spent_inr) || 0,
    reservedInr: Number(a.reserved_inr) || 0,
    kycLockedInr: Number(a.kyc_locked_inr) || 0,
    refundedInr: Number(a.refunded_inr) || 0,
    remainingInr: a.remaining_inr,
    expiresAt: a.expires_at,
    autoRefundScheduled: Boolean(a.auto_refund_scheduled),
    rulesHash: a.rules_hash,
    status: a.status,
    ...(a.treasury_wallet_id ? { treasuryWalletId: a.treasury_wallet_id } : { treasuryWalletId: null }),
    ...(a.refund_status ? { refundStatus: a.refund_status } : {}),
    ...(a.refunded_at ? { refundedAt: a.refunded_at } : {}),
    ...(a.last_processing_attempt ? { lastProcessingAttempt: a.last_processing_attempt } : {}),
    ...(a.processing_reference ? { processingReference: a.processing_reference } : {}),
    ...(a.failure_reason ? { failureReason: a.failure_reason } : {}),
    ...(a.created_at ? { createdAt: a.created_at } : {}),
    ...(a.updated_at ? { updatedAt: a.updated_at } : {}),
  };
}

export function mapBillRow(b: any): CompanyBill {
  return {
    id: b.id,
    orgId: b.org_id,
    category: b.category,
    payeeName: b.payee_name,
    invoiceNo: b.invoice_no,
    dueDate: b.due_date,
    amountInr: b.amount_inr,
    gstInr: b.gst_inr,
    recurring: Boolean(b.recurring),
    ...(b.frequency ? { frequency: b.frequency } : {}),
    status: b.status,
    ...(b.paid_at ? { paidAt: b.paid_at } : {}),
  };
}

export function mapVendorRow(v: any): Vendor {
  return {
    id: v.id,
    orgId: v.org_id,
    name: v.name,
    gstin: v.gstin,
    pan: v.pan,
    bankAccount: v.bank_account,
    ifsc: v.ifsc,
    kycStatus: v.kyc_status,
    totalReceivedInr: v.total_received_inr,
  };
}

export function getPlans(db: Database.Database): Plan[] {
  return (db.prepare('SELECT * FROM plans ORDER BY monthly_price_inr ASC').all() as any[]).map<Plan>((p) => ({
    id: p.id,
    name: p.name,
    monthlyPriceInr: p.monthly_price_inr,
    annualPriceInr: p.annual_price_inr,
    maxUsers: p.max_users,
    perTxnFeeInr: p.per_txn_fee_inr,
    features: JSON.parse(p.features_json),
  }));
}

export function getOrgs(db: Database.Database): Organisation[] {
  return (db.prepare('SELECT * FROM orgs ORDER BY rowid ASC').all() as any[]).map(mapOrgRow);
}

export function getOrgById(db: Database.Database, id: string): Organisation | null {
  const row = db.prepare('SELECT * FROM orgs WHERE id = ?').get(id) as any;
  return row ? mapOrgRow(row) : null;
}

export function getOrgByIdOrName(db: Database.Database, identifier: string): Organisation | null {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  const row = db
    .prepare('SELECT * FROM orgs WHERE LOWER(id) = LOWER(?) OR LOWER(name) = LOWER(?) LIMIT 1')
    .get(trimmed, trimmed) as any;
  return row ? mapOrgRow(row) : null;
}

export function getPlatformInvoices(db: Database.Database): PlatformInvoice[] {
  return (db.prepare('SELECT * FROM platform_invoices ORDER BY rowid DESC').all() as any[]).map<PlatformInvoice>((i) => ({
    id: i.id,
    orgId: i.org_id,
    orgName: i.org_name,
    planName: i.plan_name,
    period: i.period,
    amountInr: i.amount_inr,
    gstInr: i.gst_inr,
    status: i.status,
  }));
}

export function getSubscriptionOrders(db: Database.Database, orgId?: string): SubscriptionOrder[] {
  const sql = `
    SELECT
      o.id,
      o.org_id,
      o.company_name,
      o.industry,
      o.gstin,
      o.city,
      o.admin_name,
      o.admin_email,
      o.plan_id,
      COALESCE(p.name, o.plan_id) AS plan_name,
      o.billing_cycle,
      o.deployment_tier,
      o.amount_paise,
      o.currency,
      o.razorpay_order_id,
      o.razorpay_payment_id,
      o.status,
      o.created_at,
      o.verified_at
    FROM onboarding_orders o
    LEFT JOIN plans p ON p.id = o.plan_id
    ${orgId ? 'WHERE o.org_id = ?' : ''}
    ORDER BY o.created_at DESC, o.rowid DESC
  `;
  const rows = orgId ? (db.prepare(sql).all(orgId) as any[]) : (db.prepare(sql).all() as any[]);
  return rows.map<SubscriptionOrder>((r) => ({
    id: r.id,
    orgId: r.org_id,
    companyName: r.company_name,
    industry: r.industry,
    gstin: r.gstin,
    city: r.city,
    adminName: r.admin_name,
    adminEmail: r.admin_email,
    planId: r.plan_id,
    planName: r.plan_name,
    billingCycle: r.billing_cycle,
    deploymentTier: r.deployment_tier,
    amountInr: Math.round((Number(r.amount_paise) || 0) / 100),
    currency: r.currency || 'INR',
    razorpayOrderId: r.razorpay_order_id,
    razorpayPaymentId: r.razorpay_payment_id ?? null,
    status: r.status,
    createdAt: r.created_at,
    verifiedAt: r.verified_at ?? null,
  }));
}

export function getUsers(db: Database.Database, orgId?: string): User[] {
  const rows = orgId
    ? (db.prepare('SELECT * FROM users WHERE org_id = ? ORDER BY rowid ASC').all(orgId) as any[])
    : (db.prepare('SELECT * FROM users ORDER BY rowid ASC').all() as any[]);
  return rows.map(mapUserRow);
}

export function provisionOrgTreasuryWallets(
  db: Database.Database,
  params: { orgId: string; orgName: string; pinHash: string }
): { treasury: Wallet; escrow: Wallet } {
  const now = new Date().toISOString();
  let treasuryRow = db
    .prepare("SELECT * FROM wallets WHERE org_id = ? AND wallet_type = 'ORG_POOL' LIMIT 1")
    .get(params.orgId) as any;
  if (treasuryRow) {
    db.prepare('UPDATE wallets SET pin_hash = ? WHERE id = ?').run(params.pinHash, treasuryRow.id);
    treasuryRow = db.prepare('SELECT * FROM wallets WHERE id = ?').get(treasuryRow.id);
  } else {
    const treasuryId = `wal-pool-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    db.prepare(`
      INSERT INTO wallets (
        id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise,
        wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref, pin_hash
      ) VALUES (?, ?, 'treasury', ?, ?, 'e₹-W', 0, 0, 'ORG_POOL', NULL, 'e₹-W', '{}', ?, 0, ?, ?)
    `).run(
      treasuryId,
      params.orgId,
      params.orgId,
      `${params.orgName} Master Treasury (ORG_POOL)`,
      now,
      `CBDC-W-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      params.pinHash
    );
    treasuryRow = db.prepare('SELECT * FROM wallets WHERE id = ?').get(treasuryId) as any;
  }

  let escrowRow = db
    .prepare("SELECT * FROM wallets WHERE org_id = ? AND wallet_type = 'ESCROW_POOL' LIMIT 1")
    .get(params.orgId) as any;
  if (!escrowRow) {
    const escrowId = `wal-esc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    db.prepare(`
      INSERT INTO wallets (
        id, org_id, owner_type, owner_id, owner_name, rail, balance_inr, balance_paise,
        wallet_type, parent_wallet_id, token_rail, rules_json, created_at, frozen, external_ref, pin_hash
      ) VALUES (?, ?, 'escrow', ?, ?, 'e₹-W', 0, 0, 'ESCROW_POOL', ?, 'e₹-W', '{}', ?, 0, ?, ?)
    `).run(
      escrowId,
      params.orgId,
      params.orgId,
      `${params.orgName} Milestone Escrow Pool`,
      treasuryRow.id,
      now,
      `CBDC-ESC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      params.pinHash
    );
    escrowRow = db.prepare('SELECT * FROM wallets WHERE id = ?').get(escrowId) as any;
  }
  return { treasury: mapWalletRow(treasuryRow), escrow: mapWalletRow(escrowRow) };
}

export function ensureEmployeeSubWallet(
  db: Database.Database,
  params: { orgId: string; userId: string; userName: string; frozen?: boolean }
): Wallet {
  const existing = db
    .prepare("SELECT * FROM wallets WHERE org_id = ? AND owner_type = 'employee' AND owner_id = ? LIMIT 1")
    .get(params.orgId, params.userId) as any;
  if (existing) {
    return mapWalletRow(existing);
  }

  const master = db
    .prepare(
      `SELECT id FROM wallets
       WHERE org_id = ? AND (wallet_type = 'ORG_POOL' OR owner_type = 'treasury')
       ORDER BY CASE WHEN wallet_type = 'ORG_POOL' THEN 0 ELSE 1 END, rowid ASC
       LIMIT 1`
    )
    .get(params.orgId) as { id: string } | undefined;

  const cleanUserId = params.userId.toLowerCase().replace(/[^a-z0-9]/g, '') || 'emp';
  let walletId = `wal-emp-${cleanUserId}-${crypto.randomBytes(2).toString('hex')}`;
  while (db.prepare('SELECT 1 FROM wallets WHERE id = ?').get(walletId)) {
    walletId = `wal-emp-${cleanUserId}-${crypto.randomBytes(3).toString('hex')}`;
  }
  const now = new Date().toISOString();
  const extRef = `CBDC-R-${params.userId}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  db.prepare(`
    INSERT INTO wallets (
      id, org_id, owner_type, owner_id, owner_name, rail,
      balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at,
      frozen, external_ref
    )
    VALUES (?, ?, 'employee', ?, ?, 'e₹-R', 0, 0, 'EMPLOYEE_SUB', ?, 'e₹-R', '{}', ?, ?, ?)
  `).run(
    walletId,
    params.orgId,
    params.userId,
    `${params.userName} (${params.userId})`,
    master?.id ?? null,
    now,
    params.frozen ? 1 : 0,
    extRef
  );

  const created = db.prepare('SELECT * FROM wallets WHERE id = ?').get(walletId) as any;
  return mapWalletRow(created);
}

export function ensureOrgEmployeeWallets(db: Database.Database, orgId?: string): void {
  const missingEmployees = orgId
    ? (db
        .prepare(
          `SELECT u.id, u.org_id, u.name
           FROM users u
           WHERE u.org_id = ? AND u.role = 'employee' AND u.status = 'active' AND u.kyc_status = 'verified'
             AND NOT EXISTS (
               SELECT 1 FROM wallets w
               WHERE w.org_id = u.org_id AND w.owner_type = 'employee' AND w.owner_id = u.id
             )`
        )
        .all(orgId) as Array<{ id: string; org_id: string; name: string }>)
    : (db
        .prepare(
          `SELECT u.id, u.org_id, u.name
           FROM users u
           WHERE u.role = 'employee' AND u.status = 'active' AND u.kyc_status = 'verified'
             AND NOT EXISTS (
               SELECT 1 FROM wallets w
               WHERE w.org_id = u.org_id AND w.owner_type = 'employee' AND w.owner_id = u.id
             )`
        )
        .all() as Array<{ id: string; org_id: string; name: string }>);

  for (const emp of missingEmployees) {
    ensureEmployeeSubWallet(db, {
      orgId: emp.org_id,
      userId: emp.id,
      userName: emp.name,
    });
  }
}

export function getWalletPaiseBalance(wallet: any): number {
  const fromInr = Math.round(Number(wallet?.balance_inr || 0) * 100);
  if (typeof wallet?.balance_paise === 'number' && wallet.balance_paise === fromInr) {
    return wallet.balance_paise;
  }
  return fromInr;
}

export function adjustWalletBalance(
  db: Database.Database,
  walletId: string,
  deltaInr: number,
  options: { clampZero?: boolean } = {}
): { newBalancePaise: number; newBalanceInr: number } {
  const row = db.prepare('SELECT * FROM wallets WHERE id = ?').get(walletId) as any;
  if (!row) {
    throw new Error(`Wallet not found: ${walletId}`);
  }
  const currentPaise = getWalletPaiseBalance(row);
  const deltaPaise = Math.round(deltaInr * 100);
  const rawNextPaise = currentPaise + deltaPaise;
  const newBalancePaise = options.clampZero ? Math.max(0, rawNextPaise) : rawNextPaise;
  const newBalanceInr = Number((newBalancePaise / 100).toFixed(2));
  db.prepare('UPDATE wallets SET balance_paise = ?, balance_inr = ? WHERE id = ?').run(
    newBalancePaise,
    newBalanceInr,
    walletId
  );
  return { newBalancePaise, newBalanceInr };
}

export function getWallets(db: Database.Database, orgId?: string): Wallet[] {
  ensureOrgEmployeeWallets(db, orgId);
  const rows = orgId
    ? (db.prepare('SELECT * FROM wallets WHERE org_id = ? ORDER BY rowid ASC').all(orgId) as any[])
    : (db.prepare('SELECT * FROM wallets ORDER BY rowid ASC').all() as any[]);
  return rows.map(mapWalletRow);
}

export function getPolicyById(db: Database.Database, id: string): Policy | null {
  const row = db.prepare('SELECT * FROM policies WHERE id = ?').get(id) as any;
  if (!row) return null;

  const versions = (
    db
      .prepare('SELECT version, budget_inr, rules_hash, summary, changed_by, changed_at FROM policy_versions WHERE policy_id = ? ORDER BY version ASC')
      .all(id) as any[]
  ).map<PolicyVersion>((v) => ({
    version: v.version,
    budgetInr: v.budget_inr,
    rulesHash: v.rules_hash,
    summary: v.summary,
    changedBy: v.changed_by,
    changedAt: v.changed_at,
  }));

  const approvalHistory = (
    db
      .prepare('SELECT id, actor_id, actor_name, actor_role, action, comment, timestamp FROM policy_approval_events WHERE policy_id = ? ORDER BY timestamp ASC')
      .all(id) as any[]
  ).map<PolicyApprovalEvent>((ah) => ({
    id: ah.id,
    actorId: ah.actor_id,
    actorName: ah.actor_name,
    actorRole: ah.actor_role,
    action: ah.action,
    ...(ah.comment ? { comment: ah.comment } : {}),
    timestamp: ah.timestamp,
  }));

  const suspended = Boolean(row.suspended) || row.status === 'suspended';
  return {
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    description: row.description,
    budgetInr: row.budget_inr,
    spentInr: row.spent_inr,
    status: suspended ? 'suspended' : row.status,
    suspended,
    suspendedAt: row.suspended_at || null,
    rules: JSON.parse(row.rules_json),
    rulesHash: row.rules_hash,
    version: row.version,
    versions,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    approvalHistory,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getPolicies(db: Database.Database, orgId?: string): Policy[] {
  const rows = orgId
    ? (db.prepare('SELECT id FROM policies WHERE org_id = ? ORDER BY created_at DESC').all(orgId) as any[])
    : (db.prepare('SELECT id FROM policies ORDER BY created_at DESC').all() as any[]);
  return rows.map((r) => getPolicyById(db, r.id)!).filter(Boolean);
}

export function getAllocations(db: Database.Database, orgId?: string): Allocation[] {
  const rows = orgId
    ? (db.prepare('SELECT * FROM allocations WHERE org_id = ? ORDER BY rowid DESC').all(orgId) as any[])
    : (db.prepare('SELECT * FROM allocations ORDER BY rowid DESC').all() as any[]);
  return rows.map(mapAllocationRow);
}

export function getAllocationById(db: Database.Database, id: string): Allocation | null {
  const row = db.prepare('SELECT * FROM allocations WHERE id = ?').get(id) as any;
  return row ? mapAllocationRow(row) : null;
}

export function getBills(db: Database.Database, orgId?: string): CompanyBill[] {
  const rows = orgId
    ? (db.prepare('SELECT * FROM bills WHERE org_id = ? ORDER BY rowid ASC').all(orgId) as any[])
    : (db.prepare('SELECT * FROM bills ORDER BY rowid ASC').all() as any[]);
  return rows.map(mapBillRow);
}

export function getVendors(db: Database.Database, orgId?: string): Vendor[] {
  const rows = orgId
    ? (db.prepare('SELECT * FROM vendors WHERE org_id = ? ORDER BY rowid ASC').all(orgId) as any[])
    : (db.prepare('SELECT * FROM vendors ORDER BY rowid ASC').all() as any[]);
  return rows.map(mapVendorRow);
}

export function getVendorById(db: Database.Database, id: string): Vendor | null {
  const row = db.prepare('SELECT * FROM vendors WHERE id = ?').get(id) as any;
  return row ? mapVendorRow(row) : null;
}

export function getEscrowById(db: Database.Database, id: string): Escrow | null {
  const row = db.prepare('SELECT * FROM escrows WHERE id = ?').get(id) as any;
  if (!row) return null;

  const milestones = (
    db.prepare('SELECT * FROM escrow_milestones WHERE escrow_id = ? ORDER BY sort_order ASC').all(id) as any[]
  ).map<EscrowMilestone>((m) => ({
    id: m.id,
    title: m.title,
    amountInr: m.amount_inr,
    gstInr: m.gst_inr,
    dueDate: m.due_date,
    status: m.status,
    ...(m.invoice_number ? { invoiceNumber: m.invoice_number } : {}),
    ...(m.grn_file_name ? { grnFileName: m.grn_file_name } : {}),
    ...(m.submitted_at ? { submittedAt: m.submitted_at } : {}),
    ...(m.released_at ? { releasedAt: m.released_at } : {}),
    percentage: Number(m.percentage) || 0,
    completionRequirements: m.completion_requirements || '',
    requiredDocuments: m.required_documents || '',
    submissionCount: Number(m.submission_count) || 0,
    releaseStatus: m.release_status || 'PENDING',
    ...(m.rejection_reason ? { rejectionReason: m.rejection_reason } : {}),
    ...(m.approved_by ? { approvedBy: m.approved_by } : {}),
    ...(m.approved_at ? { approvedAt: m.approved_at } : {}),
  }));

  const disputes = (
    db.prepare('SELECT * FROM escrow_disputes WHERE escrow_id = ?').all(id) as any[]
  ).map<EscrowDispute>((d) => {
    const msgs = (
      db.prepare('SELECT sender, role, text, timestamp FROM escrow_dispute_messages WHERE dispute_id = ? ORDER BY id ASC').all(d.id) as any[]
    ).map((m) => ({
      sender: m.sender,
      role: m.role,
      text: m.text,
      timestamp: m.timestamp,
    }));
    return {
      id: d.id,
      reason: d.reason,
      status: d.status,
      messages: msgs,
      category: d.category || 'GENERAL',
      description: d.description || '',
      ...(d.raised_by_id ? { raisedById: d.raised_by_id } : {}),
      ...(d.raised_by_name ? { raisedByName: d.raised_by_name } : {}),
      ...(d.raised_by_role ? { raisedByRole: d.raised_by_role } : {}),
      ...(d.created_at ? { createdAt: d.created_at } : {}),
      ...(d.resolved_at ? { resolvedAt: d.resolved_at } : {}),
      ...(d.resolution ? { resolution: d.resolution } : {}),
      ...(d.resolution_reason ? { resolutionReason: d.resolution_reason } : {}),
      frozenAmountInr: Number(d.frozen_amount_inr) || 0,
    };
  });

  return {
    id: row.id,
    orgId: row.org_id,
    title: row.title,
    vendorId: row.vendor_id,
    vendorName: row.vendor_name,
    totalAmountInr: row.total_amount_inr,
    releasedAmountInr: row.released_amount_inr,
    lockedAmountInr: row.locked_amount_inr,
    expiryDate: row.expiry_date,
    status: row.status,
    milestones,
    disputes,
    description: row.description || '',
    projectDetails: row.project_details || '',
    startDate: row.start_date || '',
    completionDate: row.completion_date || '',
    depositDeadline: row.deposit_deadline || '',
    paymentConditions: row.payment_conditions || '',
    disputeResolutionConditions: row.dispute_resolution_conditions || '',
    lifecycleStatus: row.lifecycle_status || 'FUNDED',
    ...(row.vendor_accepted_at ? { vendorAcceptedAt: row.vendor_accepted_at } : {}),
    ...(row.vendor_accepted_by ? { vendorAcceptedBy: row.vendor_accepted_by } : {}),
    ...(row.vendor_rejected_at ? { vendorRejectedAt: row.vendor_rejected_at } : {}),
    ...(row.rejection_reason ? { rejectionReason: row.rejection_reason } : {}),
    agreementVersion: Number(row.agreement_version) || 1,
    depositedAmountInr: Number(row.deposited_amount_inr) || 0,
    refundedAmountInr: Number(row.refunded_amount_inr) || 0,
    ...(row.funding_treasury_wallet_id ? { fundingTreasuryWalletId: row.funding_treasury_wallet_id } : {}),
    fundingStatus: row.funding_status || 'UNFUNDED',
    ...(row.created_at ? { createdAt: row.created_at } : {}),
    ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
  };
}

export function getEscrows(db: Database.Database, orgId?: string): Escrow[] {
  const rows = orgId
    ? (db.prepare('SELECT id FROM escrows WHERE org_id = ? ORDER BY rowid DESC').all(orgId) as any[])
    : (db.prepare('SELECT id FROM escrows ORDER BY rowid DESC').all() as any[]);
  return rows.map((r) => getEscrowById(db, r.id)!).filter(Boolean);
}

export function getTransactionById(db: Database.Database, id: string): Transaction | null {
  const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id) as any;
  if (!row) return null;
  const ledgerLines = (
    db.prepare('SELECT id, account_code, account_name, debit_inr, credit_inr FROM transaction_ledger_lines WHERE transaction_id = ?').all(id) as any[]
  ).map<LedgerLine>((l) => ({
    id: l.id,
    accountCode: l.account_code,
    accountName: l.account_name,
    debitInr: l.debit_inr,
    creditInr: l.credit_inr,
  }));

  return {
    id: row.id,
    orgId: row.org_id,
    voucherNo: row.voucher_no,
    type: row.type,
    actorId: row.actor_id,
    actorName: row.actor_name,
    ...(row.allocation_id ? { allocationId: row.allocation_id } : {}),
    counterpartyName: row.counterparty_name,
    mcc: row.mcc,
    mccLabel: row.mcc_label,
    location: row.location,
    amountInr: row.amount_inr,
    gstInr: row.gst_inr,
    decision: row.decision,
    reasonCode: row.reason_code,
    reasonExplanation: row.reason_explanation,
    ...(row.failed_rule ? { failedRule: row.failed_rule } : {}),
    ruleResults: JSON.parse(row.rule_results_json),
    erpSyncStatus: row.erp_sync_status,
    idempotencyKey: row.idempotency_key,
    timestamp: row.timestamp,
    ledgerLines,
    ...(row.proof_uploaded ? { proofUploaded: true } : { proofUploaded: false }),
    ...(row.proof_file_name ? { proofFileName: row.proof_file_name } : {}),
    ...(row.proof_notes ? { proofNotes: row.proof_notes } : {}),
  };
}

export function getTransactions(db: Database.Database, orgId?: string): Transaction[] {
  const rows = orgId
    ? (db.prepare('SELECT id FROM transactions WHERE org_id = ? ORDER BY seq DESC').all(orgId) as any[])
    : (db.prepare('SELECT id FROM transactions ORDER BY seq DESC').all() as any[]);
  return rows.map((r) => getTransactionById(db, r.id)!).filter(Boolean);
}

export function mapExpenseReceiptRow(row: any): ExpenseReceipt {
  return {
    id: row.id,
    orgId: row.org_id,
    userId: row.user_id,
    userName: row.user_name,
    transactionId: row.transaction_id ?? null,
    expenseType: row.expense_type,
    merchantName: row.merchant_name,
    receiptDate: row.receipt_date,
    amountInr: Number(row.amount_inr || 0),
    gstInr: Number(row.gst_inr || 0),
    invoiceNumber: row.invoice_number ?? null,
    paymentMethod: row.payment_method,
    fileName: row.file_name,
    fileSizeBytes: Number(row.file_size_bytes || 0),
    mimeType: row.mime_type ?? null,
    previewDataUrl: row.preview_data_url ?? null,
    notes: row.notes ?? null,
    status: row.status,
    reviewedBy: row.reviewed_by ?? null,
    reviewedByName: row.reviewed_by_name ?? null,
    reviewedAt: row.reviewed_at ?? null,
    reviewNote: row.review_note ?? null,
    createdAt: row.created_at,
  };
}

export function getExpenseReceipts(db: Database.Database, orgId?: string): ExpenseReceipt[] {
  const rows = orgId
    ? (db.prepare('SELECT * FROM expense_receipts WHERE org_id = ? ORDER BY created_at DESC').all(orgId) as any[])
    : (db.prepare('SELECT * FROM expense_receipts ORDER BY created_at DESC').all() as any[]);
  return rows.map(mapExpenseReceiptRow);
}

export function mapSupportTicketRow(row: any): SupportTicket {
  return {
    id: row.id,
    ticketNo: row.ticket_no,
    orgId: row.org_id,
    orgName: row.org_name,
    reporterId: row.reporter_id,
    reporterName: row.reporter_name,
    reporterRole: row.reporter_role,
    category: row.category,
    priority: row.priority,
    subject: row.subject,
    description: row.description,
    status: row.status,
    resolutionNote: row.resolution_note ?? null,
    resolvedBy: row.resolved_by ?? null,
    resolvedByName: row.resolved_by_name ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? null,
  };
}

export function getSupportTickets(db: Database.Database, actor?: User): SupportTicket[] {
  let rows: any[] = [];
  if (!actor || actor.role === 'super_admin') {
    rows = db.prepare('SELECT * FROM support_tickets ORDER BY seq DESC').all() as any[];
  } else if (actor.role === 'org_admin' || actor.role === 'finance') {
    rows = db.prepare('SELECT * FROM support_tickets WHERE org_id = ? ORDER BY seq DESC').all(actor.orgId) as any[];
  } else {
    rows = db.prepare('SELECT * FROM support_tickets WHERE reporter_id = ? ORDER BY seq DESC').all(actor.id) as any[];
  }
  return rows.map(mapSupportTicketRow);
}

export function getAccounts(db: Database.Database): AccountBalance[] {
  return (db.prepare('SELECT * FROM accounts ORDER BY code ASC').all() as any[]).map<AccountBalance>((a) => ({
    code: a.code,
    name: a.name,
    type: a.type,
    debitTotalInr: a.debit_total_inr,
    creditTotalInr: a.credit_total_inr,
  }));
}

export function getAccountNamesMap(db: Database.Database): Record<string, string> {
  const rows = db.prepare('SELECT code, name FROM accounts').all() as Array<{ code: string; name: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.code] = r.name;
  }
  return map;
}

export function getReconciliation(db: Database.Database): ReconciliationItem[] {
  return (db.prepare('SELECT * FROM reconciliation ORDER BY rowid ASC').all() as any[]).map<ReconciliationItem>((r) => ({
    id: r.id,
    voucherNo: r.voucher_no,
    description: r.description,
    source: r.source,
    ledgerAmountInr: r.ledger_amount_inr,
    erpBankAmountInr: r.erp_bank_amount_inr,
    status: r.status,
  }));
}

export function getReconciliationSummary(db: Database.Database): {
  netDifferenceInr: number;
  matchedCount: number;
  unmatchedCount: number;
} {
  const items = db.prepare('SELECT status, ledger_amount_inr, erp_bank_amount_inr FROM reconciliation').all() as any[];
  const matchedCount = items.filter((i) => i.status === 'matched').length;
  const unmatchedCount = items.filter((i) => i.status !== 'matched').length;
  const netDifferenceInr = items.reduce(
    (sum, i) => sum + (Number(i.ledger_amount_inr) - Number(i.erp_bank_amount_inr ?? 0)),
    0
  );
  return { netDifferenceInr, matchedCount, unmatchedCount };
}

export function getErpIntegrations(db: Database.Database): ErpIntegration[] {
  return (db.prepare('SELECT * FROM erp_integrations ORDER BY rowid ASC').all() as any[]).map<ErpIntegration>((e) => ({
    id: e.id,
    name: e.name,
    method: e.method,
    connected: Boolean(e.connected),
    endpointUrl: e.endpoint_url,
    fieldMappings: JSON.parse(e.field_mappings_json),
  }));
}

export function getErpEvents(db: Database.Database): ErpEvent[] {
  return (db.prepare('SELECT * FROM erp_events ORDER BY seq DESC').all() as any[]).map<ErpEvent>((ev) => ({
    id: ev.id,
    system: ev.system,
    voucherNo: ev.voucher_no,
    eventType: ev.event_type,
    attempts: ev.attempts,
    status: ev.status,
    ...(ev.error_message ? { errorMessage: ev.error_message } : {}),
    timestamp: ev.timestamp,
  }));
}

export function getAuditLogs(db: Database.Database, scope?: 'org' | 'platform'): AuditLogEntry[] {
  const rows = scope
    ? (db
      .prepare('SELECT id, scope, actor_id, actor_name, action, target, prev_hash, hash, timestamp FROM audit_logs WHERE scope = ? ORDER BY seq ASC')
      .all(scope) as any[])
    : (db
      .prepare('SELECT id, scope, actor_id, actor_name, action, target, prev_hash, hash, timestamp FROM audit_logs ORDER BY seq ASC')
      .all() as any[]);
  return rows.map<AuditLogEntry>((a) => ({
    id: a.id,
    scope: a.scope,
    actorId: a.actor_id,
    actorName: a.actor_name,
    action: a.action,
    target: a.target,
    prevHash: a.prev_hash,
    hash: a.hash,
    timestamp: a.timestamp,
  }));
}

export function getNotifications(db: Database.Database, role?: Role): NotificationItem[] {
  const all = (db.prepare('SELECT * FROM notifications ORDER BY rowid DESC').all() as any[]).map<NotificationItem>((n) => ({
    id: n.id,
    title: n.title,
    message: n.message,
    targetRoles: JSON.parse(n.target_roles_json),
    read: Boolean(n.read),
    timestamp: n.timestamp,
  }));
  return role ? all.filter((n) => n.targetRoles.includes(role)) : all;
}

export function getPlatformSettings(db: Database.Database): PlatformSettings {
  const rows = db.prepare('SELECT key, value FROM platform_settings').all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const num = (key: string, fallback = 0): number => {
    const raw = map.get(key);
    const parsed = raw !== undefined ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const str = (key: string, fallback = ''): string => map.get(key) ?? fallback;
  return {
    defaultPerTxnFeeInr: num('defaultPerTxnFeeInr', 0),
    defaultSpendGstRate: num('defaultSpendGstRate', 0),
    defaultEscrowGstRate: num('defaultEscrowGstRate', 0),
    testMode: map.get('testMode') !== 'false',
    minTopupInr: num('minTopupInr', 1),
    maxTestTopupInr: num('maxTestTopupInr', 500000),
    currencyCode: str('currencyCode', 'INR'),
    locale: str('locale', 'en-IN'),
    otpExpirySeconds: num('otpExpirySeconds', 300),
    otpLength: num('otpLength', 6),
    otpResendCooldownSeconds: num('otpResendCooldownSeconds', 30),
    otpMaxAttempts: num('otpMaxAttempts', 5),
    sessionTtlDays: num('sessionTtlDays', 7),
    passwordResetExpiryMinutes: num('passwordResetExpiryMinutes', 30),
    expiringSoonThresholdDays: num('expiringSoonThresholdDays', 7),
    defaultAllocationValidityDays: num('defaultAllocationValidityDays', 30),
    defaultEscrowExpiryDays: num('defaultEscrowExpiryDays', 60),
    defaultMilestoneDueDays: num('defaultMilestoneDueDays', 30),
    defaultIndustry: str('defaultIndustry', ''),
    defaultCity: str('defaultCity', ''),
    defaultDepartment: str('defaultDepartment', ''),
    defaultAdminDepartment: str('defaultAdminDepartment', ''),
    defaultGstinPlaceholder: str('defaultGstinPlaceholder', ''),
    brandName: str('brandName', ''),
    brandTagline: str('brandTagline', ''),
    razorpayThemeColor: str('razorpayThemeColor', ''),
    supportEmail: str('supportEmail', ''),
    supportPhone: str('supportPhone', ''),
    supportWhatsappUrl: str('supportWhatsappUrl', ''),
  };
}

export function getDeploymentTiers(db: Database.Database): DeploymentTier[] {
  return (
    db
      .prepare('SELECT id, label, short_description, badge_label, detail_text, price_multiplier FROM deployment_tiers ORDER BY sort_order ASC')
      .all() as any[]
  ).map<DeploymentTier>((t) => ({
    id: t.id as 'shared' | 'dedicated',
    label: t.label,
    shortDescription: t.short_description,
    badgeLabel: t.badge_label,
    detailText: t.detail_text,
    priceMultiplier: Number(t.price_multiplier),
  }));
}

export function getRoleDefaultHome(db: Database.Database, role: Role): string {
  const row = db.prepare('SELECT default_home FROM role_definitions WHERE role = ?').get(role) as
    | { default_home: string }
    | undefined;
  return row?.default_home || '/';
}

export function getUserPreferences(db: Database.Database, userId: string): UserPreferences {
  const row = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId) as any;
  if (!row) {
    return {
      theme: 'light',
      orgTagline: '',
      notifyPolicyApprovals: true,
      notifyEscrowUpdates: true,
      notifyExpiryAlerts: true,
    };
  }
  return {
    theme: row.theme === 'dark' ? 'dark' : 'light',
    orgTagline: row.org_tagline || '',
    notifyPolicyApprovals: Boolean(row.notify_policy_approvals),
    notifyEscrowUpdates: Boolean(row.notify_escrow_updates),
    notifyExpiryAlerts: Boolean(row.notify_expiry_alerts),
  };
}

export function upsertUserPreferences(
  db: Database.Database,
  userId: string,
  patch: Partial<UserPreferences>
): UserPreferences {
  const current = getUserPreferences(db, userId);
  const next: UserPreferences = {
    theme: patch.theme === 'dark' ? 'dark' : patch.theme === 'light' ? 'light' : current.theme,
    orgTagline: typeof patch.orgTagline === 'string' ? patch.orgTagline.trim() : current.orgTagline,
    notifyPolicyApprovals:
      typeof patch.notifyPolicyApprovals === 'boolean' ? patch.notifyPolicyApprovals : current.notifyPolicyApprovals,
    notifyEscrowUpdates:
      typeof patch.notifyEscrowUpdates === 'boolean' ? patch.notifyEscrowUpdates : current.notifyEscrowUpdates,
    notifyExpiryAlerts:
      typeof patch.notifyExpiryAlerts === 'boolean' ? patch.notifyExpiryAlerts : current.notifyExpiryAlerts,
  };
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO user_preferences (user_id, theme, org_tagline, notify_policy_approvals, notify_escrow_updates, notify_expiry_alerts, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      theme = excluded.theme,
      org_tagline = excluded.org_tagline,
      notify_policy_approvals = excluded.notify_policy_approvals,
      notify_escrow_updates = excluded.notify_escrow_updates,
      notify_expiry_alerts = excluded.notify_expiry_alerts,
      updated_at = excluded.updated_at
  `).run(
    userId,
    next.theme,
    next.orgTagline,
    next.notifyPolicyApprovals ? 1 : 0,
    next.notifyEscrowUpdates ? 1 : 0,
    next.notifyExpiryAlerts ? 1 : 0,
    now
  );
  return next;
}

export function getUserSavedViews(db: Database.Database, userId: string, tableKey?: string): SavedTableView[] {
  const rows = tableKey
    ? (db
        .prepare('SELECT * FROM user_saved_views WHERE user_id = ? AND table_key = ? ORDER BY created_at ASC')
        .all(userId, tableKey) as any[])
    : (db.prepare('SELECT * FROM user_saved_views WHERE user_id = ? ORDER BY created_at ASC').all(userId) as any[]);
  return rows.map<SavedTableView>((v) => ({
    id: v.id,
    tableKey: v.table_key,
    name: v.name,
    tabIndex: v.tab_index,
    searchQuery: v.search_query,
    createdAt: v.created_at,
  }));
}

export function createUserSavedView(
  db: Database.Database,
  userId: string,
  input: { tableKey: string; name?: string; tabIndex: number; searchQuery: string }
): SavedTableView {
  const existing = getUserSavedViews(db, userId, input.tableKey);
  const id = `sv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
  const name = input.name?.trim() || `View ${existing.length + 1}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO user_saved_views (id, user_id, table_key, name, tab_index, search_query, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, userId, input.tableKey, name, input.tabIndex, input.searchQuery, now);
  return {
    id,
    tableKey: input.tableKey,
    name,
    tabIndex: input.tabIndex,
    searchQuery: input.searchQuery,
    createdAt: now,
  };
}

export function deleteUserSavedView(db: Database.Database, userId: string, viewId: string): boolean {
  const res = db.prepare('DELETE FROM user_saved_views WHERE id = ? AND user_id = ?').run(viewId, userId);
  return res.changes > 0;
}

export interface MccCatalogQuery {
  search?: string;
  category?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export interface MccCatalogPage {
  items: MccCatalogItem[];
  total: number;
  page: number;
  pageSize: number;
  categories: string[];
  sources: string[];
  lastUpdated: string | null;
}

export interface MccCatalogInput {
  code: string;
  label: string;
  category?: string;
  description?: string;
  examples?: string;
  status?: 'active' | 'inactive';
  source?: string;
}

function mapMccCatalogRow(row: any): MccCatalogItem {
  return {
    code: row.code,
    label: row.label,
    category: row.category || 'Other',
    description: row.description || '',
    examples: row.examples || '',
    status: row.status === 'inactive' ? 'inactive' : 'active',
    source: row.source || 'Rupee Vault seed',
    updatedAt: row.updated_at || '',
  };
}

export function getMccCatalogItem(db: Database.Database, code: string): MccCatalogItem | undefined {
  const row = db
    .prepare(
      'SELECT code, label, category, description, examples, status, source, updated_at FROM mcc_catalog WHERE code = ?'
    )
    .get(code.trim());
  return row ? mapMccCatalogRow(row) : undefined;
}

export function getMccCatalogPage(db: Database.Database, query: MccCatalogQuery = {}): MccCatalogPage {
  const where: string[] = [];
  const params: any[] = [];
  const search = query.search?.trim();
  if (search) {
    where.push('(code LIKE ? OR label LIKE ? OR category LIKE ? OR description LIKE ? OR examples LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like, like);
  }
  if (query.category?.trim()) {
    where.push('category = ?');
    params.push(query.category.trim());
  }
  if (query.status === 'active' || query.status === 'inactive') {
    where.push('status = ?');
    params.push(query.status);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const pageSize = Math.min(2000, Math.max(1, Number(query.pageSize) || 10));
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM mcc_catalog ${whereSql}`).get(...params) as { c: number }).c;
  const maxPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(maxPage, Math.max(1, Number(query.page) || 1));
  const items = (
    db
      .prepare(
        `SELECT code, label, category, description, examples, status, source, updated_at
         FROM mcc_catalog ${whereSql}
         ORDER BY code ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, (page - 1) * pageSize) as any[]
  ).map(mapMccCatalogRow);

  const categories = (
    db.prepare("SELECT DISTINCT category FROM mcc_catalog WHERE category <> '' ORDER BY category ASC").all() as any[]
  ).map((r) => r.category as string);
  const sources = (
    db.prepare("SELECT DISTINCT source FROM mcc_catalog WHERE source <> '' ORDER BY source ASC").all() as any[]
  ).map((r) => r.source as string);
  const lastUpdated = (db.prepare('SELECT MAX(updated_at) AS ts FROM mcc_catalog').get() as { ts: string | null }).ts;

  return { items, total, page, pageSize, categories, sources, lastUpdated };
}

export function upsertMccCatalogItem(db: Database.Database, input: MccCatalogInput): MccCatalogItem {
  const code = input.code.trim();
  const existing = getMccCatalogItem(db, code);
  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      `UPDATE mcc_catalog
       SET label = ?, category = ?, description = ?, examples = ?, status = ?, source = ?, updated_at = ?
       WHERE code = ?`
    ).run(
      input.label.trim() || existing.label,
      input.category?.trim() || existing.category,
      input.description !== undefined ? input.description.trim() : existing.description,
      input.examples !== undefined ? input.examples.trim() : existing.examples,
      input.status || existing.status,
      input.source?.trim() || existing.source,
      now,
      code
    );
  } else {
    db.prepare(
      `INSERT INTO mcc_catalog (code, label, category, description, examples, status, source, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      code,
      input.label.trim() || `MCC ${code}`,
      input.category?.trim() || 'Other',
      input.description?.trim() || '',
      input.examples?.trim() || '',
      input.status || 'active',
      input.source?.trim() || 'Finance manual entry',
      now
    );
  }
  return getMccCatalogItem(db, code)!;
}

export function importMccCatalogRows(
  db: Database.Database,
  rows: MccCatalogInput[],
  source: string
): { inserted: number; updated: number; skipped: number } {
  const stmt = db.prepare(
    `INSERT INTO mcc_catalog (code, label, category, description, examples, status, source, updated_at)
     VALUES (@code, @label, @category, @description, @examples, @status, @source, @updatedAt)
     ON CONFLICT(code) DO UPDATE SET
       label = excluded.label,
       category = excluded.category,
       description = excluded.description,
       examples = excluded.examples,
       status = excluded.status,
       source = excluded.source,
       updated_at = excluded.updated_at`
  );
  const exists = db.prepare('SELECT 1 AS x FROM mcc_catalog WHERE code = ?');
  const now = new Date().toISOString();
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  db.transaction(() => {
    for (const row of rows) {
      const code = String(row.code || '').trim();
      if (!/^\d{4}$/.test(code)) {
        skipped += 1;
        continue;
      }
      const isExisting = Boolean(exists.get(code));
      stmt.run({
        code,
        label: row.label?.trim() || `MCC ${code}`,
        category: row.category?.trim() || 'Other',
        description: row.description?.trim() || '',
        examples: row.examples?.trim() || '',
        status: row.status === 'inactive' ? 'inactive' : 'active',
        source: row.source?.trim() || source,
        updatedAt: now,
      });
      if (isExisting) updated += 1;
      else inserted += 1;
    }
  })();
  return { inserted, updated, skipped };
}

export function getReferenceData(db: Database.Database): ReferenceData {
  const mccCatalog = (
    db
      .prepare(
        "SELECT code, label, category, description, examples, status, source, updated_at FROM mcc_catalog ORDER BY code ASC"
      )
      .all() as any[]
  ).map(mapMccCatalogRow);
  const allLocs = db.prepare('SELECT name, is_outside_geofence FROM location_options ORDER BY sort_order ASC').all() as any[];
  const locationOptions = allLocs.filter((l) => !l.is_outside_geofence).map((l) => l.name as string);
  const geofenceTestLocations = allLocs.filter((l) => Boolean(l.is_outside_geofence)).map((l) => l.name as string);

  const demoQrMerchants = (
    db
      .prepare(
        `SELECT q.id, q.merchant_name, q.mcc, q.location, q.suggested_amount,
                m.merchant_vpa, m.verification_status
         FROM demo_qr_merchants q
         LEFT JOIN merchant_registry m ON m.id = q.id
         ORDER BY q.rowid ASC`
      )
      .all() as any[]
  ).map((q) => ({
    id: q.id,
    merchantName: q.merchant_name,
    mcc: q.mcc,
    location: q.location,
    suggestedAmount: q.suggested_amount,
    ...(q.merchant_vpa ? { merchantVpa: q.merchant_vpa } : {}),
  }));
  const reasonDocRows = db.prepare('SELECT code, rule, title, description, remediation FROM reason_code_docs ORDER BY rowid ASC').all() as any[];
  const reasonCodeDocs: ReferenceData['reasonCodeDocs'] = {};
  for (const r of reasonDocRows) {
    reasonCodeDocs[r.code] = {
      code: r.code,
      rule: r.rule,
      title: r.title,
      description: r.description,
      remediation: r.remediation,
    };
  }
  const billCategories = (
    db.prepare('SELECT id, label FROM bill_categories ORDER BY sort_order ASC').all() as any[]
  ).map<BillCategoryOption>((c) => ({
    id: c.id as BillCategory,
    label: c.label,
  }));
  const roleDefinitions = (
    db.prepare('SELECT role, label, description, default_home, allow_invite FROM role_definitions ORDER BY sort_order ASC').all() as any[]
  ).map<RoleDefinition>((r) => ({
    role: r.role as Role,
    label: r.label,
    description: r.description,
    defaultHome: r.default_home,
    allowInvite: Boolean(r.allow_invite),
  }));
  const policyValidityPresets = (
    db.prepare('SELECT id, label, days FROM policy_validity_presets ORDER BY sort_order ASC').all() as any[]
  ).map<PolicyValidityPreset>((p) => ({
    id: p.id as PolicyValidityPreset['id'],
    label: p.label,
    days: Number(p.days),
  }));
  const policyTriggerTypes = (
    db.prepare('SELECT id, label FROM policy_trigger_types ORDER BY sort_order ASC').all() as any[]
  ).map<PolicyTriggerTypeOption>((t) => ({
    id: t.id as PolicyTriggerTypeOption['id'],
    label: t.label,
  }));
  const keyboardShortcuts = (
    db.prepare('SELECT id, keys_label, description FROM keyboard_shortcuts ORDER BY sort_order ASC').all() as any[]
  ).map<KeyboardShortcutItem>((k) => ({
    id: k.id,
    keysLabel: k.keys_label,
    description: k.description,
  }));
  const navItems = (
    db.prepare('SELECT path, label, section, roles_json, icon_name FROM nav_items ORDER BY sort_order ASC').all() as any[]
  ).map<NavItemConfig>((n) => ({
    path: n.path,
    label: n.label,
    section: n.section,
    roles: JSON.parse(n.roles_json) as Role[],
    iconName: n.icon_name,
  }));
  const deploymentTiers = getDeploymentTiers(db);

  return {
    mccCatalog,
    locationOptions,
    geofenceTestLocations,
    demoQrMerchants,
    reasonCodeDocs,
    billCategories,
    roleDefinitions,
    policyValidityPresets,
    policyTriggerTypes,
    keyboardShortcuts,
    navItems,
    deploymentTiers,
  };
}

export function getPublicMarketingContent(db: Database.Database): PublicMarketingContent {
  const plans = getPlans(db);
  const erps = getErpIntegrations(db);
  const settings = getPlatformSettings(db);
  const minPrice = plans.length ? Math.min(...plans.map((p) => p.monthlyPriceInr)) : 0;

  const navLinks = (
    db.prepare('SELECT id, label, landing_href, page_path, description FROM marketing_nav_links ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingNavLink>((n) => ({
    id: n.id,
    label: n.label,
    landingHref: n.landing_href,
    pagePath: n.page_path,
    description:
      n.id === 'pricing' && plans.length > 0
        ? `${plans.map((p) => p.name).join(', ')} plans from ₹${minPrice.toLocaleString(settings.locale || 'en-IN')}/month, plus per-transaction fees.`
        : n.description,
  }));

  const faqs = (
    db.prepare('SELECT id, question, answer, show_on_landing FROM marketing_faqs ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingFaq>((f) => ({
    id: f.id,
    question: f.question,
    answer: f.answer,
    showOnLanding: Boolean(f.show_on_landing),
  }));

  const roadmap = (
    db.prepare('SELECT id, phase, description FROM marketing_roadmap ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingRoadmapItem>((r) => ({
    id: r.id,
    phase: r.phase,
    description: r.description,
  }));

  const partners = (
    db.prepare('SELECT id, name, role_label, description, initials FROM marketing_partners ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingPartner>((p) => ({
    id: p.id,
    name: p.name,
    roleLabel: p.role_label,
    description: p.description,
    initials: p.initials,
  }));

  const testimonials = (
    db.prepare('SELECT id, quote, author_name, author_role, company_name, initials FROM marketing_testimonials ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingTestimonial>((t) => ({
    id: t.id,
    quote: t.quote,
    authorName: t.author_name,
    authorRole: t.author_role,
    companyName: t.company_name,
    initials: t.initials,
  }));

  const supportChannels = (
    db.prepare('SELECT id, title, description, action_label, href, icon_name, is_external FROM marketing_support_channels ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingSupportChannel>((c) => ({
    id: c.id,
    title: c.title,
    description: c.description,
    actionLabel: c.action_label,
    href: c.href,
    iconName: c.icon_name,
    isExternal: Boolean(c.is_external),
  }));

  const rulesShowcase = (
    db.prepare('SELECT id, title, description, sample_tag, icon_name FROM marketing_rules_showcase ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingRuleShowcaseItem>((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    sampleTag: r.sample_tag,
    iconName: r.icon_name,
  }));

  const workflows = (
    db.prepare('SELECT id, title, subtitle, steps_json, summary, icon_name FROM marketing_workflows ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingWorkflowItem>((w) => ({
    id: w.id,
    title: w.title,
    subtitle: w.subtitle,
    steps: JSON.parse(w.steps_json) as string[],
    summary: w.summary,
    iconName: w.icon_name,
  }));

  const highlights = (
    db.prepare('SELECT id, section, role_label, title, description, icon_name FROM marketing_highlights ORDER BY sort_order ASC').all() as any[]
  ).map<MarketingHighlightItem>((h) => ({
    id: h.id,
    section: h.section,
    roleLabel: h.role_label || '',
    title: h.title,
    description: h.description,
    iconName: h.icon_name,
  }));

  const copyRows = db.prepare('SELECT key, value FROM marketing_copy').all() as Array<{ key: string; value: string }>;
  const copy: Record<string, string> = {};
  for (const row of copyRows) {
    copy[row.key] = row.value;
  }

  const roleCount = (db.prepare('SELECT COUNT(*) AS cnt FROM role_definitions').get() as { cnt: number }).cnt;
  const activeOrgCount = (db.prepare("SELECT COUNT(*) AS cnt FROM orgs WHERE LOWER(status) = 'active'").get() as { cnt: number }).cnt;

  const stats: Array<{ value: string; label: string }> = [
    { value: String(roleCount), label: 'role-based workspaces' },
    { value: String(rulesShowcase.length), label: 'deterministic rules' },
    { value: String(workflows.length), label: 'complete spend flows' },
    { value: String(erps.length || activeOrgCount), label: erps.length ? 'native ERP connectors' : 'active organisations' },
  ];

  return {
    navLinks,
    faqs,
    roadmap,
    partners,
    testimonials,
    supportChannels,
    rulesShowcase,
    workflows,
    highlights,
    copy,
    stats,
  };
}

export function applyAccountDeltas(
  db: Database.Database,
  deltas: Array<{ code: string; debitDelta?: number; creditDelta?: number }>
): void {
  const stmt = db.prepare(`
    UPDATE accounts
    SET debit_total_inr = debit_total_inr + ?,
        credit_total_inr = credit_total_inr + ?
    WHERE code = ?
  `);
  for (const d of deltas) {
    stmt.run(d.debitDelta || 0, d.creditDelta || 0, d.code);
  }
}

export function appendAuditLog(
  db: Database.Database,
  actor: Pick<User, 'id' | 'name'>,
  action: string,
  target: string,
  scope: 'org' | 'platform' = 'org'
): AuditLogEntry {
  const lastRow = db.prepare('SELECT hash FROM audit_logs ORDER BY seq DESC LIMIT 1').get() as { hash: string } | undefined;
  const prevHash = lastRow ? lastRow.hash : '0x00000000000000000000000000000000';
  const entryBase: Omit<AuditLogEntry, 'hash'> = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    scope,
    actorId: actor.id,
    actorName: actor.name,
    action,
    target,
    prevHash,
    timestamp: new Date().toISOString(),
  };
  const hash = computeAuditEntryHash(entryBase);
  const full: AuditLogEntry = { ...entryBase, hash };
  db.prepare(`
    INSERT INTO audit_logs (id, scope, actor_id, actor_name, action, target, prev_hash, hash, timestamp)
    VALUES (@id, @scope, @actorId, @actorName, @action, @target, @prevHash, @hash, @timestamp)
  `).run(full);
  return full;
}

export function getFullDatabaseSnapshot(db: Database.Database, actor?: User): DatabaseSnapshot {
  const orgScope = actor && actor.role !== 'super_admin' ? actor.orgId : undefined;
  const settings = getPlatformSettings(db);

  return {
    users: getUsers(db, orgScope),
    orgs: getOrgs(db),
    plans: getPlans(db),
    platformInvoices: getPlatformInvoices(db),
    ...(actor?.role === 'super_admin' ? { subscriptionOrders: getSubscriptionOrders(db) } : {}),
    wallets: getWallets(db, orgScope),
    policies: getPolicies(db, orgScope),
    allocations: getAllocations(db, orgScope),
    bills: getBills(db, orgScope),
    vendors: getVendors(db, orgScope),
    escrows: getEscrows(db, orgScope),
    transactions: getTransactions(db, orgScope),
    expenseReceipts: getExpenseReceipts(db, orgScope),
    supportTickets: getSupportTickets(db, actor),
    accounts: getAccounts(db),
    reconciliation: getReconciliation(db),
    erpIntegrations: getErpIntegrations(db),
    erpEvents: getErpEvents(db),
    auditLogs: getAuditLogs(db),
    notifications: getNotifications(db),
    settings,
    referenceData: getReferenceData(db),
    ...(actor
      ? {
          userPreferences: getUserPreferences(db, actor.id),
          savedViews: getUserSavedViews(db, actor.id),
        }
      : {}),
  };
}
