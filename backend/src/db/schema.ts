import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { getSchemaPath } from './connection.js';

export function initSchema(db: Database.Database): void {
  const schemaSql = fs.readFileSync(getSchemaPath(), 'utf8');
  db.exec(schemaSql);

  const orgCols = db.prepare('PRAGMA table_info(orgs)').all() as Array<{ name: string }>;
  if (!orgCols.some((c) => c.name === 'city')) {
    db.exec("ALTER TABLE orgs ADD COLUMN city TEXT NOT NULL DEFAULT 'Mumbai';");
  }

  const locCols = db.prepare('PRAGMA table_info(location_options)').all() as Array<{ name: string }>;
  if (!locCols.some((c) => c.name === 'is_outside_geofence')) {
    db.exec('ALTER TABLE location_options ADD COLUMN is_outside_geofence INTEGER NOT NULL DEFAULT 0;');
  }

  const onbCols = db.prepare('PRAGMA table_info(onboarding_orders)').all() as Array<{ name: string }>;
  if (!onbCols.some((c) => c.name === 'deployment_tier')) {
    db.exec("ALTER TABLE onboarding_orders ADD COLUMN deployment_tier TEXT NOT NULL DEFAULT 'shared';");
  }

  const roleCols = db.prepare('PRAGMA table_info(role_definitions)').all() as Array<{ name: string }>;
  if (!roleCols.some((c) => c.name === 'allow_invite')) {
    db.exec('ALTER TABLE role_definitions ADD COLUMN allow_invite INTEGER NOT NULL DEFAULT 0;');
  }

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'username')) {
    db.exec('ALTER TABLE users ADD COLUMN username TEXT;');
  }
  if (!userCols.some((c) => c.name === 'mobile_number')) {
    db.exec('ALTER TABLE users ADD COLUMN mobile_number TEXT;');
  }
  if (!userCols.some((c) => c.name === 'created_at')) {
    db.exec("ALTER TABLE users ADD COLUMN created_at TEXT NOT NULL DEFAULT '';");
    db.exec("UPDATE users SET created_at = last_active_at WHERE created_at = '';");
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
      ON users (LOWER(username))
      WHERE username IS NOT NULL AND TRIM(username) <> '';
  `);

  // Upgrade existing orgs table CHECK constraint if needed to allow PENDING_PAYMENT / ACTIVE
  const orgTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orgs'")
    .get() as { sql?: string } | undefined;
  if (orgTableMeta?.sql && !orgTableMeta.sql.includes('PENDING_PAYMENT')) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE orgs_new (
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
        INSERT INTO orgs_new (id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status)
        SELECT id, name, industry, gstin, city, plan_id, active_users, seat_limit, mrr_inr, status FROM orgs;
        DROP TABLE orgs;
        ALTER TABLE orgs_new RENAME TO orgs;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }

  // Policies table migration: track suspended boolean + timestamp while preserving approval statuses
  const policyTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'policies'")
    .get() as { sql?: string } | undefined;
  const policyCols = db.prepare('PRAGMA table_info(policies)').all() as Array<{ name: string }>;
  const hasPolicyCol = (name: string) => policyCols.some((c) => c.name === name);
  if (!hasPolicyCol('suspended')) {
    db.exec('ALTER TABLE policies ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0;');
  }
  if (!hasPolicyCol('suspended_at')) {
    db.exec('ALTER TABLE policies ADD COLUMN suspended_at TEXT;');
  }
  if (policyTableMeta?.sql && !policyTableMeta.sql.includes("'suspended'")) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE policies_new (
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
        INSERT INTO policies_new (
          id, org_id, name, description, budget_inr, spent_inr, status, suspended, suspended_at,
          rules_json, rules_hash, version, created_by, created_by_name, created_at, updated_at
        )
        SELECT
          id, org_id, name, description, budget_inr, spent_inr,
          CASE WHEN suspended = 1 OR status = 'suspended' THEN 'suspended' ELSE status END,
          CASE WHEN suspended = 1 OR status = 'suspended' THEN 1 ELSE 0 END,
          suspended_at,
          rules_json, rules_hash, version, created_by, created_by_name, created_at, updated_at
        FROM policies;
        DROP TABLE policies;
        ALTER TABLE policies_new RENAME TO policies;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }

  // Modular wallet columns migration for existing databases
  const walletCols = db.prepare('PRAGMA table_info(wallets)').all() as Array<{ name: string }>;
  const hasWalletCol = (name: string) => walletCols.some((c) => c.name === name);
  if (!hasWalletCol('balance_paise')) {
    db.exec('ALTER TABLE wallets ADD COLUMN balance_paise INTEGER NOT NULL DEFAULT 0;');
    db.exec('UPDATE wallets SET balance_paise = CAST(ROUND(balance_inr * 100) AS INTEGER);');
  }
  if (!hasWalletCol('wallet_type')) {
    db.exec("ALTER TABLE wallets ADD COLUMN wallet_type TEXT NOT NULL DEFAULT 'ORG_POOL';");
    db.exec(`
      UPDATE wallets SET wallet_type = CASE owner_type
        WHEN 'treasury' THEN 'ORG_POOL'
        WHEN 'employee' THEN 'EMPLOYEE_SUB'
        WHEN 'vendor' THEN 'VENDOR_ESCROW'
        WHEN 'escrow' THEN 'ESCROW_POOL'
        ELSE 'ORG_POOL'
      END;
    `);
  }
  if (!hasWalletCol('parent_wallet_id')) {
    db.exec('ALTER TABLE wallets ADD COLUMN parent_wallet_id TEXT;');
  }
  if (!hasWalletCol('token_rail')) {
    db.exec("ALTER TABLE wallets ADD COLUMN token_rail TEXT NOT NULL DEFAULT 'e₹-W';");
    db.exec('UPDATE wallets SET token_rail = rail;');
  }
  if (!hasWalletCol('rules_json')) {
    db.exec("ALTER TABLE wallets ADD COLUMN rules_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (!hasWalletCol('created_at')) {
    db.exec("ALTER TABLE wallets ADD COLUMN created_at TEXT NOT NULL DEFAULT '';");
  }

  // Upgrade existing transactions table CHECK constraint if needed to allow TREASURY_TOPUP
  const txnTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transactions'")
    .get() as { sql?: string } | undefined;
  if (txnTableMeta?.sql && !txnTableMeta.sql.includes('TREASURY_TOPUP')) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE transactions_new (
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
        INSERT INTO transactions_new (
          seq, id, org_id, voucher_no, type, actor_id, actor_name, allocation_id,
          counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr, decision,
          reason_code, reason_explanation, failed_rule, rule_results_json, erp_sync_status,
          idempotency_key, timestamp, proof_uploaded, proof_file_name, proof_notes
        )
        SELECT
          seq, id, org_id, voucher_no, type, actor_id, actor_name, allocation_id,
          counterparty_name, mcc, mcc_label, location, amount_inr, gst_inr, decision,
          reason_code, reason_explanation, failed_rule, rule_results_json, erp_sync_status,
          idempotency_key, timestamp, proof_uploaded, proof_file_name, proof_notes
        FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE transactions_new RENAME TO transactions;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }
  // Ensure SAP-style standalone/linked expense receipts table exists on older DBs
  db.exec(`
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
  `);

  // Migrate older expense_receipts tables so finance can reject reports and record the reviewer.
  const receiptTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'expense_receipts'")
    .get() as { sql?: string } | undefined;
  if (receiptTableMeta?.sql && !receiptTableMeta.sql.includes("'rejected'")) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE expense_receipts_new (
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
        INSERT INTO expense_receipts_new (
          id, org_id, user_id, user_name, transaction_id, expense_type, merchant_name,
          receipt_date, amount_inr, gst_inr, invoice_number, payment_method,
          file_name, file_size_bytes, mime_type, preview_data_url, notes, status,
          reviewed_by, reviewed_by_name, reviewed_at, review_note, created_at
        )
        SELECT
          id, org_id, user_id, user_name, transaction_id, expense_type, merchant_name,
          receipt_date, amount_inr, gst_inr, invoice_number, payment_method,
          file_name, file_size_bytes, mime_type, preview_data_url, notes, status,
          NULL, NULL, NULL, NULL, created_at
        FROM expense_receipts;
        DROP TABLE expense_receipts;
        ALTER TABLE expense_receipts_new RENAME TO expense_receipts;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }

  const receiptCols = db.prepare('PRAGMA table_info(expense_receipts)').all() as Array<{ name: string }>;
  const hasReceiptCol = (name: string) => receiptCols.some((c) => c.name === name);
  if (!hasReceiptCol('reviewed_by')) db.exec('ALTER TABLE expense_receipts ADD COLUMN reviewed_by TEXT;');
  if (!hasReceiptCol('reviewed_by_name')) db.exec('ALTER TABLE expense_receipts ADD COLUMN reviewed_by_name TEXT;');
  if (!hasReceiptCol('reviewed_at')) db.exec('ALTER TABLE expense_receipts ADD COLUMN reviewed_at TEXT;');
  if (!hasReceiptCol('review_note')) db.exec('ALTER TABLE expense_receipts ADD COLUMN review_note TEXT;');
}

export function clearAllTables(db: Database.Database): void {
  db.pragma('foreign_keys = OFF');
  const tables = [
    'user_saved_views',
    'user_preferences',
    'marketing_copy',
    'marketing_highlights',
    'marketing_workflows',
    'marketing_rules_showcase',
    'marketing_support_channels',
    'marketing_testimonials',
    'marketing_partners',
    'marketing_roadmap',
    'marketing_faqs',
    'marketing_nav_links',
    'nav_items',
    'keyboard_shortcuts',
    'policy_trigger_types',
    'policy_validity_presets',
    'deployment_tiers',
    'reason_code_docs',
    'demo_qr_merchants',
    'role_definitions',
    'bill_categories',
    'location_options',
    'mcc_catalog',
    'password_resets',
    'login_otps',
    'sessions',
    'notifications',
    'audit_logs',
    'erp_events',
    'erp_integrations',
    'reconciliation',
    'accounts',
    'transaction_ledger_lines',
    'treasury_topups',
    'support_tickets',
    'expense_receipts',
    'transactions',
    'escrow_dispute_messages',
    'escrow_disputes',
    'escrow_milestones',
    'escrows',
    'vendors',
    'bills',
    'allocations',
    'policy_approval_events',
    'policy_versions',
    'policies',
    'wallets',
    'onboarding_orders',
    'platform_invoices',
    'users',
    'orgs',
    'plans',
    'platform_settings',
  ];
  for (const t of tables) {
    db.exec(`DELETE FROM ${t};`);
  }
  db.exec(`DELETE FROM sqlite_sequence;`);
  db.pragma('foreign_keys = ON');
}
