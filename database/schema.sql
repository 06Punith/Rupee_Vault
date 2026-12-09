CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  monthly_price_inr REAL NOT NULL,
  annual_price_inr REAL NOT NULL,
  max_users INTEGER NOT NULL,
  per_txn_fee_inr REAL NOT NULL,
  features_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  industry TEXT NOT NULL,
  gstin TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Mumbai',
  plan_id TEXT NOT NULL REFERENCES plans(id),
  active_users INTEGER NOT NULL DEFAULT 1,
  seat_limit INTEGER NOT NULL,
  mrr_inr REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'PENDING_PAYMENT', 'ACTIVE'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  username TEXT,
  mobile_number TEXT,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'org_admin', 'finance', 'employee', 'vendor')),
  department TEXT NOT NULL,
  kyc_status TEXT NOT NULL CHECK (kyc_status IN ('verified', 'pending', 'rejected')),
  status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
  avatar_initials TEXT NOT NULL,
  two_factor_enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT '',
  last_active_at TEXT NOT NULL,
  vendor_id TEXT,
  password_hash TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
  ON users (LOWER(username))
  WHERE username IS NOT NULL AND TRIM(username) <> '';

CREATE TABLE IF NOT EXISTS platform_invoices (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  org_name TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  period TEXT NOT NULL,
  amount_inr REAL NOT NULL,
  gst_inr REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('paid', 'pending'))
);

CREATE TABLE IF NOT EXISTS wallets (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  owner_type TEXT NOT NULL CHECK (owner_type IN ('treasury', 'employee', 'vendor', 'escrow')),
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  rail TEXT NOT NULL CHECK (rail IN ('e₹-W', 'e₹-R')),
  balance_inr REAL NOT NULL DEFAULT 0,
  balance_paise INTEGER NOT NULL DEFAULT 0,
  wallet_type TEXT NOT NULL DEFAULT 'ORG_POOL' CHECK (wallet_type IN ('ORG_POOL', 'EMPLOYEE_SUB', 'VENDOR_ESCROW', 'ESCROW_POOL')),
  parent_wallet_id TEXT REFERENCES wallets(id),
  token_rail TEXT NOT NULL DEFAULT 'e₹-W',
  rules_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT '',
  frozen INTEGER NOT NULL DEFAULT 0,
  external_ref TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS onboarding_orders (
  id TEXT PRIMARY KEY,
  razorpay_order_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT,
  razorpay_signature TEXT,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  admin_user_id TEXT,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  company_name TEXT NOT NULL,
  industry TEXT NOT NULL,
  gstin TEXT NOT NULL,
  city TEXT NOT NULL,
  admin_name TEXT NOT NULL,
  admin_email TEXT NOT NULL,
  admin_password_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT', 'ACTIVE', 'FAILED')),
  deployment_tier TEXT NOT NULL DEFAULT 'shared',
  created_at TEXT NOT NULL,
  verified_at TEXT
);

CREATE TABLE IF NOT EXISTS policies (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  budget_inr REAL NOT NULL,
  spent_inr REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'draft', 'pending_approval', 'approved', 'rejected')),
  suspended INTEGER NOT NULL DEFAULT 0,
  suspended_at TEXT,
  rules_json TEXT NOT NULL,
  rules_hash TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS policy_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_id TEXT NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  budget_inr REAL NOT NULL,
  rules_hash TEXT NOT NULL,
  summary TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS policy_approval_events (
  id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'submitted', 'approved', 'rejected', 'commented')),
  comment TEXT,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS allocations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  policy_id TEXT NOT NULL REFERENCES policies(id),
  policy_name TEXT NOT NULL,
  wallet_id TEXT NOT NULL REFERENCES wallets(id),
  assignee_id TEXT NOT NULL,
  assignee_name TEXT NOT NULL,
  amount_inr REAL NOT NULL,
  remaining_inr REAL NOT NULL,
  expires_at TEXT NOT NULL,
  auto_refund_scheduled INTEGER NOT NULL DEFAULT 1,
  rules_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'expired_refunded', 'clawed_back', 'completed'))
);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  category TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  invoice_no TEXT NOT NULL,
  due_date TEXT NOT NULL,
  amount_inr REAL NOT NULL,
  gst_inr REAL NOT NULL,
  recurring INTEGER NOT NULL DEFAULT 0,
  frequency TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'scheduled', 'paid')),
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  gstin TEXT NOT NULL,
  pan TEXT NOT NULL,
  bank_account TEXT NOT NULL,
  ifsc TEXT NOT NULL,
  kyc_status TEXT NOT NULL CHECK (kyc_status IN ('verified', 'pending')),
  total_received_inr REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS escrows (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  title TEXT NOT NULL,
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  vendor_name TEXT NOT NULL,
  total_amount_inr REAL NOT NULL,
  released_amount_inr REAL NOT NULL DEFAULT 0,
  locked_amount_inr REAL NOT NULL,
  expiry_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('locked', 'partially_released', 'released', 'disputed'))
);

CREATE TABLE IF NOT EXISTS escrow_milestones (
  id TEXT PRIMARY KEY,
  escrow_id TEXT NOT NULL REFERENCES escrows(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  amount_inr REAL NOT NULL,
  gst_inr REAL NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'submitted', 'released', 'disputed')),
  invoice_number TEXT,
  grn_file_name TEXT,
  submitted_at TEXT,
  released_at TEXT
);

CREATE TABLE IF NOT EXISTS escrow_disputes (
  id TEXT PRIMARY KEY,
  escrow_id TEXT NOT NULL REFERENCES escrows(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'disputed', 'resolved'))
);

CREATE TABLE IF NOT EXISTS escrow_dispute_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispute_id TEXT NOT NULL REFERENCES escrow_disputes(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  voucher_no TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('spend', 'escrow_release', 'allocation', 'clawback', 'bill_payment', 'TREASURY_TOPUP')),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  allocation_id TEXT,
  counterparty_name TEXT NOT NULL,
  mcc TEXT NOT NULL,
  mcc_label TEXT NOT NULL,
  location TEXT NOT NULL,
  amount_inr REAL NOT NULL,
  gst_inr REAL NOT NULL DEFAULT 0,
  decision TEXT NOT NULL CHECK (decision IN ('passed', 'declined', 'refunded')),
  reason_code TEXT NOT NULL,
  reason_explanation TEXT NOT NULL,
  failed_rule TEXT,
  rule_results_json TEXT NOT NULL,
  erp_sync_status TEXT NOT NULL CHECK (erp_sync_status IN ('synced', 'pending', 'failed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  timestamp TEXT NOT NULL,
  proof_uploaded INTEGER NOT NULL DEFAULT 0,
  proof_file_name TEXT,
  proof_notes TEXT
);

CREATE TABLE IF NOT EXISTS expense_receipts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
  expense_type TEXT NOT NULL,
  merchant_name TEXT NOT NULL,
  receipt_date TEXT NOT NULL,
  amount_inr REAL NOT NULL,
  gst_inr REAL NOT NULL DEFAULT 0,
  invoice_number TEXT,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('programmable_erupee', 'out_of_pocket')),
  file_name TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT,
  preview_data_url TEXT,
  notes TEXT,
  status TEXT NOT NULL CHECK (status IN ('available', 'attached', 'submitted', 'approved', 'rejected')),
  reviewed_by TEXT,
  reviewed_by_name TEXT,
  reviewed_at TEXT,
  review_note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_tickets (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  ticket_no TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  org_name TEXT NOT NULL,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_name TEXT NOT NULL,
  reporter_role TEXT NOT NULL,
  category TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  resolution_note TEXT,
  resolved_by TEXT,
  resolved_by_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS transaction_ledger_lines (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL,
  account_name TEXT NOT NULL,
  debit_inr REAL NOT NULL DEFAULT 0,
  credit_inr REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS treasury_topups (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  wallet_id TEXT NOT NULL REFERENCES wallets(id),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  razorpay_order_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  razorpay_signature TEXT,
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'CAPTURED', 'FAILED')),
  transaction_id TEXT,
  created_at TEXT NOT NULL,
  captured_at TEXT
);

CREATE TABLE IF NOT EXISTS accounts (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Asset', 'Liability', 'Expense', 'Equity', 'Revenue')),
  debit_total_inr REAL NOT NULL DEFAULT 0,
  credit_total_inr REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reconciliation (
  id TEXT PRIMARY KEY,
  voucher_no TEXT NOT NULL,
  description TEXT NOT NULL,
  source TEXT NOT NULL,
  ledger_amount_inr REAL NOT NULL,
  erp_bank_amount_inr REAL,
  status TEXT NOT NULL CHECK (status IN ('matched', 'unmatched', 'variance'))
);

CREATE TABLE IF NOT EXISTS erp_integrations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  method TEXT NOT NULL,
  connected INTEGER NOT NULL DEFAULT 0,
  endpoint_url TEXT NOT NULL,
  field_mappings_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS erp_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  system TEXT NOT NULL,
  voucher_no TEXT NOT NULL,
  event_type TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'pending')),
  error_message TEXT,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('org', 'platform')),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_roles_json TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_otps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mcc_catalog (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS location_options (
  name TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_outside_geofence INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bill_categories (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS role_definitions (
  role TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  default_home TEXT NOT NULL,
  allow_invite INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS demo_qr_merchants (
  id TEXT PRIMARY KEY,
  merchant_name TEXT NOT NULL,
  mcc TEXT NOT NULL,
  location TEXT NOT NULL,
  suggested_amount REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS reason_code_docs (
  code TEXT PRIMARY KEY,
  rule TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  remediation TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deployment_tiers (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  short_description TEXT NOT NULL,
  badge_label TEXT NOT NULL,
  detail_text TEXT NOT NULL,
  price_multiplier REAL NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS policy_validity_presets (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  days INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS policy_trigger_types (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS keyboard_shortcuts (
  id TEXT PRIMARY KEY,
  keys_label TEXT NOT NULL,
  description TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS nav_items (
  path TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  section TEXT NOT NULL,
  roles_json TEXT NOT NULL,
  icon_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_nav_links (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  landing_href TEXT NOT NULL,
  page_path TEXT NOT NULL,
  description TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_faqs (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  show_on_landing INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_roadmap (
  id TEXT PRIMARY KEY,
  phase TEXT NOT NULL,
  description TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_partners (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role_label TEXT NOT NULL,
  description TEXT NOT NULL,
  initials TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_testimonials (
  id TEXT PRIMARY KEY,
  quote TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  company_name TEXT NOT NULL,
  initials TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_support_channels (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  action_label TEXT NOT NULL,
  href TEXT NOT NULL,
  icon_name TEXT NOT NULL,
  is_external INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_rules_showcase (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  sample_tag TEXT NOT NULL,
  icon_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_workflows (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  icon_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_highlights (
  id TEXT PRIMARY KEY,
  section TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  icon_name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS marketing_copy (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
  org_tagline TEXT NOT NULL DEFAULT '',
  notify_policy_approvals INTEGER NOT NULL DEFAULT 1,
  notify_escrow_updates INTEGER NOT NULL DEFAULT 1,
  notify_expiry_alerts INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_saved_views (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  table_key TEXT NOT NULL,
  name TEXT NOT NULL,
  tab_index INTEGER NOT NULL DEFAULT 0,
  search_query TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_views_user_table ON user_saved_views(user_id, table_key);

CREATE INDEX IF NOT EXISTS idx_users_org ON users(org_id);
CREATE INDEX IF NOT EXISTS idx_policies_org ON policies(org_id);
CREATE INDEX IF NOT EXISTS idx_allocations_org ON allocations(org_id);
CREATE INDEX IF NOT EXISTS idx_transactions_org ON transactions(org_id);
CREATE INDEX IF NOT EXISTS idx_transactions_idem ON transactions(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_escrows_org ON escrows(org_id);
CREATE INDEX IF NOT EXISTS idx_login_otps_user ON login_otps(user_id);
