import { PublicLandingData, PublicRulePreview, useAuthStore, useDbStore, usePublicStore } from '@/store';
import {
  AccountBalance,
  Allocation,
  AllocationRefund,
  AuditLogEntry,
  CompanyBill,
  DeploymentTier,
  ErpEvent,
  ErpIntegration,
  Escrow,
  EscrowDocument,
  EscrowRefund,
  EscrowReleaseRequest,
  EscrowStatusHistory,
  ExpenseReceipt,
  MccCatalogItem,
  NotificationItem,
  Organisation,
  Plan,
  PlatformInvoice,
  PlatformSettings,
  Policy,
  PolicyRules,
  ReconciliationItem,
  ReferenceData,
  Role,
  RoleDefinition,
  SavedTableView,
  SubscriptionOrder,
  SubscriptionReceipt,
  SupportTicket,
  SupportTicketPriority,
  SupportTicketStatus,
  Transaction,
  User,
  UserPreferences,
  Vendor,
  Wallet,
} from '@/types';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { token } = useAuthStore.getState();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const payload = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth/')) {
    useAuthStore.getState().clearSession();
  }
  if (!res.ok) {
    throw new Error(payload?.error || `Request failed (${res.status})`);
  }
  return payload as T;
}

async function refreshStore(): Promise<void> {
  await useDbStore.getState().hydrateFromServer();
}

// ============================================================================
// Public (Unauthenticated DB Queries)
// ============================================================================

export type RulePreviewPayload = PublicRulePreview;

export async function fetchPublicLanding(): Promise<PublicLandingData> {
  const store = usePublicStore.getState();
  store.setLoading(true);
  try {
    const res = await apiRequest<{ data: PublicLandingData }>('/public/landing');
    store.setLanding(res.data);
    return res.data;
  } catch (err: any) {
    store.setError(err?.message || 'Unable to load public content from database.');
    throw err;
  }
}

export async function previewPublicRuleCheck(params: {
  merchantId?: string;
  mode?: 'valid' | 'blocked';
}): Promise<RulePreviewPayload> {
  const res = await apiRequest<{ data: RulePreviewPayload }>('/public/preview-rule-check', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return res.data;
}

export async function fetchPublicAuthOptions(): Promise<{
  orgs: Organisation[];
  plans: Plan[];
  deploymentTiers: DeploymentTier[];
  settings: PlatformSettings;
  roleDefinitions: RoleDefinition[];
}> {
  const res = await apiRequest<{ data: any }>('/public/auth-options');
  return res.data;
}

// ============================================================================
// Auth & Onboarding
// ============================================================================

export async function requestLoginOtp(params: {
  email: string;
  password: string;
  orgId?: string;
}): Promise<{
  data: {
    challengeId: string;
    expiresInSeconds: number;
    resendAfterSeconds?: number;
    maskedEmail?: string;
    otpLength?: number;
  };
}> {
  return apiRequest('/auth/request-otp', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function loginWithApi(params: {
  email: string;
  password: string;
  orgId?: string;
  otp: string;
  challengeId: string;
}): Promise<{ data: { user: User; orgId: string; token: string; redirectUrl?: string } }> {
  const res = await apiRequest<{ data: { user: User; orgId: string; token: string; redirectUrl?: string } }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  useAuthStore.getState().loginAsUser(res.data.user.id, res.data.orgId, res.data.token);
  await refreshStore();
  return res;
}

export async function superAdminRequestOtp(params: {
  username: string;
  password: string;
}): Promise<{
  data: {
    challengeId: string;
    expiresInSeconds: number;
    resendAfterSeconds?: number;
    maskedEmail?: string;
    otpLength?: number;
  };
}> {
  return apiRequest('/auth/super-admin/request-otp', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function superAdminLoginWithApi(params: {
  username: string;
  password: string;
  otp: string;
  challengeId: string;
}): Promise<{ data: { user: User; orgId: string; token: string; redirectUrl?: string } }> {
  const res = await apiRequest<{ data: { user: User; orgId: string; token: string; redirectUrl?: string } }>(
    '/auth/super-admin/login',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
  useAuthStore.getState().loginAsUser(res.data.user.id, res.data.orgId, res.data.token);
  await refreshStore();
  return res;
}

export async function signupOrg(params: {
  orgName: string;
  gstin: string;
  city?: string;
  industry?: string;
  planId: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  inviteEmails: string;
}): Promise<{
  data: {
    org: Organisation;
    user: User;
    userId: string;
    token: string;
    redirectUrl?: string;
    invitedTempPasswords: Array<{ email: string; temporaryPassword: string }>;
  };
}> {
  const res = await apiRequest<{ data: any }>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  useAuthStore.getState().loginAsUser(res.data.user.id, res.data.org.id, res.data.token);
  await refreshStore();
  return res;
}

export async function requestPasswordReset(email: string): Promise<{ data: { sent: boolean; email: string } }> {
  return apiRequest('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

// ============================================================================
// Razorpay Subscription Onboarding & Master Treasury Provisioning
// ============================================================================

export async function createOnboardingOrder(params: {
  planId: string;
  billingCycle: 'monthly' | 'annual';
  deployment?: 'shared' | 'dedicated';
  companyName: string;
  gstin?: string;
  industry?: string;
  city?: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
}): Promise<{
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  orgId: string;
  planId: string;
  billingCycle: 'monthly' | 'annual';
  deployment?: 'shared' | 'dedicated';
}> {
  return apiRequest('/onboarding/create-order', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function verifyOnboardingPayment(params: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}): Promise<{
  token: string;
  user: User;
  org: Organisation;
  wallet: Wallet | null;
  redirectUrl: string;
}> {
  const res = await apiRequest<{
    token: string;
    user: User;
    org: Organisation;
    wallet: Wallet | null;
    redirectUrl: string;
  }>('/onboarding/verify-payment', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  useAuthStore.getState().loginAsUser(res.user.id, res.org.id, res.token);
  await refreshStore();
  return res;
}

export async function setupOrgKybWallet(params: {
  orgId?: string;
  pan: string;
  cin?: string;
  signatoryName: string;
  bankAccountHolderName: string;
  bankName: string;
  bankAccountNumber: string;
  bankIfsc: string;
  pin: string;
  confirmPin: string;
}): Promise<{ data: { org: Organisation; wallet: Wallet } }> {
  const res = await apiRequest<{ data: { org: Organisation; wallet: Wallet } }>('/org/kyb-wallet/setup', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  await fetchWallets();
  return res;
}

export async function fetchSubscriptionBillingHistory(orgId?: string): Promise<{ data: SubscriptionReceipt[] }> {
  const suffix = orgId ? `?orgId=${encodeURIComponent(orgId)}` : '';
  return apiRequest(`/subscriptions/billing-history${suffix}`);
}

export async function fetchSubscriptionReceipt(receiptId: string): Promise<{ data: SubscriptionReceipt }> {
  return apiRequest(`/subscriptions/receipts/${encodeURIComponent(receiptId)}`);
}

export async function downloadSubscriptionReceipt(
  receiptId: string
): Promise<{ blob: Blob; fileName: string }> {
  const { token } = useAuthStore.getState();
  const res = await fetch(`${API_BASE}/subscriptions/receipts/${encodeURIComponent(receiptId)}/download`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload?.error || `Receipt download failed (${res.status})`);
  }
  const disposition = res.headers.get('content-disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return {
    blob: await res.blob(),
    fileName: match?.[1] || `receipt-${receiptId}.pdf`,
  };
}

export async function resendSubscriptionReceipt(
  receiptId: string
): Promise<{ data: { sent: boolean; error: string | null } }> {
  return apiRequest(`/subscriptions/receipts/${encodeURIComponent(receiptId)}/resend`, { method: 'POST' });
}

// ============================================================================
// Per-Route Database Reads (Live SQLite Queries)
// ============================================================================

export async function fetchOrgs(): Promise<Organisation[]> {
  const res = await apiRequest<{ data: Organisation[] }>('/platform/orgs');
  useDbStore.setState({ orgs: res.data });
  return res.data;
}

export async function fetchOrgById(id: string): Promise<Organisation> {
  const res = await apiRequest<{ data: Organisation }>(`/platform/orgs/${id}`);
  useDbStore.setState((s) => ({
    orgs: s.orgs.some((o) => o.id === res.data.id)
      ? s.orgs.map((o) => (o.id === res.data.id ? res.data : o))
      : [...s.orgs, res.data],
  }));
  return res.data;
}

export async function fetchPlans(): Promise<Plan[]> {
  const res = await apiRequest<{ data: Plan[] }>('/platform/plans');
  useDbStore.setState({ plans: res.data });
  return res.data;
}

export async function fetchPlatformBilling(): Promise<{
  platformInvoices: PlatformInvoice[];
  subscriptionOrders?: SubscriptionOrder[];
  settings: PlatformSettings;
}> {
  const res = await apiRequest<{ data: any }>('/platform/billing');
  useDbStore.setState({
    platformInvoices: res.data.platformInvoices,
    ...(Array.isArray(res.data.subscriptionOrders)
      ? { subscriptionOrders: res.data.subscriptionOrders }
      : {}),
    settings: res.data.settings,
  });
  return res.data;
}

export async function fetchPlatformSubscriptions(): Promise<{
  subscriptionOrders: SubscriptionOrder[];
  platformInvoices: PlatformInvoice[];
}> {
  const res = await apiRequest<{ data: { subscriptionOrders: SubscriptionOrder[]; platformInvoices: PlatformInvoice[] } }>(
    '/platform/subscriptions'
  );
  useDbStore.setState({
    subscriptionOrders: res.data.subscriptionOrders,
    platformInvoices: res.data.platformInvoices,
  });
  return res.data;
}

export async function fetchPlatformAuditLogs(): Promise<AuditLogEntry[]> {
  const res = await apiRequest<{ data: AuditLogEntry[] }>('/platform/audit-logs');
  useDbStore.setState({ auditLogs: res.data });
  return res.data;
}

export async function fetchUsers(): Promise<User[]> {
  const res = await apiRequest<{ data: User[] }>('/users');
  useDbStore.setState({ users: res.data });
  return res.data;
}

export async function fetchPolicies(): Promise<Policy[]> {
  const res = await apiRequest<{ data: Policy[] }>('/policies');
  useDbStore.setState({ policies: res.data });
  return res.data;
}

export async function fetchPolicyById(id: string): Promise<Policy> {
  const res = await apiRequest<{ data: Policy }>(`/policies/${id}`);
  useDbStore.setState((s) => ({
    policies: s.policies.some((p) => p.id === res.data.id)
      ? s.policies.map((p) => (p.id === res.data.id ? res.data : p))
      : [res.data, ...s.policies],
  }));
  return res.data;
}

export async function fetchErpIntegrations(): Promise<ErpIntegration[]> {
  const res = await apiRequest<{ data: ErpIntegration[] }>('/erp/integrations');
  useDbStore.setState({ erpIntegrations: res.data });
  return res.data;
}

export async function fetchErpEvents(): Promise<ErpEvent[]> {
  const res = await apiRequest<{ data: ErpEvent[] }>('/erp/events');
  useDbStore.setState({ erpEvents: res.data });
  return res.data;
}

export async function fetchWallets(): Promise<Wallet[]> {
  const res = await apiRequest<{ data: Wallet[] }>('/wallets');
  useDbStore.setState({ wallets: res.data });
  return res.data;
}

export async function fetchAllocations(): Promise<Allocation[]> {
  const res = await apiRequest<{ data: Allocation[] }>('/allocations');
  useDbStore.setState({ allocations: res.data });
  return res.data;
}

export async function fetchAllocationById(id: string): Promise<Allocation> {
  const res = await apiRequest<{ data: Allocation }>(`/allocations/${id}`);
  useDbStore.setState((s) => ({
    allocations: s.allocations.some((a) => a.id === res.data.id)
      ? s.allocations.map((a) => (a.id === res.data.id ? res.data : a))
      : [res.data, ...s.allocations],
  }));
  return res.data;
}

export async function fetchBills(): Promise<CompanyBill[]> {
  const res = await apiRequest<{ data: CompanyBill[] }>('/bills');
  useDbStore.setState({ bills: res.data });
  return res.data;
}

export async function fetchVendors(): Promise<Vendor[]> {
  const res = await apiRequest<{ data: Vendor[] }>('/vendors');
  useDbStore.setState({ vendors: res.data });
  return res.data;
}

export async function fetchVendorById(id: string): Promise<Vendor> {
  const res = await apiRequest<{ data: Vendor }>(`/vendors/${id}`);
  useDbStore.setState((s) => ({
    vendors: s.vendors.some((v) => v.id === res.data.id)
      ? s.vendors.map((v) => (v.id === res.data.id ? res.data : v))
      : [...s.vendors, res.data],
  }));
  return res.data;
}

export async function fetchEscrows(): Promise<Escrow[]> {
  const res = await apiRequest<{ data: Escrow[] }>('/escrows');
  useDbStore.setState({ escrows: res.data });
  return res.data;
}

export async function fetchEscrowById(id: string): Promise<Escrow> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${id}`);
  useDbStore.setState((s) => ({
    escrows: s.escrows.some((e) => e.id === res.data.id)
      ? s.escrows.map((e) => (e.id === res.data.id ? res.data : e))
      : [res.data, ...s.escrows],
  }));
  return res.data;
}

export async function fetchTransactions(): Promise<Transaction[]> {
  const res = await apiRequest<{ data: Transaction[] }>('/transactions');
  useDbStore.setState({ transactions: res.data });
  return res.data;
}

export async function fetchAccounts(): Promise<AccountBalance[]> {
  const res = await apiRequest<{ data: AccountBalance[] }>('/accounts');
  useDbStore.setState({ accounts: res.data });
  return res.data;
}

export async function fetchReconciliation(): Promise<{
  items: ReconciliationItem[];
  summary: { netDifferenceInr: number; matchedCount: number; unmatchedCount: number };
}> {
  const res = await apiRequest<{
    data: {
      items: ReconciliationItem[];
      summary: { netDifferenceInr: number; matchedCount: number; unmatchedCount: number };
    };
  }>('/reconciliation');
  useDbStore.setState({ reconciliation: res.data.items });
  return res.data;
}

export async function fetchGstReports(): Promise<{
  transactions: Transaction[];
  bills: CompanyBill[];
  eligibleTransactions: Transaction[];
  totalInputGstInr: number;
  totalOutputGstInr: number;
  outputGstSubtitle: string;
  eligibleVoucherCount: number;
}> {
  const res = await apiRequest<{ data: any }>('/reports/gst');
  useDbStore.setState({ transactions: res.data.transactions, bills: res.data.bills });
  return res.data;
}

export async function fetchReportsSummary(): Promise<{
  transactions: Transaction[];
  policies: Policy[];
  vendors: Vendor[];
}> {
  const res = await apiRequest<{ data: any }>('/reports/summary');
  useDbStore.setState({
    transactions: res.data.transactions,
    policies: res.data.policies,
    vendors: res.data.vendors,
  });
  return res.data;
}

export async function fetchAuditLogs(): Promise<AuditLogEntry[]> {
  const res = await apiRequest<{ data: AuditLogEntry[] }>('/audit-logs');
  useDbStore.setState({ auditLogs: res.data });
  return res.data;
}

export async function fetchNotifications(role?: Role): Promise<NotificationItem[]> {
  const query = role ? `?role=${encodeURIComponent(role)}` : '';
  const res = await apiRequest<{ data: NotificationItem[] }>(`/notifications${query}`);
  useDbStore.setState({ notifications: res.data });
  return res.data;
}

export async function fetchReferenceData(): Promise<ReferenceData> {
  const res = await apiRequest<{ data: ReferenceData }>('/reference-data');
  useDbStore.setState({ referenceData: res.data });
  return res.data;
}

// ============================================================================
// Platform / Super Admin Mutations
// ============================================================================

export async function updateOrgStatus(
  orgId: string,
  status: 'active' | 'suspended'
): Promise<{ data: Organisation }> {
  const res = await apiRequest<{ data: Organisation }>(`/platform/orgs/${orgId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  await refreshStore();
  return res;
}

export async function updateOrgPlan(
  orgId: string,
  planId: string
): Promise<{ data: Organisation }> {
  const res = await apiRequest<{ data: Organisation }>(`/platform/orgs/${orgId}/plan`, {
    method: 'PATCH',
    body: JSON.stringify({ planId }),
  });
  await refreshStore();
  return res;
}

export async function updatePlatformFee(defaultPerTxnFeeInr: number): Promise<{ data: PlatformSettings }> {
  const res = await apiRequest<{ data: PlatformSettings }>('/platform/settings', {
    method: 'PUT',
    body: JSON.stringify({ defaultPerTxnFeeInr }),
  });
  await refreshStore();
  return res;
}

export async function updatePlatformSettings(
  patch: Partial<PlatformSettings>
): Promise<{ data: PlatformSettings }> {
  const res = await apiRequest<{ data: PlatformSettings }>('/platform/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  await refreshStore();
  return res;
}

export async function createPlatformPlan(payload: {
  name: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  maxUsers: number;
  perTxnFeeInr: number;
  features: string[];
}): Promise<{ data: Plan }> {
  const res = await apiRequest<{ data: Plan }>('/platform/plans', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  await refreshStore();
  return res;
}

export async function updatePlatformPlan(
  planId: string,
  patch: Partial<Pick<Plan, 'name' | 'monthlyPriceInr' | 'annualPriceInr' | 'maxUsers' | 'perTxnFeeInr' | 'features'>>
): Promise<{ data: Plan }> {
  const res = await apiRequest<{ data: Plan }>(`/platform/plans/${planId}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  await refreshStore();
  return res;
}

// ============================================================================
// Org Admin: Users, Policies, ERP
// ============================================================================

export async function inviteUser(params: {
  orgId: string;
  name: string;
  email: string;
  role: Exclude<Role, 'super_admin'>;
  department: string;
  password?: string;
  confirmPassword?: string;
  employeeId?: string;
  username?: string;
  mobileNumber?: string;
}): Promise<{ data: User & { temporaryPassword?: string; wallet?: Wallet } }> {
  const res = await apiRequest<{ data: User & { temporaryPassword?: string; wallet?: Wallet } }>('/users', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function bulkImportUsers(params: {
  orgId: string;
  users: Array<{ name: string; email: string; role: Role; department: string }>;
}): Promise<{ data: User[] }> {
  const res = await apiRequest<{ data: User[] }>('/users/bulk', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function updateUser(
  userId: string,
  updates: {
    kycStatus?: 'verified' | 'pending' | 'rejected';
    status?: 'active' | 'inactive';
    twoFactorEnabled?: boolean;
  }
): Promise<{ data: User }> {
  const res = await apiRequest<{ data: User }>(`/users/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  await refreshStore();
  return res;
}

export interface UserDetailPayload {
  user: User;
  wallet?: Wallet | null;
  vendor?: Vendor | null;
}

export async function fetchUserDetail(userId: string): Promise<UserDetailPayload> {
  const res = await apiRequest<{ data: UserDetailPayload }>(`/users/${encodeURIComponent(userId)}`);
  return res.data;
}

export async function resetUserPassword(
  userId: string,
  params: { newPassword: string; confirmPassword: string }
): Promise<{ data: { reset: boolean; userId: string; sessionsInvalidated: boolean; timestamp: string } }> {
  return apiRequest(`/users/${encodeURIComponent(userId)}/reset-password`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function createPolicy(params: {
  orgId: string;
  name: string;
  description: string;
  budgetInr: number;
  rules: PolicyRules;
  submitImmediately?: boolean;
}): Promise<{ data: Policy }> {
  const res = await apiRequest<{ data: Policy }>('/policies', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function suspendPolicy(policyId: string, suspended: boolean): Promise<{ data: Policy }> {
  const res = await apiRequest<{ data: Policy }>(`/policies/${policyId}/suspend`, {
    method: 'PATCH',
    body: JSON.stringify({ suspended }),
  });
  await refreshStore();
  return res;
}

export async function updateErpIntegration(
  integrationId: string,
  updates: { endpointUrl: string; connected?: boolean }
): Promise<{ data: ErpIntegration }> {
  const res = await apiRequest<{ data: ErpIntegration }>(`/erp/integrations/${integrationId}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  await refreshStore();
  return res;
}

export async function syncErp(params: {
  orgId: string;
  system: string;
  voucherNo?: string;
}): Promise<{ data: { synced: boolean } }> {
  const res = await apiRequest<{ data: { synced: boolean } }>('/erp/sync', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

// ============================================================================
// Finance & Treasury
// ============================================================================

export async function topupTreasury(amountInr: number, orgId?: string): Promise<{ data: Wallet }> {
  const effectiveOrgId = orgId || useAuthStore.getState().activeOrgId;
  const res = await apiRequest<{ data: Wallet }>('/wallets/treasury/topup', {
    method: 'POST',
    body: JSON.stringify({ amountInr, orgId: effectiveOrgId }),
  });
  await refreshStore();
  return res;
}

export async function createTreasuryTopupOrder(params: {
  amountInRupees: number;
  orgId?: string;
}): Promise<{
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
}> {
  const effectiveOrgId = params.orgId || useAuthStore.getState().activeOrgId;
  return apiRequest('/treasury/topup/create-order', {
    method: 'POST',
    body: JSON.stringify({
      amountInRupees: params.amountInRupees,
      orgId: effectiveOrgId,
    }),
  });
}

export async function verifyTreasuryTopup(params: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  orgId?: string;
  amountPaise: number;
}): Promise<{
  success: boolean;
  newBalancePaise: number;
}> {
  const effectiveOrgId = params.orgId || useAuthStore.getState().activeOrgId;
  const res = await apiRequest<{ success: boolean; newBalancePaise: number }>('/treasury/topup/verify', {
    method: 'POST',
    body: JSON.stringify({
      ...params,
      orgId: effectiveOrgId,
    }),
  });
  await refreshStore();
  await fetchWallets();
  return res;
}

export async function createAllocation(params: {
  orgId: string;
  policyId: string;
  walletId?: string;
  employeeId?: string;
  amountInr: number;
  expiresAt: string;
}): Promise<{ data: Allocation }> {
  const res = await apiRequest<{ data: Allocation }>('/allocations', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  await fetchWallets();
  return res;
}

export async function clawbackAllocation(allocationId: string): Promise<{
  data: {
    clawedBackInr: number;
    status?: string;
    refund?: AllocationRefund | null;
    transactionId?: string | null;
    journalReference?: string | null;
    message?: string;
  };
}> {
  const res = await apiRequest<{
    data: {
      clawedBackInr: number;
      status?: string;
      refund?: AllocationRefund | null;
      transactionId?: string | null;
      journalReference?: string | null;
      message?: string;
    };
  }>(`/allocations/${allocationId}/clawback`, {
    method: 'POST',
  });
  await refreshStore();
  await fetchWallets();
  return res;
}

export interface RefundSummaryData {
  totalAllocatedInr: number;
  totalSpentInr: number;
  totalRecoveredInr: number;
  pendingRefunds: number;
  failedRefunds: number;
  awaitingExpiryProcessing: number;
  reconciliationRequired: number;
  completedRefunds: number;
  zeroBalanceRefunds: number;
}

export interface RefundPreviewData {
  allocationId: string;
  orgId: string;
  employeeId: string;
  employeeName: string;
  policyId: string;
  policyName: string;
  employeeWalletId: string;
  treasuryWalletId: string | null;
  allocatedInr: number;
  spentInr: number;
  reservedInr: number;
  refundedInr: number;
  remainingInr: number;
  refundableInr: number;
  allocationExpiry: string;
  policyExpiry: string;
  effectiveExpiry: string | null;
  expired: boolean;
  refundStatus: string | null;
  refund?: AllocationRefund | null;
}

export async function fetchRefunds(params: {
  status?: string;
  employeeId?: string;
  policyId?: string;
  treasuryWalletId?: string;
  from?: string;
  to?: string;
} = {}): Promise<{ data: AllocationRefund[] }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return apiRequest(`/refunds${suffix}`);
}

export async function fetchRefundSummary(): Promise<{ data: RefundSummaryData }> {
  return apiRequest('/refunds/summary');
}

export async function fetchRefundById(refundId: string): Promise<{ data: AllocationRefund }> {
  return apiRequest(`/refunds/${refundId}`);
}

export async function retryAllocationRefund(refundId: string): Promise<{
  data: {
    refund: AllocationRefund | null;
    status: string;
    refundAmountInr: number;
    transactionId?: string | null;
    journalReference?: string | null;
    message?: string;
  };
}> {
  const res = await apiRequest<{
    data: {
      refund: AllocationRefund | null;
      status: string;
      refundAmountInr: number;
      transactionId?: string | null;
      journalReference?: string | null;
      message?: string;
    };
  }>(`/refunds/${refundId}/retry`, { method: 'POST' });
  await refreshStore();
  return res;
}

export async function fetchAllocationRefundPreview(allocationId: string): Promise<{ data: RefundPreviewData }> {
  return apiRequest(`/allocations/${allocationId}/refund-preview`);
}

export interface FinancialReconciliationFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: string;
  message: string;
  entityType: string;
  entityId: string;
  amountInr?: number;
  recommendedAction: string;
}

export interface FinancialReconciliationReport {
  generatedAt: string;
  summary: {
    findings: number;
    critical: number;
    warning: number;
    info: number;
    journalTransactionsChecked: number;
    unbalancedJournals: number;
    orphanJournalLines: number;
    transactionsMissingJournals: number;
    allocationMismatches: number;
    walletAccountingMismatches: number;
  };
  findings: FinancialReconciliationFinding[];
}

export async function fetchFinancialReconciliation(): Promise<{ data: FinancialReconciliationReport }> {
  return apiRequest('/reconciliation/financial');
}

export async function payCompanyBill(billId: string): Promise<{ data: CompanyBill }> {
  const res = await apiRequest<{ data: CompanyBill }>(`/bills/${billId}/pay`, {
    method: 'POST',
  });
  await refreshStore();
  return res;
}

export async function verifyVendorKyc(
  vendorId: string,
  kycStatus: 'verified' | 'pending' = 'verified'
): Promise<{ data: Vendor }> {
  const res = await apiRequest<{ data: Vendor }>(`/vendors/${vendorId}/kyc`, {
    method: 'PATCH',
    body: JSON.stringify({ kycStatus }),
  });
  await refreshStore();
  return res;
}

export async function createEscrow(params: {
  orgId: string;
  title: string;
  vendorId: string;
  expiryDate: string;
  description?: string;
  projectDetails?: string;
  startDate?: string;
  completionDate?: string;
  depositDeadline?: string;
  paymentConditions?: string;
  disputeResolutionConditions?: string;
  draft?: boolean;
  milestones: Array<{
    title: string;
    amountInr: number;
    dueDate: string;
    percentage?: number;
    completionRequirements?: string;
    requiredDocuments?: string;
  }>;
}): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>('/escrows', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function updateEscrowAgreement(
  escrowId: string,
  params: Partial<{
    title: string;
    description: string;
    projectDetails: string;
    startDate: string;
    completionDate: string;
    depositDeadline: string;
    paymentConditions: string;
    disputeResolutionConditions: string;
    expiryDate: string;
    milestones: Array<{
      title: string;
      amountInr: number;
      dueDate?: string;
      percentage?: number;
      completionRequirements?: string;
      requiredDocuments?: string;
    }>;
  }>
): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${escrowId}`, {
    method: 'PATCH',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function submitEscrowAgreement(escrowId: string): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${escrowId}/submit`, { method: 'POST' });
  await refreshStore();
  return res;
}

export async function cancelEscrowAgreement(escrowId: string, reason: string): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${escrowId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  await refreshStore();
  return res;
}

export async function fetchEscrowReleaseRequests(escrowId: string): Promise<{ data: EscrowReleaseRequest[] }> {
  return apiRequest(`/escrows/${escrowId}/release-requests`);
}

export async function fetchEscrowRefunds(escrowId: string): Promise<{ data: EscrowRefund[] }> {
  return apiRequest(`/escrows/${escrowId}/refunds`);
}

export async function respondEscrowAgreement(
  escrowId: string,
  accept: boolean,
  reason?: string
): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${escrowId}/vendor-response`, {
    method: 'POST',
    body: JSON.stringify({ accept, reason }),
  });
  await refreshStore();
  return res;
}

export async function fundEscrowAgreement(
  escrowId: string,
  mode: 'SIMULATED' | 'EXTERNAL' = 'SIMULATED'
): Promise<{ data: { escrow: Escrow; alreadyProcessed?: boolean } }> {
  const res = await apiRequest<{ data: { escrow: Escrow; alreadyProcessed?: boolean } }>(`/escrows/${escrowId}/fund`, {
    method: 'POST',
    body: JSON.stringify({ mode }),
  });
  await refreshStore();
  return res;
}

export async function requestEscrowRelease(milestoneId: string): Promise<{ data: EscrowReleaseRequest }> {
  const res = await apiRequest<{ data: EscrowReleaseRequest }>(`/escrows/milestones/${milestoneId}/release-request`, {
    method: 'POST',
  });
  await refreshStore();
  return res;
}

export async function decideEscrowRelease(
  requestId: string,
  decision: 'APPROVED' | 'REJECTED',
  reason?: string
): Promise<{ data: EscrowReleaseRequest }> {
  const res = await apiRequest<{ data: EscrowReleaseRequest }>(`/escrows/release-requests/${requestId}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision, reason }),
  });
  await refreshStore();
  return res;
}

export async function executeEscrowRelease(requestId: string): Promise<{ data: { releasedInr: number; transactionId: string; voucherNo: string } }> {
  const res = await apiRequest<{ data: { releasedInr: number; transactionId: string; voucherNo: string } }>(
    `/escrows/release-requests/${requestId}/execute`,
    { method: 'POST' }
  );
  await refreshStore();
  return res;
}

export async function requestEscrowRefund(
  escrowId: string,
  amountInr: number,
  reason: string
): Promise<{ data: EscrowRefund }> {
  const res = await apiRequest<{ data: EscrowRefund }>(`/escrows/${escrowId}/refunds`, {
    method: 'POST',
    body: JSON.stringify({ amountInr, reason }),
  });
  await refreshStore();
  return res;
}

export async function approveEscrowRefundRequest(refundId: string): Promise<{ data: EscrowRefund }> {
  const res = await apiRequest<{ data: EscrowRefund }>(`/escrows/refunds/${refundId}/approve`, { method: 'POST' });
  await refreshStore();
  return res;
}

export async function executeEscrowRefundRequest(
  refundId: string
): Promise<{ data: { refundedInr: number; transactionId: string; voucherNo: string } }> {
  const res = await apiRequest<{ data: { refundedInr: number; transactionId: string; voucherNo: string } }>(
    `/escrows/refunds/${refundId}/execute`,
    { method: 'POST' }
  );
  await refreshStore();
  return res;
}

export async function createEscrowDispute(
  escrowId: string,
  params: { category?: string; description?: string; reason?: string }
): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${escrowId}/disputes`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function resolveEscrowDisputeById(
  disputeId: string,
  params: { resolution: string; reason: string; nextStatus?: 'IN_PROGRESS' | 'PARTIALLY_RELEASED' | 'REFUND_PENDING' }
): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/disputes/${disputeId}/resolve`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function uploadEscrowDocument(
  escrowId: string,
  params: { category: string; fileName: string; mimeType: string; contentBase64: string }
): Promise<{ data: EscrowDocument }> {
  return apiRequest(`/escrows/${escrowId}/documents`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function fetchEscrowDocuments(escrowId: string): Promise<{ data: EscrowDocument[] }> {
  return apiRequest(`/escrows/${escrowId}/documents`);
}

export async function fetchEscrowStatusHistory(escrowId: string): Promise<{ data: EscrowStatusHistory[] }> {
  return apiRequest(`/escrows/${escrowId}/status-history`);
}

export async function freezeEscrowDispute(escrowId: string): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${escrowId}/dispute/freeze`, {
    method: 'POST',
  });
  await refreshStore();
  return res;
}

export async function resolveEscrowDispute(escrowId: string): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/${escrowId}/dispute/resolve`, {
    method: 'POST',
  });
  await refreshStore();
  return res;
}

export async function verifyMilestone(milestoneId: string): Promise<{
  data: { releasedInr: number; pendingApproval?: boolean; message?: string; requestId?: string };
}> {
  const res = await apiRequest<{ data: { releasedInr: number; pendingApproval?: boolean; message?: string; requestId?: string } }>(
    `/escrows/milestones/${milestoneId}/verify`,
    { method: 'POST' }
  );
  await refreshStore();
  return res;
}

export async function getReconciliation(): Promise<{
  data: {
    summary: { netDifferenceInr: number; matchedCount: number; unmatchedCount: number };
  };
}> {
  return apiRequest('/reconciliation/summary');
}

export async function toggleReconciliationItem(itemId: string): Promise<{ data: ReconciliationItem }> {
  const res = await apiRequest<{ data: ReconciliationItem }>(`/reconciliation/${itemId}/toggle`, {
    method: 'PATCH',
  });
  await refreshStore();
  return res;
}

export interface MccCatalogPageData {
  items: MccCatalogItem[];
  total: number;
  page: number;
  pageSize: number;
  categories: string[];
  sources: string[];
  lastUpdated: string | null;
}

export async function fetchMccCatalog(params: {
  search?: string;
  category?: string;
  status?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<{ data: MccCatalogPageData }> {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.category) query.set('category', params.category);
  if (params.status) query.set('status', params.status);
  if (params.page) query.set('page', String(params.page));
  if (params.pageSize) query.set('pageSize', String(params.pageSize));
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return apiRequest(`/mcc-catalog${suffix}`);
}

export async function createMccCatalogItem(input: {
  code: string;
  label: string;
  category?: string;
  description?: string;
  examples?: string;
  status?: 'active' | 'inactive';
  source?: string;
}): Promise<{ data: MccCatalogItem }> {
  const res = await apiRequest<{ data: MccCatalogItem }>('/mcc-catalog', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  await refreshStore();
  return res;
}

export async function updateMccCatalogItem(
  code: string,
  input: {
    label?: string;
    category?: string;
    description?: string;
    examples?: string;
    status?: 'active' | 'inactive';
    source?: string;
  }
): Promise<{ data: MccCatalogItem }> {
  const res = await apiRequest<{ data: MccCatalogItem }>(`/mcc-catalog/${encodeURIComponent(code)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  await refreshStore();
  return res;
}

export async function importMccCatalogRows(
  rows: Array<{
    code: string;
    label: string;
    category?: string;
    description?: string;
    examples?: string;
    status?: 'active' | 'inactive';
    source?: string;
  }>,
  source?: string,
  fileName?: string
): Promise<{ data: { inserted: number; updated: number; skipped: number } }> {
  const res = await apiRequest<{ data: { inserted: number; updated: number; skipped: number } }>('/mcc-catalog/import', {
    method: 'POST',
    body: JSON.stringify({ rows, source, fileName }),
  });
  await refreshStore();
  return res;
}

// ============================================================================
// Employee & Vendor
// ============================================================================

export async function completeEmployeeKyc(params: {
  pan: string;
  aadhaarLast4?: string;
  govtId?: string;
  dob: string;
}): Promise<{ data: { user: User; wallet: Wallet } }> {
  return apiRequest('/employee/kyc/complete', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function authorizePayment(params: {
  allocationId: string;
  merchantId?: string;
  merchantVpa?: string;
  merchantName?: string;
  qrMcc?: string;
  qrPayload?: string;
  triggerReference?: string;
  location: string;
  amountInr: number;
  idempotencyKey: string;
}): Promise<{ data: Transaction }> {
  const res = await apiRequest<{ data: Transaction }>('/payments/authorize', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function attachTransactionProof(
  txnId: string,
  params: { proofFileName: string; proofNotes: string }
): Promise<{ data: Transaction }> {
  const res = await apiRequest<{ data: Transaction }>(`/transactions/${txnId}/proof`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function createExpenseReceipt(params: {
  transactionId?: string | null;
  expenseType: string;
  merchantName: string;
  receiptDate: string;
  amountInr: number;
  gstInr?: number;
  invoiceNumber?: string;
  paymentMethod?: 'programmable_erupee' | 'out_of_pocket';
  fileName: string;
  fileSizeBytes?: number;
  mimeType?: string;
  previewDataUrl?: string | null;
  notes?: string;
  submitImmediately?: boolean;
}): Promise<{ data: ExpenseReceipt }> {
  const res = await apiRequest<{ data: ExpenseReceipt }>('/employee/receipts', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function linkExpenseReceiptToTxn(
  receiptId: string,
  transactionId: string
): Promise<{ data: ExpenseReceipt }> {
  const res = await apiRequest<{ data: ExpenseReceipt }>(`/employee/receipts/${receiptId}/link`, {
    method: 'POST',
    body: JSON.stringify({ transactionId }),
  });
  await refreshStore();
  return res;
}

export async function submitExpenseReceiptReport(receiptId: string): Promise<{ data: ExpenseReceipt }> {
  const res = await apiRequest<{ data: ExpenseReceipt }>(`/employee/receipts/${receiptId}/submit`, {
    method: 'POST',
  });
  await refreshStore();
  return res;
}

export async function fetchExpenseReceipts(): Promise<ExpenseReceipt[]> {
  const res = await apiRequest<{ data: ExpenseReceipt[] }>('/employee/receipts');
  useDbStore.setState({ expenseReceipts: res.data });
  return res.data;
}

export async function decideExpenseReceipt(
  receiptId: string,
  decision: 'approved' | 'rejected',
  note?: string
): Promise<{ data: ExpenseReceipt }> {
  const res = await apiRequest<{ data: ExpenseReceipt }>(`/employee/receipts/${receiptId}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision, note }),
  });
  await refreshStore();
  return res;
}

export async function deleteExpenseReceipt(receiptId: string): Promise<void> {
  await apiRequest(`/employee/receipts/${receiptId}`, { method: 'DELETE' });
  await refreshStore();
}

export async function submitMilestoneInvoice(
  milestoneId: string,
  params: { invoiceNumber: string; grnFileName: string }
): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/milestones/${milestoneId}/submit`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res;
}

export async function replyToDispute(disputeId: string, text: string): Promise<{ data: Escrow }> {
  const res = await apiRequest<{ data: Escrow }>(`/escrows/disputes/${disputeId}/reply`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
  await refreshStore();
  return res;
}

// ============================================================================
// Shared: Audit & Notifications
// ============================================================================

export async function verifyAuditChainApi(): Promise<{
  data: { valid: boolean; checkedCount: number; brokenAtId?: string };
}> {
  return apiRequest('/audit-logs/verify');
}

export async function markNotificationRead(id: string, read?: boolean): Promise<{ data: NotificationItem }> {
  const previous = useDbStore.getState().notifications;
  useDbStore.setState((s) => ({
    notifications: s.notifications.map((n) =>
      n.id === id ? { ...n, read: read !== undefined ? read : !n.read } : n
    ),
  }));
  try {
    const res = await apiRequest<{ data: NotificationItem }>(`/notifications/${id}/read`, {
      method: 'PATCH',
      body: JSON.stringify(read === undefined ? {} : { read }),
    });
    useDbStore.setState((s) => ({
      notifications: s.notifications.map((n) => (n.id === id ? res.data : n)),
    }));
    return res;
  } catch (err) {
    useDbStore.setState({ notifications: previous });
    throw err;
  }
}

export async function markAllNotificationsRead(role: Role): Promise<{ data: { markedRead: boolean } }> {
  const previous = useDbStore.getState().notifications;
  useDbStore.setState((s) => ({
    notifications: s.notifications.map((n) =>
      n.targetRoles.includes(role) ? { ...n, read: true } : n
    ),
  }));
  try {
    const res = await apiRequest<{ data: { markedRead: boolean } }>('/notifications/mark-all-read', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    return res;
  } catch (err) {
    useDbStore.setState({ notifications: previous });
    throw err;
  }
}

// ============================================================================
// User Preferences & Saved Views (SQLite-Persisted)
// ============================================================================

export async function fetchUserPreferences(): Promise<{
  preferences: UserPreferences;
  savedViews: SavedTableView[];
}> {
  const res = await apiRequest<{ data: { preferences: UserPreferences; savedViews: SavedTableView[] } }>('/preferences');
  useDbStore.setState({
    userPreferences: res.data.preferences,
    savedViews: res.data.savedViews,
  });
  return res.data;
}

export async function updateUserPreferences(patch: Partial<UserPreferences>): Promise<{ preferences: UserPreferences }> {
  const res = await apiRequest<{ data: { preferences: UserPreferences } }>('/preferences', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  useDbStore.setState({ userPreferences: res.data.preferences });
  return res.data;
}

export async function createSavedView(input: {
  tableKey: string;
  name?: string;
  tabIndex: number;
  searchQuery: string;
}): Promise<SavedTableView> {
  const res = await apiRequest<{ data: SavedTableView }>('/preferences/views', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  useDbStore.setState((s) => ({
    savedViews: [...s.savedViews, res.data],
  }));
  return res.data;
}

export async function deleteSavedView(viewId: string): Promise<void> {
  await apiRequest(`/preferences/views/${viewId}`, {
    method: 'DELETE',
  });
  useDbStore.setState((s) => ({
    savedViews: s.savedViews.filter((v) => v.id !== viewId),
  }));
}

// ============================================================================
// Support Tickets & Super Admin Ticket Tracking
// ============================================================================

export async function fetchSupportTickets(): Promise<SupportTicket[]> {
  const res = await apiRequest<{ data: SupportTicket[] }>('/support/tickets');
  useDbStore.setState({ supportTickets: res.data });
  return res.data;
}

export async function createSupportTicket(params: {
  category: string;
  priority: SupportTicketPriority;
  subject: string;
  description: string;
}): Promise<SupportTicket> {
  const res = await apiRequest<{ data: SupportTicket }>('/support/tickets', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res.data;
}

export async function fetchPlatformTickets(): Promise<SupportTicket[]> {
  const res = await apiRequest<{ data: SupportTicket[] }>('/platform/tickets');
  useDbStore.setState({ supportTickets: res.data });
  return res.data;
}

export async function updatePlatformTicket(
  ticketId: string,
  params: { status: SupportTicketStatus; resolutionNote?: string }
): Promise<SupportTicket> {
  const res = await apiRequest<{ data: SupportTicket }>(`/platform/tickets/${ticketId}`, {
    method: 'PATCH',
    body: JSON.stringify(params),
  });
  await refreshStore();
  return res.data;
}
