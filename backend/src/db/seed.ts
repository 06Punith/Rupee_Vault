import type Database from 'better-sqlite3';
import type {
  AccountBalance,
  Allocation,
  AuditLogEntry,
  CompanyBill,
  ErpEvent,
  ErpIntegration,
  Escrow,
  NotificationItem,
  Organisation,
  Plan,
  PlatformInvoice,
  Policy,
  PolicyRules,
  ReconciliationItem,
  Transaction,
  User,
  Vendor,
  Wallet,
} from '../types.js';
import { hashPassword } from '../utils/crypto.js';
import { computeAuditEntryHash, computeRulesHash } from '../utils/hash.js';
import { addDaysIso } from '../utils/rulesEngine.js';
import { clearAllTables } from './schema.js';
import { MCC_CATALOG_SEED } from './mccCatalogData.js';

export const SEED_PLANS: Plan[] = [
  {
    id: 'plan-starter',
    name: 'Starter',
    monthlyPriceInr: 500,
    annualPriceInr: 5000,
    maxUsers: 25,
    perTxnFeeInr: 2.0,
    features: ['Up to 25 users', 'WHO/WHERE/WHEN rules', 'TallyPrime XML export', 'Email alerts'],
  },
  {
    id: 'plan-growth',
    name: 'Growth',
    monthlyPriceInr: 2000,
    annualPriceInr: 20000,
    maxUsers: 150,
    perTxnFeeInr: 1.5,
    features: ['Up to 150 users', 'Milestone Escrows & GRN', 'Zoho Books & Tally sync', 'Hash-chained audit log'],
  },
  {
    id: 'plan-enterprise',
    name: 'Enterprise',
    monthlyPriceInr: 4500,
    annualPriceInr: 45000,
    maxUsers: 1000,
    perTxnFeeInr: 1.0,
    features: ['Up to 1,000 users', 'SAP S/4HANA & B1 mesh', 'Custom RBI bank rails', 'Dedicated compliance SLA'],
  },
];

export function seedReferenceData(db: Database.Database): void {
  const insertSetting = db.prepare('INSERT OR IGNORE INTO platform_settings (key, value) VALUES (?, ?)');
  const defaultSettings: Array<[string, string]> = [
    ['defaultPerTxnFeeInr', '1.5'],
    ['defaultSpendGstRate', '0.05'],
    ['defaultEscrowGstRate', '0.18'],
    ['testMode', 'true'],
    ['minTopupInr', '1'],
    ['maxTestTopupInr', '500000'],
    ['currencyCode', 'INR'],
    ['locale', 'en-IN'],
    ['otpExpirySeconds', '300'],
    ['otpLength', '6'],
    ['otpResendCooldownSeconds', '30'],
    ['otpMaxAttempts', '5'],
    ['sessionTtlDays', '7'],
    ['passwordResetExpiryMinutes', '30'],
    ['expiringSoonThresholdDays', '7'],
    ['defaultAllocationValidityDays', '30'],
    ['defaultEscrowExpiryDays', '60'],
    ['defaultMilestoneDueDays', '30'],
    ['defaultIndustry', 'Enterprise Services'],
    ['defaultCity', 'Mumbai'],
    ['defaultDepartment', 'Operations'],
    ['defaultAdminDepartment', 'Corporate Controls'],
    ['defaultGstinPlaceholder', '27PENDING0000A1Z5'],
    ['brandName', 'Rupee Vault'],
    ['brandTagline', 'Programmable e₹'],
    ['razorpayThemeColor', '#106EBE'],
    ['supportEmail', 'support@rupeevault.in'],
    ['supportPhone', '+91 99999 99999'],
    ['supportWhatsappUrl', 'https://wa.me/919999999999'],
  ];
  for (const [key, val] of defaultSettings) insertSetting.run(key, val);

  // Merge the comprehensive MCC reference without overwriting Finance edits.
  // Rows edited through the MCC Management screen have a non-empty updated_at
  // and are left untouched by the seed.
  const upsertMcc = db.prepare(`
    INSERT INTO mcc_catalog (code, label, category, description, examples, status, source, updated_at)
    VALUES (@code, @label, @category, @description, @examples, @status, @source, @updatedAt)
    ON CONFLICT(code) DO UPDATE SET
      label = excluded.label,
      category = excluded.category,
      description = excluded.description,
      examples = excluded.examples,
      status = excluded.status,
      source = excluded.source,
      updated_at = excluded.updated_at
    WHERE mcc_catalog.updated_at = ''
  `);
  for (const mcc of MCC_CATALOG_SEED) upsertMcc.run(mcc);

  const insertLoc = db.prepare('INSERT OR IGNORE INTO location_options (name, sort_order, is_outside_geofence) VALUES (?, ?, ?)');
  const locs: Array<[string, number, number]> = [
    ['Pan-India', 0, 0],
    ['Mumbai', 1, 0],
    ['Bengaluru', 2, 0],
    ['Delhi NCR', 3, 0],
    ['Hyderabad', 4, 0],
    ['Pune', 5, 0],
    ['Chennai', 6, 0],
    ['Dubai', 7, 1],
  ];
  for (const [name, sortOrder, isOutside] of locs) insertLoc.run(name, sortOrder, isOutside);

  const existingBillCats = db.prepare('SELECT COUNT(*) AS count FROM bill_categories').get() as { count: number };
  if (existingBillCats.count === 0) {
    const insertCat = db.prepare('INSERT INTO bill_categories (id, label, sort_order) VALUES (?, ?, ?)');
    const cats: Array<[string, string]> = [
      ['electricity', 'Electricity'],
      ['internet', 'Internet'],
      ['rent', 'Rent'],
      ['software', 'Software'],
      ['cloud', 'Cloud'],
      ['salary', 'Salary'],
      ['maintenance', 'Maintenance'],
      ['catering', 'Catering'],
    ];
    cats.forEach(([id, label], idx) => insertCat.run(id, label, idx));
  }

  const upsertRole = db.prepare(`
    INSERT INTO role_definitions (role, label, description, default_home, allow_invite, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(role) DO UPDATE SET
      label = excluded.label,
      description = excluded.description,
      default_home = excluded.default_home,
      allow_invite = excluded.allow_invite,
      sort_order = excluded.sort_order
  `);
  const roles: Array<[string, string, string, string, number]> = [
    ['super_admin', 'Super Admin', 'Manages organisations, SaaS plans & platform billing. Zero fund visibility.', '/platform/dashboard', 0],
    ['org_admin', 'Org Admin & Finance', 'Manages policies, users, treasury & accounting.', '/finance/dashboard', 0],
    ['finance', 'Finance', 'Co-manages treasury, policy controls, escrows, payables & accounting.', '/finance/dashboard', 0],
    ['employee', 'Employee', 'Spends within policy tags & uploads receipts. Cannot edit rules.', '/employee/dashboard', 1],
    ['vendor', 'Vendor', 'Submits GRNs & GST invoices. Cannot release own escrow.', '/vendor/dashboard', 1],
  ];
  roles.forEach(([role, label, desc, home, allowInvite], idx) => upsertRole.run(role, label, desc, home, allowInvite, idx));

  // Ensure existing seeded notifications are visible to integrated Org Admin + Finance roles
  const existingNotifs = db.prepare('SELECT id, target_roles_json FROM notifications').all() as Array<{
    id: string;
    target_roles_json: string;
  }>;
  const updateNotifRoles = db.prepare('UPDATE notifications SET target_roles_json = ? WHERE id = ?');
  for (const n of existingNotifs) {
    try {
      const parsed = JSON.parse(n.target_roles_json) as string[];
      if (parsed.includes('finance') && !parsed.includes('org_admin')) {
        updateNotifRoles.run(JSON.stringify(['org_admin', ...parsed]), n.id);
      }
    } catch {
      // ignore malformed JSON
    }
  }

  const existingQr = db.prepare('SELECT COUNT(*) AS count FROM demo_qr_merchants').get() as { count: number };
  if (existingQr.count === 0) {
    const insertQr = db.prepare(
      'INSERT INTO demo_qr_merchants (id, merchant_name, mcc, location, suggested_amount) VALUES (?, ?, ?, ?, ?)'
    );
    const qrs: Array<[string, string, string, string, number]> = [
      ['qr-indigo', 'IndiGo Airlines', '4511', 'Mumbai', 6450],
      ['qr-canteen', 'Bombay Canteen', '5812', 'Mumbai', 1950],
      ['qr-taj', 'Taj Lands End', '7011', 'Mumbai', 8200],
      ['qr-uber', 'Uber India Business', '4121', 'Bengaluru', 780],
    ];
    for (const row of qrs) insertQr.run(...row);
  }

  // Development-only merchant registry. This is NOT live NPCI/bank verification.
  const mockMerchants = db
    .prepare('SELECT id, merchant_name, mcc FROM demo_qr_merchants ORDER BY rowid ASC')
    .all() as Array<{ id: string; merchant_name: string; mcc: string }>;
  const upsertMerchant = db.prepare(`
    INSERT INTO merchant_registry (
      id, org_id, merchant_name, merchant_vpa, merchant_identifier, acquiring_provider,
      verified_mcc, verification_status, verification_source, verified_at, created_at, updated_at
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, 'VERIFIED', ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      merchant_name = excluded.merchant_name,
      merchant_vpa = excluded.merchant_vpa,
      verified_mcc = excluded.verified_mcc,
      updated_at = excluded.updated_at
    WHERE merchant_registry.verification_source LIKE 'Development mock%'
  `);
  const merchantSeedNow = new Date().toISOString();
  for (const m of mockMerchants) {
    const slug = m.id.replace(/^qr-/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    upsertMerchant.run(
      m.id,
      m.merchant_name,
      `${slug || m.id}@rupeevault.mock`,
      `MOCK-${m.id.toUpperCase()}`,
      'Rupee Vault Mock Acquirer (development only)',
      m.mcc,
      'Development mock registry (not live NPCI/bank verification)',
      merchantSeedNow,
      merchantSeedNow,
      merchantSeedNow
    );
  }

  const existingDocs = db.prepare('SELECT COUNT(*) AS count FROM reason_code_docs').get() as { count: number };
  if (existingDocs.count === 0) {
    const insertDoc = db.prepare(
      'INSERT INTO reason_code_docs (code, rule, title, description, remediation) VALUES (?, ?, ?, ?, ?)'
    );
    const docs: Array<[string, string, string, string, string]> = [
      ['WHO_UNAUTHORIZED', 'WHO', 'Identity / KYC Not Authorised', 'The initiating employee or vendor is either not listed in the policy WHO allowlist or has unverified KYC.', 'Verify KYC in Users Directory or add the employee ID to the policy WHO list.'],
      ['WHERE_MCC_BLOCKED', 'WHERE', 'Merchant Category Code (MCC) Blocked', 'The merchant QR MCC is outside the policy’s permitted merchant category allowlist.', 'Use an approved travel/business merchant or ask Org Admin + Finance to amend allowed MCCs.'],
      ['WHERE_LOCATION_BLOCKED', 'WHERE', 'Terminal Outside Permitted Geofence', 'The payment terminal city or country falls outside the policy’s geographic boundary.', 'Transact within permitted Indian cities or request a Pan-India / international policy update.'],
      ['WHEN_EXPIRED', 'WHEN', 'Allocation Window Expired', 'The tagged e₹ allocation has passed its validity timestamp and swept back to Master Treasury.', 'Request Finance to issue a fresh tagged e₹ allocation under an active policy.'],
      ['BUDGET_EXCEEDED', 'TRIGGER', 'Allocation Budget Cap Exceeded', 'The requested payment amount exceeds the remaining balance on this purpose-bound e₹ tag.', 'Split payment or request a top-up allocation from Finance.'],
      ['TRIGGER_NOT_VERIFIED', 'TRIGGER', 'Required Release Trigger Missing', 'Funds are locked behind an unverified milestone, GRN, or GST invoice trigger.', 'Upload signed GRN and GST invoice so Finance can verify and unlock release.'],
    ];
    for (const d of docs) insertDoc.run(...d);
  }

  const insertTier = db.prepare(`
    INSERT OR IGNORE INTO deployment_tiers (id, label, short_description, badge_label, detail_text, price_multiplier, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const tiers: Array<[string, string, string, string, string, number, number]> = [
    [
      'shared',
      'Shared Cloud',
      'Same shared server',
      'Shared cloud server',
      'Shared cloud uses the same multi-tenant infrastructure as other customers.',
      1,
      0,
    ],
    [
      'dedicated',
      'Dedicated',
      'Own server + database',
      'Dedicated server + isolated database',
      'Dedicated plans include a private server and isolated database, so they are priced higher than shared cloud.',
      2,
      1,
    ],
  ];
  for (const t of tiers) insertTier.run(...t);

  const insertPreset = db.prepare(`
    INSERT OR IGNORE INTO policy_validity_presets (id, label, days, sort_order)
    VALUES (?, ?, ?, ?)
  `);
  const presets: Array<[string, string, number, number]> = [
    ['7d', '7 Days', 7, 0],
    ['30d', '30 Days (Standard Travel Window)', 30, 1],
    ['90d', '90 Days (Quarterly)', 90, 2],
    ['custom', 'Custom Window', 30, 3],
  ];
  for (const p of presets) insertPreset.run(...p);

  const insertTrigger = db.prepare(`
    INSERT OR IGNORE INTO policy_trigger_types (id, label, sort_order)
    VALUES (?, ?, ?)
  `);
  const triggers: Array<[string, string, number]> = [
    ['none', 'Instant at POS/QR (within WHO/WHERE/WHEN)', 0],
    ['milestone', 'Verified Project Milestone', 1],
    ['invoice', 'GST Invoice Verification', 2],
    ['goods_receipt', 'Goods Receipt Note (GRN)', 3],
  ];
  for (const tr of triggers) insertTrigger.run(...tr);

  const insertShortcut = db.prepare(`
    INSERT OR IGNORE INTO keyboard_shortcuts (id, keys_label, description, sort_order)
    VALUES (?, ?, ?, ?)
  `);
  const shortcuts: Array<[string, string, string, number]> = [
    ['sc-cmd-k', 'Ctrl / ⌘ + K', 'Open TallyPrime-style Go To Command Palette', 0],
    ['sc-slash', '/', 'Quick Focus Global Search', 1],
    ['sc-g-d', 'G then D', 'Jump to Role Dashboard', 2],
    ['sc-n', 'N', 'Create New Primary Action (Policy / Pay / Allocation)', 3],
    ['sc-help', '?', 'Open Keyboard Shortcuts Guide', 4],
    ['sc-esc', 'Esc', 'Close Modal / Palette', 5],
  ];
  for (const sc of shortcuts) insertShortcut.run(...sc);

  const insertNav = db.prepare(`
    INSERT INTO nav_items (path, label, section, roles_json, icon_name, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      label = excluded.label,
      section = excluded.section,
      roles_json = excluded.roles_json,
      icon_name = excluded.icon_name,
      sort_order = excluded.sort_order
  `);
  const navRows: Array<[string, string, string, string[], string]> = [
    ['/platform/dashboard', 'Platform Dashboard', 'Platform Control', ['super_admin'], 'LayoutDashboard'],
    ['/platform/organisations', 'Organisations', 'Platform Control', ['super_admin'], 'Building2'],
    ['/platform/plans', 'Plans & Pricing', 'Platform Control', ['super_admin'], 'Layers'],
    ['/platform/billing', 'Billing & Fee Rules', 'Platform Control', ['super_admin'], 'Receipt'],
    ['/platform/tickets', 'Ticket Tracking', 'Platform Control', ['super_admin'], 'Ticket'],
    ['/platform/audit-log', 'Platform Audit Log', 'Platform Control', ['super_admin'], 'ShieldCheck'],
    ['/finance/dashboard', 'Treasury Command', 'Treasury & Rules', ['org_admin', 'finance'], 'Landmark'],
    ['/finance/mcc', 'MCC Management', 'Treasury & Rules', ['org_admin', 'finance'], 'Grid3X3'],
    ['/finance/refunds', 'Expiry & Clawback', 'Treasury & Rules', ['org_admin', 'finance'], 'Undo2'],
    ['/finance/treasury', 'Treasury & Wallets', 'Treasury & Rules', ['org_admin', 'finance'], 'Vault'],
    ['/finance/allocations', 'Tagged Allocations', 'Treasury & Rules', ['org_admin', 'finance'], 'Tags'],
    ['/org/dashboard', 'Org & Finance Hub', 'Organisation Controls', ['org_admin', 'finance'], 'LayoutDashboard'],
    ['/org/users', 'Users', 'Organisation Controls', ['org_admin', 'finance'], 'Users'],
    ['/org/policies', 'Budget Policies', 'Organisation Controls', ['org_admin', 'finance'], 'FileCheck2'],
    ['/org/policies/new', 'Rule Engine', 'Organisation Controls', ['org_admin', 'finance'], 'PlusCircle'],
    ['/app/subscription', 'Subscription & Billing', 'Organisation Controls', ['org_admin', 'finance'], 'CreditCard'],
    ['/finance/expense-reports', 'Expense Reports', 'Organisation Controls', ['org_admin', 'finance'], 'ReceiptText'],
    ['/finance/bills', 'Company Bills', 'Payables & Escrows', ['org_admin', 'finance'], 'CreditCard'],
    ['/finance/vendors', 'Vendors Master', 'Payables & Escrows', ['org_admin', 'finance'], 'Store'],
    ['/finance/escrows', 'Escrows & Milestones', 'Payables & Escrows', ['org_admin', 'finance'], 'Lock'],
    ['/finance/transactions', 'Day Book (Txns)', 'Accounting & ERP', ['org_admin', 'finance'], 'BookOpen'],
    ['/finance/ledger', 'Ledger & Trial Balance', 'Accounting & ERP', ['org_admin', 'finance'], 'Scale'],
    ['/finance/reconciliation', 'Reconciliation', 'Accounting & ERP', ['org_admin', 'finance'], 'GitCompare'],
    ['/finance/gst-reports', 'GST Reports', 'Accounting & ERP', ['org_admin', 'finance'], 'FileSpreadsheet'],
    ['/finance/reports', 'Reports Hub', 'Accounting & ERP', ['org_admin', 'finance'], 'BarChart3'],
    ['/employee/dashboard', 'My Dashboard', 'Employee Spend', ['employee'], 'LayoutDashboard'],
    ['/employee/wallet', 'My Wallet & Funds', 'Employee Spend', ['employee'], 'Wallet'],
    ['/employee/pay', 'Pay with e₹', 'Employee Spend', ['employee'], 'QrCode'],
    ['/employee/transactions', 'My Transactions', 'Employee Spend', ['employee'], 'ListOrdered'],
    ['/vendor/dashboard', 'Vendor Dashboard', 'Vendor Portal', ['vendor'], 'LayoutDashboard'],
    ['/vendor/escrows', 'Escrows & Milestones', 'Vendor Portal', ['vendor'], 'Lock'],
    ['/vendor/submit', 'Submit Invoice / GRN', 'Vendor Portal', ['vendor'], 'FileUp'],
    ['/vendor/payments', 'Payments Received', 'Vendor Portal', ['vendor'], 'IndianRupee'],
    ['/vendor/disputes', 'Dispute Centre', 'Vendor Portal', ['vendor'], 'MessageSquareWarning'],
    ['/vendor/profile', 'KYC & Bank Profile', 'Vendor Portal', ['vendor'], 'UserCheck'],
    ['/app/audit-log', 'Audit Log (Hash Chain)', 'Governance & System', ['org_admin', 'finance'], 'ShieldCheck'],
    ['/app/reason-codes', 'Reason Codes Guide', 'Governance & System', ['super_admin', 'org_admin', 'finance', 'employee', 'vendor'], 'BookMarked'],
    ['/app/support', 'Support', 'Governance & System', ['org_admin', 'finance', 'employee', 'vendor'], 'LifeBuoy'],
    ['/app/notifications', 'Notifications', 'Governance & System', ['super_admin', 'org_admin', 'finance', 'employee', 'vendor'], 'Bell'],
    ['/app/profile', 'Profile & Security', 'Governance & System', ['super_admin', 'org_admin', 'finance', 'employee', 'vendor'], 'UserCog'],
    ['/app/settings', 'Settings', 'Governance & System', ['super_admin', 'org_admin', 'finance', 'employee', 'vendor'], 'Settings'],
  ];
  navRows.forEach(([path, label, section, rolesList, iconName], idx) =>
    insertNav.run(path, label, section, JSON.stringify(rolesList), iconName, idx)
  );
  db.prepare("UPDATE nav_items SET label = 'Users' WHERE path = '/org/users'").run();
  db.prepare("DELETE FROM nav_items WHERE path = '/org/integrations'").run();
  db.prepare("DELETE FROM nav_items WHERE path = '/app/integrations-monitor'").run();

  const insertMNav = db.prepare(`
    INSERT OR IGNORE INTO marketing_nav_links (id, label, landing_href, page_path, description, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const mNavs: Array<[string, string, string, string, string, number]> = [
    ['rules', '4 Rules', '#rules', '/rules', 'WHO, WHERE, WHEN and TRIGGER guardrails checked before every e₹ payment settles.', 0],
    ['workflows', 'Workflows', '#workflows', '/workflows', 'Employee travel & expense and vendor milestone escrow, step by step.', 1],
    ['erps', 'ERP Sync', '#erps', '/erps', 'Native connectors for TallyPrime, Zoho Books, SAP Business One and S/4HANA.', 2],
    ['pricing', 'Pricing', '#pricing', '/pricing', 'Transparent monthly and annual workspace plans, plus per-transaction fees.', 3],
    ['customer-hub', 'Customer Hub', '#customer-hub', '/faq', 'Reach our team, manage your subscription, and get help in one place.', 4],
    ['partners', 'Partners', '#partners', '/customers', 'Work with trusted partners and see how teams use Rupee Vault.', 5],
  ];
  for (const row of mNavs) insertMNav.run(...row);

  const insertFaq = db.prepare(`
    INSERT OR IGNORE INTO marketing_faqs (id, question, answer, show_on_landing, sort_order)
    VALUES (?, ?, ?, ?, ?)
  `);
  const faqs: Array<[string, string, string, number, number]> = [
    [
      'faq-cbdc-rails',
      'Is real Digital Rupee (e₹) moved in this app?',
      'No. This workspace operates strictly in Test Mode with simulated money on a mock double-entry ledger. Real production e₹ programmability and settlement depend on an RBI-regulated bank partner / CBDC PSP providing wholesale and retail e₹ rails.',
      1,
      0,
    ],
    [
      'faq-expiry',
      'What happens when an allocation expires?',
      'Every allocation enforces onExpiry: refund_to_treasury, automatically returning unspent e₹ back to Master Treasury.',
      1,
      1,
    ],
    [
      'faq-maker-checker',
      'How are policy changes controlled?',
      'Every policy change is versioned and audited, and vendors can never release their own milestone escrows.',
      1,
      2,
    ],
    [
      'faq-override',
      'Can Finance override a rule at payment time?',
      'No. Rules are deterministic and evaluated at settlement. Changes require a new approved policy version.',
      0,
      3,
    ],
  ];
  for (const f of faqs) insertFaq.run(...f);

  const insertRoadmap = db.prepare(`
    INSERT OR IGNORE INTO marketing_roadmap (id, phase, description, sort_order)
    VALUES (?, ?, ?, ?)
  `);
  const roadmap: Array<[string, string, string]> = [
    ['rm-1', 'Phase 1 (Live Sandbox)', 'Simulated e₹ ledger, WHO/WHERE/WHEN/TRIGGER engine, Tally/Zoho connectors.'],
    ['rm-2', 'Phase 2 (Bank Partner Pilot)', 'Co-pilot integration with RBI-authorised CBDC sponsor bank APIs.'],
    ['rm-3', 'Phase 3 (Programmable Escrows)', 'Automated GST e-Invoice & e-Way Bill oracle verification triggers.'],
    ['rm-4', 'Phase 4 (Treasury Sweep AI)', 'Predictive expiry forecasting and multi-entity SAP S/4HANA mesh.'],
  ];
  roadmap.forEach(([id, phase, desc], idx) => insertRoadmap.run(id, phase, desc, idx));

  const insertPartner = db.prepare(`
    INSERT OR IGNORE INTO marketing_partners (id, name, role_label, description, initials, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertPartner.run(
    'partner-ai-samrat',
    'AI Samrat Private Limited',
    'Consulting partner',
    'Helps businesses implement and scale Rupee Vault with tailored setup, integration support, and ongoing guidance for programmable e₹ workflows.',
    'AS',
    0
  );

  const insertTestimonial = db.prepare(`
    INSERT OR IGNORE INTO marketing_testimonials (id, quote, author_name, author_role, company_name, initials, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const testimonials: Array<[string, string, string, string, string, string, number]> = [
    [
      'test-1',
      'We tag every allocation by WHO, WHERE, WHEN and TRIGGER. Out-of-policy spend is stopped at the QR scan — not found in a month-end audit.',
      'Meera Deshmukh',
      'Org Admin',
      'Acme Industries',
      'MD',
      0,
    ],
    [
      'test-2',
      'Vendor escrows only release after the GRN and GST invoice match. Our AP team finally stopped chasing proofs over email.',
      'Rajesh Kulkarni',
      'CFO',
      'Acme Industries',
      'RK',
      1,
    ],
    [
      'test-3',
      'Milestone payouts land the moment Finance verifies the trigger. No follow-up calls, no reconciliation spreadsheet.',
      'Priya Nair',
      'Vendor Partner',
      'CloudScale Systems',
      'PN',
      2,
    ],
  ];
  for (const t of testimonials) insertTestimonial.run(...t);

  const insertChannel = db.prepare(`
    INSERT OR IGNORE INTO marketing_support_channels (id, title, description, action_label, href, icon_name, is_external, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const channels: Array<[string, string, string, string, string, string, number, number]> = [
    ['ch-wa', 'WhatsApp', 'Chat with our support team for quick answers on WhatsApp.', 'Message us', 'https://wa.me/919999999999', 'MessageCircle', 1, 0],
    ['ch-call', 'Call us', 'Talk to our support team for onboarding, billing, or product help.', '+91 99999 99999', 'tel:+919999999999', 'Phone', 0, 1],
    ['ch-email', 'Email', 'Write to us and we’ll get back within one business day.', 'support@rupeevault.in', 'mailto:support@rupeevault.in', 'Mail', 0, 2],
    ['ch-sub', 'Manage my Subscription', 'View, renew, or upgrade your active Rupee Vault subscription in one place.', 'Manage my Subscriptions', '/signup', 'CreditCard', 0, 3],
    ['ch-support', 'Support', 'Raise a ticket and track resolution with our customer support team.', 'Get support', 'mailto:support@rupeevault.in', 'Headphones', 0, 4],
    ['ch-help', 'Help', 'Browse guides and answers to common questions about Rupee Vault.', 'Visit help center', '#faq', 'LifeBuoy', 0, 5],
  ];
  for (const ch of channels) insertChannel.run(...ch);

  const insertRuleShow = db.prepare(`
    INSERT OR IGNORE INTO marketing_rules_showcase (id, title, description, sample_tag, icon_name, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const rulesShow: Array<[string, string, string, string, string, number]> = [
    ['rule-who', 'WHO', 'Bind spend to KYC-verified employee IDs or GST-verified vendor wallets.', 'KYC-verified personnel', 'UserCheck', 0],
    ['rule-where', 'WHERE', 'Restrict by Merchant Category Code (MCC), merchant allowlist, or city geofence.', 'MCC & geofence rules', 'MapPin', 1],
    ['rule-when', 'WHEN', 'Enforce start/end timestamps with automatic unspent e₹ sweep back to Treasury.', 'Time-bound expiry sweep', 'CalendarClock', 2],
    ['rule-trigger', 'TRIGGER', 'Release funds only after verified milestones, GST invoices, or Goods Receipt Notes (GRN).', 'GRN + GST match', 'Zap', 3],
  ];
  for (const rs of rulesShow) insertRuleShow.run(...rs);

  const insertWf = db.prepare(`
    INSERT OR IGNORE INTO marketing_workflows (id, title, subtitle, steps_json, summary, icon_name, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const wfs: Array<[string, string, string, string[], string, string, number]> = [
    [
      'wf-employee',
      'Employee Travel & Expense',
      'Purpose-bound employee sub-wallet allocations',
      ['Org Admin Sets Policy', 'Finance Approves & Tags e₹', 'QR Scan Checked (4 Rules)', 'Receipt & Auto-Refund'],
      'Authorised employees scan a merchant QR; approved MCCs settle instantly while blocked categories decline with a deterministic reason code. Unspent e₹ returns to treasury on expiry.',
      'UserCheck',
      0,
    ],
    [
      'wf-escrow',
      'Vendor Milestone Escrow',
      'Trigger-locked milestone disbursements',
      ['Lock e₹ in Escrow', 'Vendor Uploads GRN + GST Invoice', 'Finance Verifies Trigger', 'Instant e₹ Release'],
      'Vendors cannot self-release escrow. Disputes freeze milestone payouts until resolved by Finance and recorded in the audit log.',
      'GitBranch',
      1,
    ],
  ];
  for (const w of wfs) {
    insertWf.run(w[0], w[1], w[2], JSON.stringify(w[3]), w[4], w[5], w[6]);
  }

  const insertHl = db.prepare(`
    INSERT OR IGNORE INTO marketing_highlights (id, section, role_label, title, description, icon_name, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const highlights: Array<[string, string, string, string, string, string, number]> = [
    ['hl-rw-1', 'role_workflow', 'Org Admin & Finance', 'Set spend policy', 'Define WHO, WHERE, WHEN & TRIGGER rules for each purpose-bound e₹ allocation.', 'FileCheck2', 0],
    ['hl-rw-2', 'role_workflow', 'Org Admin & Finance', 'Approve & fund e₹', 'Approve requests and tag e₹ from treasury to the right employee or vendor.', 'CheckCircle2', 1],
    ['hl-rw-3', 'role_workflow', 'Employee', 'Pay within rules', 'Scan a merchant QR — the 4-rule check authorizes or declines instantly.', 'UserCheck', 2],
    ['hl-rw-4', 'role_workflow', 'Employee', 'Upload receipt & auto-refund', 'Submit proof of spend; unspent e₹ sweeps back to treasury on expiry.', 'CalendarClock', 3],
    ['hl-comp-1', 'compliance', '', 'Hash-Chained Audit Log', 'Every policy, allocation, and release links to prevHash for tamper verification.', 'ShieldCheck', 0],
    ['hl-comp-2', 'compliance', '', 'Double-Entry Ledger', 'Balanced Dr/Cr journal vouchers generated automatically with GST input credit lines.', 'FileCheck2', 1],
    ['hl-comp-3', 'compliance', '', 'Immutable Audit Trail', 'Every policy change is versioned with a tamper-evident hash.', 'Lock', 2],
    ['hl-ctrl-1', 'built_in_controls', '', 'Deterministic Rule Engine', 'Budget rules are evaluated at settlement with no manual override.', 'ShieldCheck', 0],
    ['hl-ctrl-2', 'built_in_controls', '', 'Idempotent settlement', 'Retries cannot double-spend an allocation or release an escrow twice.', 'Lock', 1],
    ['hl-ctrl-3', 'built_in_controls', '', 'Automatic refunds', 'Unspent e₹ sweeps back to Master Treasury on allocation expiry.', 'CheckCircle2', 2],
  ];
  for (const h of highlights) insertHl.run(...h);

  const insertCopy = db.prepare('INSERT OR IGNORE INTO marketing_copy (key, value) VALUES (?, ?)');
  const copies: Array<[string, string]> = [
    ['heroEyebrow', 'Purpose-Bound Digital Rupee (e₹) Control'],
    ['heroHeadlinePrefix', 'Release Digital Rupee funds'],
    ['heroHeadlineHighlight', 'only'],
    ['heroHeadlineSuffix', 'for their intended purpose.'],
    ['heroSubheadline', 'Tag corporate treasury e₹ with four deterministic rules—WHO, WHERE, WHEN, and TRIGGER. Unspent allocations automatically sweep back to treasury on expiry.'],
    ['footerCtaTitle', 'Ready to test programmable e₹?'],
    ['footerCtaSubtitle', 'Sign in or launch a workspace backed by SQLite persistence.'],
    ['sandboxSummaryTitle', 'Every plan includes the full workspace sandbox'],
    ['sandboxSummaryBody', 'Role-based workspaces, deterministic rule engine, double-entry ledger, and ERP connectors backed by SQLite.'],
    ['authSubtitle', 'Database-verified multi-tenant e₹ access control'],
  ];
  for (const [k, v] of copies) insertCopy.run(k, v);
}

export function seedDatabase(db: Database.Database, options: { forceReset?: boolean } = {}): void {
  const existing = db.prepare('SELECT COUNT(*) AS count FROM orgs').get() as { count: number };
  if (existing.count > 0 && !options.forceReset) {
    seedReferenceData(db);
    return;
  }

  const runSeed = db.transaction(() => {
    if (options.forceReset) {
      clearAllTables(db);
    }

    const now = new Date().toISOString();
    const defaultPasswordHash = hashPassword('Demo@1234');

    const insertPlan = db.prepare(`
      INSERT INTO plans (id, name, monthly_price_inr, annual_price_inr, max_users, per_txn_fee_inr, features_json)
      VALUES (@id, @name, @monthlyPriceInr, @annualPriceInr, @maxUsers, @perTxnFeeInr, @featuresJson)
    `);
    for (const p of SEED_PLANS) {
      insertPlan.run({ ...p, featuresJson: JSON.stringify(p.features) });
    }

    const orgs: Organisation[] = [
      {
        id: 'org-acme',
        name: 'Acme Industries Pvt Ltd',
        industry: 'Manufacturing & Enterprise Services',
        gstin: '27AABCA9482K1Z5',
        city: 'Mumbai',
        planId: 'plan-growth',
        activeUsers: 48,
        seatLimit: 150,
        mrrInr: 2000,
        status: 'active',
      },
      {
        id: 'org-bharat',
        name: 'Bharat Logistics Grid Ltd',
        industry: 'Supply Chain & Fleet',
        gstin: '29AABCB4410M1Z9',
        city: 'Bengaluru',
        planId: 'plan-enterprise',
        activeUsers: 210,
        seatLimit: 1000,
        mrrInr: 4500,
        status: 'active',
      },
      {
        id: 'org-zenith',
        name: 'Zenith Retail Tech',
        industry: 'Retail Commerce',
        gstin: '07AABCZ1129P1Z2',
        city: 'Delhi NCR',
        planId: 'plan-starter',
        activeUsers: 18,
        seatLimit: 25,
        mrrInr: 500,
        status: 'active',
      },
    ];
    const insertOrg = db.prepare(`
      INSERT INTO orgs (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
      VALUES (@id, @name, @industry, @gstin, @city, @planId, @activeUsers, @seatLimit, @mrrInr, @status)
    `);
    for (const o of orgs) insertOrg.run(o);

    const users: User[] = [
      {
        id: 'U-001',
        orgId: 'org-acme',
        name: 'Aarav Sen',
        email: 'aarav@rupeevault.in',
        role: 'super_admin',
        department: 'Platform Governance',
        kycStatus: 'verified',
        status: 'active',
        avatarInitials: 'AS',
        twoFactorEnabled: true,
        lastActiveAt: now,
      },
      {
        id: 'U-101',
        orgId: 'org-acme',
        name: 'Meera Deshmukh',
        email: 'meera.admin@acmeindustries.in',
        role: 'org_admin',
        department: 'Corporate Controls',
        kycStatus: 'verified',
        status: 'active',
        avatarInitials: 'MD',
        twoFactorEnabled: true,
        lastActiveAt: now,
      },
      {
        id: 'U-102',
        orgId: 'org-acme',
        name: 'Rajesh Kulkarni',
        email: 'rajesh.cfo@acmeindustries.in',
        role: 'finance',
        department: 'Treasury & Finance',
        kycStatus: 'verified',
        status: 'active',
        avatarInitials: 'RK',
        twoFactorEnabled: true,
        lastActiveAt: now,
      },
      {
        id: 'E-102',
        orgId: 'org-acme',
        name: 'Vikram Mehta',
        email: 'vikram.sales@acmeindustries.in',
        role: 'employee',
        department: 'Enterprise Sales',
        kycStatus: 'verified',
        status: 'active',
        avatarInitials: 'VM',
        twoFactorEnabled: true,
        lastActiveAt: now,
      },
      {
        id: 'V-101',
        orgId: 'org-acme',
        name: 'Priya Nair',
        email: 'billing@cloudscalesys.in',
        role: 'vendor',
        department: 'Vendor Partner',
        kycStatus: 'verified',
        status: 'active',
        avatarInitials: 'PN',
        twoFactorEnabled: true,
        lastActiveAt: now,
        vendorId: 'ven-01',
      },
      {
        id: 'E-105',
        orgId: 'org-acme',
        name: 'Ananya Iyer',
        email: 'ananya.ops@acmeindustries.in',
        role: 'employee',
        department: 'Field Operations',
        kycStatus: 'verified',
        status: 'active',
        avatarInitials: 'AI',
        twoFactorEnabled: false,
        lastActiveAt: now,
      },
    ];
    const insertUser = db.prepare(`
      INSERT INTO users (id, org_id, name, email, role, department, kyc_status, status, avatar_initials, two_factor_enabled, last_active_at, vendor_id, password_hash)
      VALUES (@id, @orgId, @name, @email, @role, @department, @kycStatus, @status, @avatarInitials, @twoFactorEnabled, @lastActiveAt, @vendorId, @passwordHash)
    `);
    for (const u of users) {
      insertUser.run({
        ...u,
        twoFactorEnabled: u.twoFactorEnabled ? 1 : 0,
        vendorId: u.vendorId ?? null,
        passwordHash: defaultPasswordHash,
      });
    }

    const platformInvoices: PlatformInvoice[] = [
      { id: 'pinv-01', orgId: 'org-acme', orgName: 'Acme Industries Pvt Ltd', planName: 'Growth', period: 'Nov 2026', amountInr: 2000, gstInr: 360, status: 'paid' },
      { id: 'pinv-02', orgId: 'org-bharat', orgName: 'Bharat Logistics Grid Ltd', planName: 'Enterprise', period: 'Nov 2026', amountInr: 4500, gstInr: 810, status: 'paid' },
      { id: 'pinv-03', orgId: 'org-zenith', orgName: 'Zenith Retail Tech', planName: 'Starter', period: 'Dec 2026', amountInr: 500, gstInr: 90, status: 'pending' },
    ];
    const insertPinv = db.prepare(`
      INSERT INTO platform_invoices (id, org_id, org_name, plan_name, period, amount_inr, gst_inr, status)
      VALUES (@id, @orgId, @orgName, @planName, @period, @amountInr, @gstInr, @status)
    `);
    for (const inv of platformInvoices) insertPinv.run(inv);

    const wallets: Wallet[] = [
      { id: 'wal-treasury', orgId: 'org-acme', ownerType: 'treasury', ownerId: 'org-acme', ownerName: 'Acme Master e₹ Treasury', rail: 'e₹-W', balanceInr: 2450000, frozen: false, externalRef: 'HDFC-CBDC-W-9901' },
      { id: 'wal-treasury-bharat', orgId: 'org-bharat', ownerType: 'treasury', ownerId: 'org-bharat', ownerName: 'Bharat Logistics Master e₹ Treasury', rail: 'e₹-W', balanceInr: 0, frozen: false, externalRef: 'ICICI-CBDC-W-BHARAT' },
      { id: 'wal-treasury-zenith', orgId: 'org-zenith', ownerType: 'treasury', ownerId: 'org-zenith', ownerName: 'Zenith Retail Master e₹ Treasury', rail: 'e₹-W', balanceInr: 0, frozen: false, externalRef: 'AXIS-CBDC-W-ZENITH' },
      { id: 'wal-e102', orgId: 'org-acme', ownerType: 'employee', ownerId: 'E-102', ownerName: 'Vikram Mehta (E-102)', rail: 'e₹-R', balanceInr: 11250, frozen: false, externalRef: 'SBI-CBDC-R-1024' },
      { id: 'wal-e105', orgId: 'org-acme', ownerType: 'employee', ownerId: 'E-105', ownerName: 'Ananya Iyer (E-105)', rail: 'e₹-R', balanceInr: 10000, frozen: false, externalRef: 'ICICI-CBDC-R-1059' },
      { id: 'wal-escrow', orgId: 'org-acme', ownerType: 'escrow', ownerId: 'org-acme', ownerName: 'Acme Milestone Escrow Vault', rail: 'e₹-W', balanceInr: 250000, frozen: false, externalRef: 'AXIS-CBDC-ESC-7712' },
      { id: 'wal-ven01', orgId: 'org-acme', ownerType: 'vendor', ownerId: 'ven-01', ownerName: 'CloudScale Systems Pvt Ltd', rail: 'e₹-R', balanceInr: 150000, frozen: false, externalRef: 'KOTAK-CBDC-V-3310' },
    ];
    const walletTypeMap: Record<Wallet['ownerType'], string> = {
      treasury: 'ORG_POOL',
      employee: 'EMPLOYEE_SUB',
      vendor: 'VENDOR_ESCROW',
      escrow: 'ESCROW_POOL',
    };
    const insertWallet = db.prepare(`
      INSERT INTO wallets (
        id, org_id, owner_type, owner_id, owner_name, rail,
        balance_inr, balance_paise, wallet_type, parent_wallet_id, token_rail, rules_json, created_at,
        frozen, external_ref
      )
      VALUES (
        @id, @orgId, @ownerType, @ownerId, @ownerName, @rail,
        @balanceInr, @balancePaise, @walletType, NULL, @rail, '{}', @createdAt,
        @frozen, @externalRef
      )
    `);
    for (const w of wallets) {
      insertWallet.run({
        ...w,
        balancePaise: Math.round(w.balanceInr * 100),
        walletType: walletTypeMap[w.ownerType],
        createdAt: now,
        frozen: w.frozen ? 1 : 0,
      });
    }
    // Seeded demo organisations are already provisioned with Treasury wallets.
    db.prepare(`
      UPDATE orgs SET
        kyb_status = 'verified',
        kyb_pan = COALESCE(kyb_pan, 'AABCA9482K'),
        kyb_signatory_name = COALESCE(kyb_signatory_name, 'Meera Deshmukh'),
        bank_account_holder_name = COALESCE(bank_account_holder_name, name),
        bank_name = COALESCE(bank_name, 'HDFC Bank'),
        bank_account_masked = COALESCE(bank_account_masked, 'XXXX-XXXX-9901'),
        bank_ifsc = COALESCE(bank_ifsc, 'HDFC0000001'),
        kyb_verified_at = COALESCE(kyb_verified_at, ?)
      WHERE id IN ('org-acme', 'org-bharat', 'org-zenith')
    `).run(now);

    const travelRules: PolicyRules = {
      who: { userIds: ['E-102', 'E-105'], vendorIds: [], requireKyc: true },
      where: {
        allowedMccs: ['4511', '7011', '4121'],
        merchantAllowlist: ['IndiGo Airlines', 'Taj Lands End', 'Uber India Business'],
        allowedLocations: ['Pan-India'],
      },
      when: { startDate: addDaysIso(-10), endDate: addDaysIso(20), preset: '30d' },
      trigger: { type: 'none', requiresProof: true },
      onExpiry: 'refund_to_treasury',
    };
    const travelHash = computeRulesHash(travelRules, 25000);

    const opsRules: PolicyRules = {
      who: { userIds: ['E-105'], vendorIds: [], requireKyc: true },
      where: { allowedMccs: ['5999', '7372'], merchantAllowlist: [], allowedLocations: ['Mumbai', 'Bengaluru'] },
      when: { startDate: addDaysIso(-2), endDate: addDaysIso(28), preset: '30d' },
      trigger: { type: 'invoice', requiresProof: true },
      onExpiry: 'refund_to_treasury',
    };
    const opsHash = computeRulesHash(opsRules, 25000);

    const selfCreatedRules: PolicyRules = {
      who: { userIds: ['E-102'], vendorIds: [], requireKyc: true },
      where: { allowedMccs: ['4511', '7011'], merchantAllowlist: [], allowedLocations: ['Delhi NCR', 'Mumbai'] },
      when: { startDate: now, endDate: addDaysIso(7), preset: '7d' },
      trigger: { type: 'none', requiresProof: true },
      onExpiry: 'refund_to_treasury',
    };
    const selfHash = computeRulesHash(selfCreatedRules, 12000);

    const policies: Policy[] = [
      {
        id: 'pol-travel-q4',
        orgId: 'org-acme',
        name: 'Q4 Domestic Client Travel (e₹)',
        description: 'Flights, hotels, and cabs for enterprise field sales with automatic 30-day treasury sweep.',
        budgetInr: 25000,
        spentInr: 3750,
        status: 'active',
        suspended: false,
        suspendedAt: null,
        rules: travelRules,
        rulesHash: travelHash,
        version: 1,
        versions: [
          {
            version: 1,
            budgetInr: 25000,
            rulesHash: travelHash,
            summary: 'Initial Q4 travel guardrail (MCC 4511/7011/4121, Pan-India).',
            changedBy: 'Meera Deshmukh',
            changedAt: addDaysIso(-10),
          },
        ],
        createdBy: 'U-101',
        createdByName: 'Meera Deshmukh',
        approvalHistory: [
          { id: 'ah-1', actorId: 'U-101', actorName: 'Meera Deshmukh', actorRole: 'org_admin', action: 'created', comment: 'Created Q4 sales travel policy.', timestamp: addDaysIso(-10) },
        ],
        createdAt: addDaysIso(-10),
        updatedAt: addDaysIso(-10),
      },
      {
        id: 'pol-ops-supplies',
        orgId: 'org-acme',
        name: 'Regional Office Supplies & Cloud',
        description: 'Controlled procurement for Bengaluru & Mumbai branch ops.',
        budgetInr: 25000,
        spentInr: 0,
        status: 'active',
        suspended: false,
        suspendedAt: null,
        rules: opsRules,
        rulesHash: opsHash,
        version: 1,
        versions: [
          { version: 1, budgetInr: 25000, rulesHash: opsHash, summary: 'Branch supplies policy created.', changedBy: 'Meera Deshmukh', changedAt: addDaysIso(-1) },
        ],
        createdBy: 'U-101',
        createdByName: 'Meera Deshmukh',
        approvalHistory: [
          { id: 'ah-3', actorId: 'U-101', actorName: 'Meera Deshmukh', actorRole: 'org_admin', action: 'created', comment: 'Policy created.', timestamp: addDaysIso(-1) },
        ],
        createdAt: addDaysIso(-1),
        updatedAt: addDaysIso(-1),
      },
      {
        id: 'pol-finance-self',
        orgId: 'org-acme',
        name: 'Audit Summit Rapid Travel',
        description: 'Rapid travel budget policy for enterprise audit coordination.',
        budgetInr: 12000,
        spentInr: 0,
        status: 'active',
        suspended: false,
        suspendedAt: null,
        rules: selfCreatedRules,
        rulesHash: selfHash,
        version: 1,
        versions: [
          { version: 1, budgetInr: 12000, rulesHash: selfHash, summary: 'Created by Rajesh Kulkarni.', changedBy: 'Rajesh Kulkarni', changedAt: now },
        ],
        createdBy: 'U-102',
        createdByName: 'Rajesh Kulkarni',
        approvalHistory: [
          { id: 'ah-4', actorId: 'U-102', actorName: 'Rajesh Kulkarni', actorRole: 'finance', action: 'created', comment: 'Policy created.', timestamp: now },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ];

    const insertPolicy = db.prepare(`
      INSERT INTO policies (id, org_id, name, description, budget_inr, spent_inr, status, suspended, suspended_at, rules_json, rules_hash, version, created_by, created_by_name, created_at, updated_at)
      VALUES (@id, @orgId, @name, @description, @budgetInr, @spentInr, @status, @suspended, @suspendedAt, @rulesJson, @rulesHash, @version, @createdBy, @createdByName, @createdAt, @updatedAt)
    `);
    const insertPolicyVersion = db.prepare(`
      INSERT INTO policy_versions (policy_id, version, budget_inr, rules_hash, summary, changed_by, changed_at)
      VALUES (@policyId, @version, @budgetInr, @rulesHash, @summary, @changedBy, @changedAt)
    `);
    const insertApproval = db.prepare(`
      INSERT INTO policy_approval_events (id, policy_id, actor_id, actor_name, actor_role, action, comment, timestamp)
      VALUES (@id, @policyId, @actorId, @actorName, @actorRole, @action, @comment, @timestamp)
    `);
    for (const p of policies) {
      insertPolicy.run({
        ...p,
        suspended: p.suspended ? 1 : 0,
        suspendedAt: p.suspendedAt ?? null,
        rulesJson: JSON.stringify(p.rules),
      });
      for (const v of p.versions) {
        insertPolicyVersion.run({ policyId: p.id, ...v });
      }
      for (const ah of p.approvalHistory) {
        insertApproval.run({ policyId: p.id, ...ah, comment: ah.comment ?? null });
      }
    }

    const allocations: Allocation[] = [
      { id: 'alloc-e102-q4', orgId: 'org-acme', policyId: 'pol-travel-q4', policyName: 'Q4 Domestic Client Travel (e₹)', walletId: 'wal-e102', treasuryWalletId: 'wal-treasury', assigneeId: 'E-102', assigneeName: 'Vikram Mehta', amountInr: 15000, spentInr: 3750, reservedInr: 0, refundedInr: 0, remainingInr: 11250, expiresAt: addDaysIso(20), autoRefundScheduled: true, rulesHash: travelHash, status: 'active', refundStatus: 'PENDING' },
      { id: 'alloc-e105-q4', orgId: 'org-acme', policyId: 'pol-travel-q4', policyName: 'Q4 Domestic Client Travel (e₹)', walletId: 'wal-e105', treasuryWalletId: 'wal-treasury', assigneeId: 'E-105', assigneeName: 'Ananya Iyer', amountInr: 10000, remainingInr: 10000, spentInr: 0, reservedInr: 0, refundedInr: 0, expiresAt: addDaysIso(5), autoRefundScheduled: true, rulesHash: travelHash, status: 'active', refundStatus: 'PENDING' },
    ];
    const insertAlloc = db.prepare(`
      INSERT INTO allocations (
        id, org_id, policy_id, policy_name, wallet_id, treasury_wallet_id, assignee_id, assignee_name,
        amount_inr, spent_inr, reserved_inr, refunded_inr, remaining_inr, expires_at,
        auto_refund_scheduled, rules_hash, status, refund_status, created_at, updated_at
      )
      VALUES (
        @id, @orgId, @policyId, @policyName, @walletId, @treasuryWalletId, @assigneeId, @assigneeName,
        @amountInr, @spentInr, @reservedInr, @refundedInr, @remainingInr, @expiresAt,
        @autoRefundScheduled, @rulesHash, @status, @refundStatus, @createdAt, @updatedAt
      )
    `);
    for (const a of allocations) {
      insertAlloc.run({
        ...a,
        autoRefundScheduled: a.autoRefundScheduled ? 1 : 0,
        createdAt: addDaysIso(-10),
        updatedAt: addDaysIso(-1),
      });
    }

    const bills: CompanyBill[] = [
      { id: 'bill-01', orgId: 'org-acme', category: 'electricity', payeeName: 'Tata Power Commercial', invoiceNo: 'TP-2026-8841', dueDate: addDaysIso(7), amountInr: 42000, gstInr: 0, recurring: true, frequency: 'monthly', status: 'pending' },
      { id: 'bill-02', orgId: 'org-acme', category: 'cloud', payeeName: 'Amazon Web Services India', invoiceNo: 'AWS-IN-2026-412', dueDate: addDaysIso(12), amountInr: 68000, gstInr: 12240, recurring: true, frequency: 'monthly', status: 'scheduled' },
      { id: 'bill-03', orgId: 'org-acme', category: 'rent', payeeName: 'BKC Prestige Towers LLP', invoiceNo: 'RENT-DEC-2026', dueDate: addDaysIso(-2), amountInr: 185000, gstInr: 33300, recurring: true, frequency: 'monthly', status: 'paid', paidAt: addDaysIso(-3) },
      { id: 'bill-04', orgId: 'org-acme', category: 'internet', payeeName: 'JioFiber Enterprise Lease', invoiceNo: 'JIO-ENT-7731', dueDate: addDaysIso(4), amountInr: 14500, gstInr: 2610, recurring: true, frequency: 'monthly', status: 'pending' },
    ];
    const insertBill = db.prepare(`
      INSERT INTO bills (id, org_id, category, payee_name, invoice_no, due_date, amount_inr, gst_inr, recurring, frequency, status, paid_at)
      VALUES (@id, @orgId, @category, @payeeName, @invoiceNo, @dueDate, @amountInr, @gstInr, @recurring, @frequency, @status, @paidAt)
    `);
    for (const b of bills) {
      insertBill.run({ ...b, recurring: b.recurring ? 1 : 0, frequency: b.frequency ?? null, paidAt: b.paidAt ?? null });
    }

    const vendors: Vendor[] = [
      { id: 'ven-01', orgId: 'org-acme', name: 'CloudScale Systems Pvt Ltd', gstin: '27AAACC8123F1Z8', pan: 'AAACC8123F', bankAccount: 'XXXX-XXXX-4419', ifsc: 'KKBK0000958', kycStatus: 'verified', totalReceivedInr: 150000 },
      { id: 'ven-02', orgId: 'org-acme', name: 'Kaveri Infra & Hardware LLP', gstin: '29AABFK9021D1Z3', pan: 'AABFK9021D', bankAccount: 'XXXX-XXXX-7782', ifsc: 'HDFC0001204', kycStatus: 'verified', totalReceivedInr: 75000 },
      { id: 'ven-03', orgId: 'org-acme', name: 'Apex Security Audits', gstin: '07AAACA5512R1Z1', pan: 'AAACA5512R', bankAccount: 'XXXX-XXXX-1190', ifsc: 'ICIC0000042', kycStatus: 'pending', totalReceivedInr: 0 },
    ];
    const insertVendor = db.prepare(`
      INSERT INTO vendors (id, org_id, name, gstin, pan, bank_account, ifsc, kyc_status, total_received_inr)
      VALUES (@id, @orgId, @name, @gstin, @pan, @bankAccount, @ifsc, @kycStatus, @totalReceivedInr)
    `);
    for (const v of vendors) insertVendor.run(v);

    const escrows: Escrow[] = [
      {
        id: 'esc-01',
        orgId: 'org-acme',
        title: 'ERP Cloud Migration & Telemetry Rollout',
        vendorId: 'ven-01',
        vendorName: 'CloudScale Systems Pvt Ltd',
        totalAmountInr: 400000,
        releasedAmountInr: 150000,
        lockedAmountInr: 250000,
        expiryDate: addDaysIso(45),
        status: 'partially_released',
        milestones: [
          { id: 'ms-01', title: 'Phase 1: Core Infrastructure Setup', amountInr: 150000, gstInr: 27000, dueDate: addDaysIso(-15), status: 'released', invoiceNumber: 'INV-2026-440', grnFileName: 'GRN-PHASE1-SIGNED.pdf', submittedAt: addDaysIso(-16), releasedAt: addDaysIso(-14) },
          { id: 'ms-02', title: 'Phase 2: Sandbox Ledger Connector', amountInr: 125000, gstInr: 22500, dueDate: addDaysIso(10), status: 'submitted', invoiceNumber: 'INV-2026-512', grnFileName: 'GRN-PHASE2-SIGNED.pdf', submittedAt: addDaysIso(-1) },
          { id: 'ms-03', title: 'Phase 3: Production Cutover & UAT', amountInr: 125000, gstInr: 22500, dueDate: addDaysIso(30), status: 'pending' },
        ],
        disputes: [
          {
            id: 'disp-01',
            reason: 'Phase 2 GST HSN Code mismatch on draft invoice',
            status: 'open',
            messages: [
              { sender: 'Rajesh Kulkarni', role: 'finance', text: 'Please confirm SAC 998314 on INV-2026-512 before milestone verification.', timestamp: addDaysIso(-1) },
            ],
          },
        ],
      },
    ];
    const insertEscrow = db.prepare(`
      INSERT INTO escrows (id, org_id, title, vendor_id, vendor_name, total_amount_inr, released_amount_inr, locked_amount_inr, expiry_date, status)
      VALUES (@id, @orgId, @title, @vendorId, @vendorName, @totalAmountInr, @releasedAmountInr, @lockedAmountInr, @expiryDate, @status)
    `);
    const insertMs = db.prepare(`
      INSERT INTO escrow_milestones (id, escrow_id, sort_order, title, amount_inr, gst_inr, due_date, status, invoice_number, grn_file_name, submitted_at, released_at)
      VALUES (@id, @escrowId, @sortOrder, @title, @amountInr, @gstInr, @dueDate, @status, @invoiceNumber, @grnFileName, @submittedAt, @releasedAt)
    `);
    const insertDispute = db.prepare(`
      INSERT INTO escrow_disputes (id, escrow_id, reason, status)
      VALUES (@id, @escrowId, @reason, @status)
    `);
    const insertDisputeMsg = db.prepare(`
      INSERT INTO escrow_dispute_messages (dispute_id, sender, role, text, timestamp)
      VALUES (@disputeId, @sender, @role, @text, @timestamp)
    `);
    for (const e of escrows) {
      insertEscrow.run(e);
      e.milestones.forEach((m, idx) => {
        insertMs.run({
          escrowId: e.id,
          sortOrder: idx,
          ...m,
          invoiceNumber: m.invoiceNumber ?? null,
          grnFileName: m.grnFileName ?? null,
          submittedAt: m.submittedAt ?? null,
          releasedAt: m.releasedAt ?? null,
        });
      });
      for (const d of e.disputes) {
        insertDispute.run({ escrowId: e.id, id: d.id, reason: d.reason, status: d.status });
        for (const msg of d.messages) {
          insertDisputeMsg.run({ disputeId: d.id, ...msg });
        }
      }
    }

    const transactions: Transaction[] = [
      {
        id: 'txn-01', orgId: 'org-acme', voucherNo: 'RV-2026-0001', type: 'spend', actorId: 'E-102', actorName: 'Vikram Mehta', allocationId: 'alloc-e102-q4', counterpartyName: 'Uber India Business', mcc: '4121', mccLabel: 'Taxicabs & Limousines', location: 'Mumbai', amountInr: 750, gstInr: 38, decision: 'passed', reasonCode: 'NONE', reasonExplanation: 'All 4 programmable rules passed.',
        ruleResults: [
          { rule: 'WHO', passed: true, detail: 'Vikram Mehta (E-102) • KYC verified' },
          { rule: 'WHERE', passed: true, detail: 'Uber India Business • MCC 4121 • Mumbai' },
          { rule: 'WHEN', passed: true, detail: 'Within 30-day Q4 travel window' },
          { rule: 'TRIGGER', passed: true, detail: '₹750 within ₹15,000 limit' },
        ],
        erpSyncStatus: 'synced', idempotencyKey: 'idem-seed-0001', timestamp: addDaysIso(-4),
        ledgerLines: [
          { id: 'll-1', accountCode: '5101', accountName: 'Travel & Conveyance Expense', debitInr: 712, creditInr: 0 },
          { id: 'll-2', accountCode: '1405', accountName: 'Input CGST/SGST Credit', debitInr: 38, creditInr: 0 },
          { id: 'll-3', accountCode: '1102', accountName: 'Employee Tagged e₹ Wallet', debitInr: 0, creditInr: 750 },
        ],
        proofUploaded: true, proofFileName: 'uber-trip-8841.pdf',
      },
      {
        id: 'txn-02', orgId: 'org-acme', voucherNo: 'RV-2026-0002', type: 'spend', actorId: 'E-102', actorName: 'Vikram Mehta', allocationId: 'alloc-e102-q4', counterpartyName: 'IndiGo Airlines', mcc: '4511', mccLabel: 'Airlines & Air Carriers', location: 'Mumbai', amountInr: 3000, gstInr: 150, decision: 'passed', reasonCode: 'NONE', reasonExplanation: 'Authorized & settled ₹3,000 e₹ at IndiGo Airlines.',
        ruleResults: [
          { rule: 'WHO', passed: true, detail: 'Vikram Mehta (E-102) • KYC verified' },
          { rule: 'WHERE', passed: true, detail: 'IndiGo Airlines • MCC 4511 • Mumbai' },
          { rule: 'WHEN', passed: true, detail: 'Within 30-day Q4 travel window' },
          { rule: 'TRIGGER', passed: true, detail: '₹3,000 within ₹14,250 remaining' },
        ],
        erpSyncStatus: 'synced', idempotencyKey: 'idem-seed-0002', timestamp: addDaysIso(-3),
        ledgerLines: [
          { id: 'll-4', accountCode: '5101', accountName: 'Travel & Conveyance Expense', debitInr: 2850, creditInr: 0 },
          { id: 'll-5', accountCode: '1405', accountName: 'Input CGST/SGST Credit', debitInr: 150, creditInr: 0 },
          { id: 'll-6', accountCode: '1102', accountName: 'Employee Tagged e₹ Wallet', debitInr: 0, creditInr: 3000 },
        ],
        proofUploaded: false,
      },
      {
        id: 'txn-03', orgId: 'org-acme', voucherNo: 'RV-2026-0003', type: 'spend', actorId: 'E-102', actorName: 'Vikram Mehta', allocationId: 'alloc-e102-q4', counterpartyName: 'Bombay Canteen', mcc: '5812', mccLabel: 'Restaurants & Dining', location: 'Mumbai', amountInr: 1950, gstInr: 0, decision: 'declined', reasonCode: 'WHERE_MCC_BLOCKED', reasonExplanation: 'MCC 5812 at Bombay Canteen is blocked by policy (allowed: 4511, 7011, 4121).', failedRule: 'WHERE',
        ruleResults: [
          { rule: 'WHO', passed: true, detail: 'Vikram Mehta (E-102) • KYC verified' },
          { rule: 'WHERE', passed: false, detail: 'MCC 5812 (Dining) blocked — only 4511, 7011, 4121 allowed' },
          { rule: 'WHEN', passed: true, detail: 'Within 30-day Q4 travel window' },
          { rule: 'TRIGGER', passed: true, detail: 'Within remaining balance' },
        ],
        erpSyncStatus: 'synced', idempotencyKey: 'idem-seed-0003', timestamp: addDaysIso(-2), ledgerLines: [],
      },
      {
        id: 'txn-04', orgId: 'org-acme', voucherNo: 'RV-2026-0004', type: 'escrow_release', actorId: 'U-102', actorName: 'Rajesh Kulkarni', counterpartyName: 'CloudScale Systems Pvt Ltd', mcc: '7372', mccLabel: 'Cloud & SaaS Services', location: 'Mumbai', amountInr: 150000, gstInr: 27000, decision: 'passed', reasonCode: 'NONE', reasonExplanation: 'Milestone 1 GRN & GST invoice verified; e₹ released from Escrow Vault.',
        ruleResults: [
          { rule: 'WHO', passed: true, detail: 'CloudScale Systems • GSTIN Verified' },
          { rule: 'WHERE', passed: true, detail: 'Vendor Escrow Settlement Rail' },
          { rule: 'WHEN', passed: true, detail: 'Within contract validity' },
          { rule: 'TRIGGER', passed: true, detail: 'GRN-PHASE1-SIGNED.pdf verified by Finance' },
        ],
        erpSyncStatus: 'synced', idempotencyKey: 'idem-seed-0004', timestamp: addDaysIso(-14),
        ledgerLines: [
          { id: 'll-7', accountCode: '5204', accountName: 'IT & Cloud Infrastructure', debitInr: 123000, creditInr: 0 },
          { id: 'll-8', accountCode: '1405', accountName: 'Input CGST/SGST Credit', debitInr: 27000, creditInr: 0 },
          { id: 'll-9', accountCode: '1103', accountName: 'Escrow Locked e₹ Vault', debitInr: 0, creditInr: 150000 },
        ],
      },
      {
        id: 'txn-05', orgId: 'org-acme', voucherNo: 'RV-2026-0005', type: 'clawback', actorId: 'U-102', actorName: 'System Auto-Sweep', counterpartyName: 'Acme Master e₹ Treasury', mcc: '0000', mccLabel: 'Treasury Sweep', location: 'Mumbai', amountInr: 4200, gstInr: 0, decision: 'refunded', reasonCode: 'WHEN_EXPIRED', reasonExplanation: 'Unspent allocation swept back to Master Treasury on expiry.',
        ruleResults: [
          { rule: 'WHO', passed: true, detail: 'System Treasury Sweep' },
          { rule: 'WHERE', passed: true, detail: 'Internal Master Treasury Rail' },
          { rule: 'WHEN', passed: true, detail: 'Expiry trigger reached' },
          { rule: 'TRIGGER', passed: true, detail: 'onExpiry: refund_to_treasury executed' },
        ],
        erpSyncStatus: 'synced', idempotencyKey: 'idem-seed-0005', timestamp: addDaysIso(-6),
        ledgerLines: [
          { id: 'll-11', accountCode: '1101', accountName: 'Master e₹ Wholesale Treasury (e₹-W)', debitInr: 4200, creditInr: 0 },
          { id: 'll-12', accountCode: '1102', accountName: 'Employee Tagged e₹ Wallet', debitInr: 0, creditInr: 4200 },
        ],
      },
    ];

    const insertTxn = db.prepare(`
      INSERT INTO transactions (id, org_id, voucher_no, type, actor_id, actor_name, allocation_id, counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr, decision, reason_code, reason_explanation, failed_rule, rule_results_json, erp_sync_status, idempotency_key, timestamp, proof_uploaded, proof_file_name, proof_notes)
      VALUES (@id, @orgId, @voucherNo, @type, @actorId, @actorName, @allocationId, @counterpartyName, @mcc, @mccLabel, @location, @amountInr, @gstInr, @decision, @reasonCode, @reasonExplanation, @failedRule, @ruleResultsJson, @erpSyncStatus, @idempotencyKey, @timestamp, @proofUploaded, @proofFileName, @proofNotes)
    `);
    const insertLedgerLine = db.prepare(`
      INSERT INTO transaction_ledger_lines (id, transaction_id, account_code, account_name, debit_inr, credit_inr)
      VALUES (@id, @transactionId, @accountCode, @accountName, @debitInr, @creditInr)
    `);
    // Insert oldest first so newest have higher seq, or reverse order so ORDER BY seq DESC matches array order
    for (const t of [...transactions].reverse()) {
      insertTxn.run({
        ...t,
        allocationId: t.allocationId ?? null,
        failedRule: t.failedRule ?? null,
        ruleResultsJson: JSON.stringify(t.ruleResults),
        proofUploaded: t.proofUploaded ? 1 : 0,
        proofFileName: t.proofFileName ?? null,
        proofNotes: t.proofNotes ?? null,
      });
      for (const l of t.ledgerLines) {
        insertLedgerLine.run({ transactionId: t.id, ...l });
      }
    }

    const accounts: AccountBalance[] = [
      { code: '1101', name: 'Master e₹ Wholesale Treasury (e₹-W)', type: 'Asset', debitTotalInr: 2800000, creditTotalInr: 350000 },
      { code: '1102', name: 'Employee Tagged e₹ Wallets (e₹-R)', type: 'Asset', debitTotalInr: 25000, creditTotalInr: 3750 },
      { code: '1103', name: 'Vendor Milestone Escrow Vault', type: 'Asset', debitTotalInr: 400000, creditTotalInr: 150000 },
      { code: '1405', name: 'Input CGST / SGST Credit Receivable', type: 'Asset', debitTotalInr: 60488, creditTotalInr: 0 },
      { code: '5101', name: 'Travel & Conveyance Expense', type: 'Expense', debitTotalInr: 3562, creditTotalInr: 0 },
      { code: '5204', name: 'Cloud & ERP Infrastructure Expense', type: 'Expense', debitTotalInr: 123000, creditTotalInr: 0 },
      { code: '3100', name: 'Corporate Treasury Capital Pool', type: 'Equity', debitTotalInr: 0, creditTotalInr: 2908300 },
    ];
    const insertAcc = db.prepare(`
      INSERT INTO accounts (code, name, type, debit_total_inr, credit_total_inr)
      VALUES (@code, @name, @type, @debitTotalInr, @creditTotalInr)
    `);
    for (const a of accounts) insertAcc.run(a);

    const reconciliation: ReconciliationItem[] = [
      { id: 'rec-01', voucherNo: 'RV-2026-0001', description: 'Uber India Business • E-102', source: 'TallyPrime', ledgerAmountInr: 750, erpBankAmountInr: 750, status: 'matched' },
      { id: 'rec-02', voucherNo: 'RV-2026-0002', description: 'IndiGo Airlines • E-102', source: 'Zoho Books', ledgerAmountInr: 3000, erpBankAmountInr: 3000, status: 'matched' },
      { id: 'rec-03', voucherNo: 'RV-2026-0004', description: 'CloudScale Milestone 1 Release', source: 'RBI e₹ Sandbox', ledgerAmountInr: 150000, erpBankAmountInr: null, status: 'unmatched' },
    ];
    const insertRec = db.prepare(`
      INSERT INTO reconciliation (id, voucher_no, description, source, ledger_amount_inr, erp_bank_amount_inr, status)
      VALUES (@id, @voucherNo, @description, @source, @ledgerAmountInr, @erpBankAmountInr, @status)
    `);
    for (const r of reconciliation) insertRec.run(r);

    const erpIntegrations: ErpIntegration[] = [
      { id: 'erp-tally', name: 'TallyPrime', method: 'XML / ODBC Bridge • Cost Centre Voucher Push', connected: true, endpointUrl: 'http://localhost:9000/tally-xml-bridge', fieldMappings: [{ source: 'voucherNo', target: 'VOUCHERNUMBER' }, { source: 'policyName', target: 'COSTCENTRENAME' }, { source: 'amountInr', target: 'AMOUNT' }] },
      { id: 'erp-zoho', name: 'Zoho Books', method: 'OAuth 2.0 REST Webhook', connected: true, endpointUrl: 'https://books.zoho.in/api/v3/organizations/acme', fieldMappings: [{ source: 'voucherNo', target: 'reference_number' }, { source: 'gstInr', target: 'tax_total' }, { source: 'counterpartyName', target: 'vendor_name' }] },
      { id: 'erp-sap-b1', name: 'SAP Business One', method: 'Service Layer REST API', connected: false, endpointUrl: 'https://sap-b1.acmeindustries.in:50000/b1s/v1', fieldMappings: [{ source: 'voucherNo', target: 'Ref1' }, { source: 'ledgerLines', target: 'JournalEntryLines' }] },
      { id: 'erp-sap-s4', name: 'SAP S/4HANA', method: 'OData v4 / BTP Event Mesh', connected: false, endpointUrl: 'https://s4hana.acmeindustries.in/sap/opu/odata4', fieldMappings: [{ source: 'voucherNo', target: 'AccountingDocument' }, { source: 'rulesHash', target: 'DocumentHeaderText' }] },
    ];
    const insertErp = db.prepare(`
      INSERT INTO erp_integrations (id, name, method, connected, endpoint_url, field_mappings_json)
      VALUES (@id, @name, @method, @connected, @endpointUrl, @fieldMappingsJson)
    `);
    for (const erp of erpIntegrations) {
      insertErp.run({ ...erp, connected: erp.connected ? 1 : 0, fieldMappingsJson: JSON.stringify(erp.fieldMappings) });
    }

    const erpEvents: ErpEvent[] = [
      { id: 'ee-01', system: 'TallyPrime', voucherNo: 'RV-2026-0001', eventType: 'JOURNAL_VOUCHER_SYNC', attempts: 1, status: 'success', timestamp: addDaysIso(-4) },
      { id: 'ee-02', system: 'Zoho Books', voucherNo: 'RV-2026-0002', eventType: 'EXPENSE_BILL_POST', attempts: 1, status: 'success', timestamp: addDaysIso(-3) },
      { id: 'ee-03', system: 'SAP S/4HANA', voucherNo: 'RV-2026-0004', eventType: 'ODATA_DOCUMENT_POST', attempts: 2, status: 'failed', errorMessage: 'OData endpoint timeout in sandbox — click Retry to push', timestamp: addDaysIso(-1) },
    ];
    const insertErpEv = db.prepare(`
      INSERT INTO erp_events (id, system, voucher_no, event_type, attempts, status, error_message, timestamp)
      VALUES (@id, @system, @voucherNo, @eventType, @attempts, @status, @errorMessage, @timestamp)
    `);
    for (const ev of [...erpEvents].reverse()) {
      insertErpEv.run({ ...ev, errorMessage: ev.errorMessage ?? null });
    }

    const rawAudit: Array<Omit<AuditLogEntry, 'prevHash' | 'hash'>> = [
      { id: 'aud-01', scope: 'platform', actorId: 'U-001', actorName: 'Aarav Sen', action: 'ORG_PROVISIONED', target: 'Acme Industries Pvt Ltd (Growth Plan)', timestamp: addDaysIso(-12) },
      { id: 'aud-02', scope: 'org', actorId: 'U-101', actorName: 'Meera Deshmukh', action: 'POLICY_CREATED', target: 'Q4 Domestic Client Travel (e₹)', timestamp: addDaysIso(-10) },
      { id: 'aud-03', scope: 'org', actorId: 'U-102', actorName: 'Rajesh Kulkarni', action: 'POLICY_CREATED', target: 'Q4 Domestic Client Travel (e₹)', timestamp: addDaysIso(-9) },
      { id: 'aud-04', scope: 'org', actorId: 'U-102', actorName: 'Rajesh Kulkarni', action: 'ESCROW_MILESTONE_RELEASED', target: 'CloudScale Phase 1 (₹1,50,000)', timestamp: addDaysIso(-14) },
    ];
    const insertAudit = db.prepare(`
      INSERT INTO audit_logs (id, scope, actor_id, actor_name, action, target, prev_hash, hash, timestamp)
      VALUES (@id, @scope, @actorId, @actorName, @action, @target, @prevHash, @hash, @timestamp)
    `);
    let prevHash = '0x00000000000000000000000000000000';
    for (const item of rawAudit) {
      const hash = computeAuditEntryHash({ ...item, prevHash });
      insertAudit.run({ ...item, prevHash, hash });
      prevHash = hash;
    }

    const notifications: NotificationItem[] = [
      { id: 'notif-01', title: 'Policy Activated', message: 'Meera Deshmukh created "Regional Office Supplies & Cloud" (₹25,000).', targetRoles: ['org_admin', 'finance'], read: false, timestamp: addDaysIso(-1) },
      { id: 'notif-02', title: 'Milestone 2 GRN Submitted', message: 'CloudScale Systems uploaded GRN-PHASE2-SIGNED.pdf for verification.', targetRoles: ['org_admin', 'finance', 'vendor'], read: false, timestamp: addDaysIso(-1) },
      { id: 'notif-03', title: 'Allocation Expiring in 5 Days', message: 'Ananya Iyer’s Q4 travel tag (₹8,500 remaining) sweeps back soon.', targetRoles: ['org_admin', 'finance', 'employee'], read: false, timestamp: now },
    ];
    const insertNotif = db.prepare(`
      INSERT INTO notifications (id, title, message, target_roles_json, read, timestamp)
      VALUES (@id, @title, @message, @targetRolesJson, @read, @timestamp)
    `);
    for (const n of notifications) {
      insertNotif.run({ ...n, targetRolesJson: JSON.stringify(n.targetRoles), read: n.read ? 1 : 0 });
    }

    seedReferenceData(db);
  });

  runSeed();
}
