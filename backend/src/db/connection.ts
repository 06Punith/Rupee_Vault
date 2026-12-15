import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATABASE_DIR = path.resolve(__dirname, '../../../database');

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  return process.env.RUPEE_VAULT_DB_PATH
    ? path.resolve(process.env.RUPEE_VAULT_DB_PATH)
    : path.join(DATABASE_DIR, 'rupee-vault.db');
}

export function getSchemaPath(): string {
  return path.join(DATABASE_DIR, 'schema.sql');
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    const dbPath = getDbPath();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    dbInstance = new Database(dbPath);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    dbInstance.pragma('busy_timeout = 5000');
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
