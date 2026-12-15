export type Role = 'super_admin' | 'org_admin' | 'finance' | 'employee' | 'vendor';

export type ReasonCode =
  | 'NONE'
  | 'WHERE_MCC_BLOCKED'
  | 'WHERE_MERCHANT_BLOCKED'
  | 'BUDGET_EXCEEDED'
  | 'WHEN_EXPIRED'
  | 'TRIGGER_NOT_VERIFIED'
  | 'WHERE_LOCATION_BLOCKED'
  | 'WHO_UNAUTHORIZED';

export interface RuleCheckResult {
  rule: 'WHO' | 'WHERE' | 'WHEN' | 'TRIGGER';
  passed: boolean;
  detail: string;
}

export interface User {
  id: string;
  orgId: string;
  name: string;
  email: string;
  username?: string;
  mobileNumber?: string;
  role: Role;
  department: string;
  kycStatus: 'verified' | 'pending' | 'rejected';
  status: 'active' | 'inactive';
  avatarInitials: string;
  twoFactorEnabled: boolean;
  createdAt?: string;
  lastActiveAt: string;
  vendorId?: string;
}

export interface Organisation {
  id: string;
  name: string;
  industry: string;
  gstin: string;
  city?: string;
  planId: string;
  activeUsers: number;
  seatLimit: number;
  mrrInr: number;
  status: 'active' | 'suspended' | 'PENDING_PAYMENT' | 'ACTIVE';
  kybStatus?: 'pending' | 'verified';
  kybPan?: string | null;
  kybCin?: string | null;
  kybSignatoryName?: string | null;
  bankAccountHolderName?: string | null;
  bankName?: string | null;
  bankAccountMasked?: string | null;
  bankIfsc?: string | null;
  kybVerifiedAt?: string | null;
}

export interface Plan {
  id: string;
  name: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  maxUsers: number;
  perTxnFeeInr: number;
  features: string[];
}

export interface PlatformInvoice {
  id: string;
  orgId: string;
  orgName: string;
  planName: string;
  period: string;
  amountInr: number;
  gstInr: number;
  status: 'paid' | 'pending';
}

export interface SubscriptionOrder {
  id: string;
  orgId: string;
  companyName: string;
  industry: string;
  gstin: string;
  city: string;
  adminName: string;
  adminEmail: string;
  planId: string;
  planName: string;
  billingCycle: 'monthly' | 'annual';
  deploymentTier: string;
  amountInr: number;
  currency: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  status: 'PENDING_PAYMENT' | 'ACTIVE' | 'FAILED';
  createdAt: string;
  verifiedAt?: string | null;
}

export interface SubscriptionReceipt {
  id: string;
  receiptNumber: string;
  orgId: string;
  orgName?: string;
  userId?: string | null;
  subscriptionId?: string | null;
  razorpayPaymentId: string;
  razorpayOrderId: string;
  razorpaySubscriptionId?: string | null;
  planName: string;
  billingCycle: string;
  amountInr: number;
  taxAmountInr: number;
  totalAmountInr: number;
  currency: string;
  paymentMethod?: string | null;
  paymentStatus: 'SUCCESS' | 'PENDING' | 'FAILED';
  recipientEmail: string;
  emailStatus: string;
  emailSentAt?: string | null;
  emailError?: string | null;
  createdAt: string;
  hasPdf: boolean;
  subscriptionStartDate?: string;
  subscriptionRenewalDate?: string;
}

export interface PolicyRules {
  who: {
    userIds: string[];
    vendorIds: string[];
    requireKyc: boolean;
  };
  where: {
    allowedMccs: string[];
    blockedMccs?: string[];
    mccMode?: 'allowlist' | 'blocklist';
    merchantAllowlist: string[];
    allowedLocations: string[];
  };
  when: {
    startDate: string;
    endDate: string;
    preset: '7d' | '30d' | '90d' | 'custom';
  };
  trigger: {
    type: 'none' | 'milestone' | 'invoice' | 'goods_receipt';
    requiresProof: boolean;
  };
  limits?: {
    perTransactionInr?: number;
    dailyInr?: number;
    monthlyInr?: number;
  };
  onExpiry: 'refund_to_treasury';
}

export interface PolicyVersion {
  version: number;
  budgetInr: number;
  rulesHash: string;
  summary: string;
  changedBy: string;
  changedAt: string;
}

export interface PolicyApprovalEvent {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: Role;
  action: 'created' | 'submitted' | 'approved' | 'rejected' | 'commented';
  comment?: string;
  timestamp: string;
}

export interface Policy {
  id: string;
  orgId: string;
  name: string;
  description: string;
  budgetInr: number;
  spentInr: number;
  status: 'active' | 'suspended' | 'draft' | 'pending_approval' | 'approved' | 'rejected';
  suspended: boolean;
  suspendedAt?: string | null;
  rules: PolicyRules;
  rulesHash: string;
  version: number;
  versions: PolicyVersion[];
  createdBy: string;
  createdByName: string;
  approvalHistory: PolicyApprovalEvent[];
  createdAt: string;
  updatedAt: string;
}

export type WalletType = 'ORG_POOL' | 'EMPLOYEE_SUB' | 'VENDOR_ESCROW' | 'ESCROW_POOL';

export interface WalletSpendingRules {
  allowedMccs?: string[];
  allowedLocations?: string[];
  expiresAt?: string;
  maxTxnPaise?: number;
  requiresApproval?: boolean;
}

export interface Wallet {
  id: string;
  orgId: string;
  ownerType: 'treasury' | 'employee' | 'vendor' | 'escrow';
  ownerId: string;
  ownerName: string;
  rail: 'e₹-W' | 'e₹-R';
  balanceInr: number;
  balancePaise?: number;
  walletType?: WalletType;
  parentWalletId?: string | null;
  tokenRail?: string;
  rules?: WalletSpendingRules;
  createdAt?: string;
  frozen: boolean;
  externalRef: string;
  pinSet?: boolean;
}

export type RefundStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'WAITING_FOR_PENDING_TRANSACTIONS'
  | 'COMPLETED'
  | 'FAILED'
  | 'RETRY_REQUIRED'
  | 'ZERO_BALANCE'
  | 'RECONCILIATION_REQUIRED';

export interface Allocation {
  id: string;
  orgId: string;
  policyId: string;
  policyName: string;
  walletId: string;
  treasuryWalletId?: string | null;
  assigneeId: string;
  assigneeName: string;
  amountInr: number;
  spentInr: number;
  reservedInr: number;
  kycLockedInr?: number;
  refundedInr: number;
  remainingInr: number;
  expiresAt: string;
  autoRefundScheduled: boolean;
  rulesHash: string;
  status: 'active' | 'expired_refunded' | 'clawed_back' | 'completed';
  refundStatus?: RefundStatus;
  refundedAt?: string | null;
  lastProcessingAttempt?: string | null;
  processingReference?: string | null;
  failureReason?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface AllocationRefund {
  id: string;
  allocationId: string;
  policyId: string;
  policyName?: string;
  orgId: string;
  employeeId: string;
  employeeName?: string;
  department?: string;
  employeeWalletId: string;
  treasuryWalletId?: string | null;
  treasuryWalletName?: string | null;
  refundAmountInr: number;
  allocatedInr?: number;
  spentInr?: number;
  reservedInr?: number;
  remainingInr?: number;
  allocationExpiry?: string;
  policyExpiry?: string;
  status: RefundStatus;
  transactionId?: string | null;
  journalReference?: string | null;
  failureReason?: string | null;
  attempts: number;
  nextRetryAt?: string | null;
  processingReference?: string | null;
  lastProcessingAttempt?: string | null;
  initiatedAt: string;
  completedAt?: string | null;
}

export type BillCategory =
  | 'electricity'
  | 'internet'
  | 'rent'
  | 'software'
  | 'cloud'
  | 'salary'
  | 'maintenance'
  | 'catering';

export interface CompanyBill {
  id: string;
  orgId: string;
  category: BillCategory;
  payeeName: string;
  invoiceNo: string;
  dueDate: string;
  amountInr: number;
  gstInr: number;
  recurring: boolean;
  frequency?: 'monthly' | 'quarterly' | 'annual';
  status: 'pending' | 'scheduled' | 'paid';
  paidAt?: string;
}

export interface Vendor {
  id: string;
  orgId: string;
  name: string;
  gstin: string;
  pan: string;
  bankAccount: string;
  ifsc: string;
  kycStatus: 'verified' | 'pending';
  totalReceivedInr: number;
}

export interface EscrowMilestone {
  id: string;
  title: string;
  amountInr: number;
  gstInr: number;
  dueDate: string;
  status: 'pending' | 'submitted' | 'released' | 'disputed';
  invoiceNumber?: string;
  grnFileName?: string;
  submittedAt?: string;
  releasedAt?: string;
  percentage?: number;
  completionRequirements?: string;
  requiredDocuments?: string;
  submissionCount?: number;
  rejectionReason?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  releaseStatus?: string;
}

export interface EscrowDispute {
  id: string;
  reason: string;
  status: 'open' | 'disputed' | 'resolved';
  messages: Array<{
    sender: string;
    role: Role;
    text: string;
    timestamp: string;
  }>;
  category?: string;
  description?: string;
  raisedById?: string | null;
  raisedByName?: string | null;
  raisedByRole?: string | null;
  createdAt?: string;
  resolvedAt?: string | null;
  resolution?: string | null;
  resolutionReason?: string | null;
  frozenAmountInr?: number;
}

export type EscrowLifecycleStatus =
  | 'DRAFT'
  | 'PENDING_VENDOR_ACCEPTANCE'
  | 'ACCEPTED'
  | 'AWAITING_DEPOSIT'
  | 'DEPOSIT_PENDING'
  | 'FUNDED'
  | 'IN_PROGRESS'
  | 'MILESTONE_SUBMITTED'
  | 'UNDER_REVIEW'
  | 'RELEASE_PENDING'
  | 'PARTIALLY_RELEASED'
  | 'COMPLETED'
  | 'DISPUTED'
  | 'REFUND_PENDING'
  | 'PARTIALLY_REFUNDED'
  | 'REFUNDED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'PAYMENT_FAILED';

export interface Escrow {
  id: string;
  orgId: string;
  title: string;
  vendorId: string;
  vendorName: string;
  totalAmountInr: number;
  releasedAmountInr: number;
  lockedAmountInr: number;
  expiryDate: string;
  status: 'locked' | 'partially_released' | 'released' | 'disputed';
  milestones: EscrowMilestone[];
  disputes: EscrowDispute[];
  description?: string;
  projectDetails?: string;
  startDate?: string;
  completionDate?: string;
  depositDeadline?: string;
  paymentConditions?: string;
  disputeResolutionConditions?: string;
  lifecycleStatus?: EscrowLifecycleStatus | string;
  vendorAcceptedAt?: string | null;
  vendorAcceptedBy?: string | null;
  vendorRejectedAt?: string | null;
  rejectionReason?: string | null;
  agreementVersion?: number;
  depositedAmountInr?: number;
  refundedAmountInr?: number;
  fundingTreasuryWalletId?: string | null;
  fundingStatus?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EscrowDocument {
  id: string;
  escrowId: string;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string;
  uploadedByName: string;
  uploadedAt: string;
}

export interface EscrowDeposit {
  id: string;
  escrowId: string;
  amountInr: number;
  mode: 'SIMULATED' | 'EXTERNAL';
  provider: string;
  providerReference?: string | null;
  status: 'INITIATED' | 'PENDING' | 'PROCESSING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
  idempotencyKey: string;
  treasuryWalletId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  failureReason?: string | null;
}

export interface EscrowReleaseRequest {
  id: string;
  escrowId: string;
  milestoneId: string;
  amountInr: number;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'PROCESSING' | 'SUCCESS' | 'FAILED';
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  makerId: string;
  checkerId?: string | null;
  checkerName?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  idempotencyKey: string;
  transactionId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EscrowRefund {
  id: string;
  escrowId: string;
  amountInr: number;
  status: 'REQUESTED' | 'PENDING_APPROVAL' | 'APPROVED' | 'PROCESSING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
  requestedById: string;
  approvedById?: string | null;
  reason: string;
  idempotencyKey: string;
  transactionId?: string | null;
  treasuryWalletId?: string | null;
  createdAt: string;
  completedAt?: string | null;
  failureReason?: string | null;
}

export interface EscrowStatusHistory {
  id: string;
  escrowId: string;
  fromStatus?: string | null;
  toStatus: string;
  actorId: string;
  actorName: string;
  reason?: string | null;
  timestamp: string;
}

export interface LedgerLine {
  id: string;
  accountCode: string;
  accountName: string;
  debitInr: number;
  creditInr: number;
}

export interface Transaction {
  id: string;
  orgId: string;
  voucherNo: string;
  type: 'spend' | 'escrow_release' | 'allocation' | 'clawback' | 'bill_payment' | 'TREASURY_TOPUP';
  actorId: string;
  actorName: string;
  allocationId?: string;
  counterpartyName: string;
  mcc: string;
  mccLabel: string;
  location: string;
  amountInr: number;
  gstInr: number;
  decision: 'passed' | 'declined' | 'refunded';
  reasonCode: ReasonCode;
  reasonExplanation: string;
  failedRule?: 'WHO' | 'WHERE' | 'WHEN' | 'TRIGGER';
  ruleResults: RuleCheckResult[];
  erpSyncStatus: 'synced' | 'pending' | 'failed';
  idempotencyKey: string;
  timestamp: string;
  ledgerLines: LedgerLine[];
  proofUploaded?: boolean;
  proofFileName?: string;
  proofNotes?: string;
}

export interface ExpenseReceipt {
  id: string;
  orgId: string;
  userId: string;
  userName: string;
  transactionId?: string | null;
  expenseType: string;
  merchantName: string;
  receiptDate: string;
  amountInr: number;
  gstInr: number;
  invoiceNumber?: string | null;
  paymentMethod: 'programmable_erupee' | 'out_of_pocket';
  fileName: string;
  fileSizeBytes: number;
  mimeType?: string | null;
  previewDataUrl?: string | null;
  notes?: string | null;
  status: 'available' | 'attached' | 'submitted' | 'approved' | 'rejected';
  reviewedBy?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  createdAt: string;
}

export type SupportTicketPriority = 'low' | 'medium' | 'high' | 'critical';
export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export interface SupportTicket {
  id: string;
  ticketNo: string;
  orgId: string;
  orgName: string;
  reporterId: string;
  reporterName: string;
  reporterRole: Role;
  category: string;
  priority: SupportTicketPriority;
  subject: string;
  description: string;
  status: SupportTicketStatus;
  resolutionNote?: string | null;
  resolvedBy?: string | null;
  resolvedByName?: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
}

export interface AccountBalance {
  code: string;
  name: string;
  type: 'Asset' | 'Liability' | 'Expense' | 'Equity' | 'Revenue';
  debitTotalInr: number;
  creditTotalInr: number;
}

export interface ReconciliationItem {
  id: string;
  voucherNo: string;
  description: string;
  source: 'TallyPrime' | 'Zoho Books' | 'RBI e₹ Sandbox';
  ledgerAmountInr: number;
  erpBankAmountInr: number | null;
  status: 'matched' | 'unmatched' | 'variance';
}

export interface ErpIntegration {
  id: string;
  name: string;
  method: string;
  connected: boolean;
  endpointUrl: string;
  fieldMappings: Array<{ source: string; target: string }>;
}

export interface ErpEvent {
  id: string;
  system: string;
  voucherNo: string;
  eventType: string;
  attempts: number;
  status: 'success' | 'failed' | 'pending';
  errorMessage?: string;
  timestamp: string;
}

export interface AuditLogEntry {
  id: string;
  scope: 'org' | 'platform';
  actorId: string;
  actorName: string;
  action: string;
  target: string;
  prevHash: string;
  hash: string;
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  targetRoles: Role[];
  read: boolean;
  timestamp: string;
}

export interface MccCatalogItem {
  code: string;
  label: string;
  category: string;
  description: string;
  examples: string;
  status: 'active' | 'inactive';
  source: string;
  updatedAt: string;
}

export interface DemoQrMerchant {
  id: string;
  merchantName: string;
  mcc: string;
  location: string;
  suggestedAmount: number;
  merchantVpa?: string;
}

export interface MerchantRegistryEntry {
  id: string;
  orgId?: string | null;
  merchantName: string;
  merchantVpa: string;
  merchantIdentifier?: string | null;
  acquiringProvider: string;
  verifiedMcc?: string | null;
  verificationStatus: 'VERIFIED' | 'PENDING' | 'REJECTED' | 'UNVERIFIED';
  verificationSource: string;
  verifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReasonCodeDoc {
  code: Exclude<ReasonCode, 'NONE'>;
  rule: 'WHO' | 'WHERE' | 'WHEN' | 'TRIGGER';
  title: string;
  description: string;
  remediation: string;
}

export interface RoleDefinition {
  role: Role;
  label: string;
  description: string;
  defaultHome: string;
  allowInvite?: boolean;
}

export interface BillCategoryOption {
  id: BillCategory;
  label: string;
}

export interface PolicyValidityPreset {
  id: '7d' | '30d' | '90d' | 'custom';
  label: string;
  days: number;
}

export interface PolicyTriggerTypeOption {
  id: 'none' | 'milestone' | 'invoice' | 'goods_receipt';
  label: string;
}

export interface KeyboardShortcutItem {
  id: string;
  keysLabel: string;
  description: string;
}

export interface NavItemConfig {
  path: string;
  label: string;
  section: string;
  roles: Role[];
  iconName: string;
}

export interface DeploymentTier {
  id: 'shared' | 'dedicated';
  label: string;
  shortDescription: string;
  badgeLabel: string;
  detailText: string;
  priceMultiplier: number;
}

export interface PlatformSettings {
  defaultPerTxnFeeInr: number;
  defaultSpendGstRate: number;
  defaultEscrowGstRate: number;
  testMode: boolean;
  minTopupInr: number;
  maxTestTopupInr: number;
  currencyCode: string;
  locale: string;
  otpExpirySeconds: number;
  otpLength: number;
  otpResendCooldownSeconds: number;
  otpMaxAttempts: number;
  sessionTtlDays: number;
  passwordResetExpiryMinutes: number;
  expiringSoonThresholdDays: number;
  defaultAllocationValidityDays: number;
  defaultEscrowExpiryDays: number;
  defaultMilestoneDueDays: number;
  defaultIndustry: string;
  defaultCity: string;
  defaultDepartment: string;
  defaultAdminDepartment: string;
  defaultGstinPlaceholder: string;
  brandName: string;
  brandTagline: string;
  razorpayThemeColor: string;
  supportEmail: string;
  supportPhone: string;
  supportWhatsappUrl: string;
}

export interface UserPreferences {
  theme: 'light' | 'dark';
  orgTagline: string;
  notifyPolicyApprovals: boolean;
  notifyEscrowUpdates: boolean;
  notifyExpiryAlerts: boolean;
}

export interface SavedTableView {
  id: string;
  tableKey: string;
  name: string;
  tabIndex: number;
  searchQuery: string;
  createdAt: string;
}

export interface MarketingNavLink {
  id: string;
  label: string;
  landingHref: string;
  pagePath: string;
  description: string;
}

export interface MarketingFaq {
  id: string;
  question: string;
  answer: string;
  showOnLanding: boolean;
}

export interface MarketingRoadmapItem {
  id: string;
  phase: string;
  description: string;
}

export interface MarketingPartner {
  id: string;
  name: string;
  roleLabel: string;
  description: string;
  initials: string;
}

export interface MarketingTestimonial {
  id: string;
  quote: string;
  authorName: string;
  authorRole: string;
  companyName: string;
  initials: string;
}

export interface MarketingSupportChannel {
  id: string;
  title: string;
  description: string;
  actionLabel: string;
  href: string;
  iconName: string;
  isExternal: boolean;
}

export interface MarketingRuleShowcaseItem {
  id: string;
  title: string;
  description: string;
  sampleTag: string;
  iconName: string;
}

export interface MarketingWorkflowItem {
  id: string;
  title: string;
  subtitle: string;
  steps: string[];
  summary: string;
  iconName: string;
}

export interface MarketingHighlightItem {
  id: string;
  section: string;
  roleLabel: string;
  title: string;
  description: string;
  iconName: string;
}

export interface PublicMarketingContent {
  navLinks: MarketingNavLink[];
  faqs: MarketingFaq[];
  roadmap: MarketingRoadmapItem[];
  partners: MarketingPartner[];
  testimonials: MarketingTestimonial[];
  supportChannels: MarketingSupportChannel[];
  rulesShowcase: MarketingRuleShowcaseItem[];
  workflows: MarketingWorkflowItem[];
  highlights: MarketingHighlightItem[];
  copy: Record<string, string>;
  stats: Array<{ value: string; label: string }>;
}

export interface ReferenceData {
  mccCatalog: MccCatalogItem[];
  locationOptions: string[];
  geofenceTestLocations: string[];
  demoQrMerchants: DemoQrMerchant[];
  reasonCodeDocs: Record<string, ReasonCodeDoc>;
  billCategories: BillCategoryOption[];
  roleDefinitions: RoleDefinition[];
  policyValidityPresets: PolicyValidityPreset[];
  policyTriggerTypes: PolicyTriggerTypeOption[];
  keyboardShortcuts: KeyboardShortcutItem[];
  navItems: NavItemConfig[];
  deploymentTiers: DeploymentTier[];
}
