import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function getEnvFileCandidates(): string[] {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  return [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../.env'),
    path.resolve(__dirname, '../../.env'),
    path.resolve(__dirname, '../../../.env'),
  ];
}

function readEnvEntriesFromFile(filePath: string): Record<string, string> {
  const entries: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return entries;
  const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) {
      line = line.slice(7).trim();
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!key) continue;
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    entries[key] = value;
  }
  return entries;
}

function parseEnvFile(filePath: string): void {
  const entries = readEnvEntriesFromFile(filePath);
  for (const [key, value] of Object.entries(entries)) {
    if (process.env[key] !== undefined) continue;
    process.env[key] = value;
  }
}

/**
 * Reads a key dynamically from .env files first (so manual edits to .env apply
 * immediately without requiring a restart), falling back to process.env.
 */
export function getEnvSetting(key: string): string {
  for (const candidate of getEnvFileCandidates()) {
    const entries = readEnvEntriesFromFile(candidate);
    if (entries[key] !== undefined && entries[key] !== '') {
      return entries[key];
    }
  }
  return process.env[key] ?? '';
}

/**
 * Loads environment variables from backend/.env and workspace-root .env
 * if they are not already set in process.env.
 */
export function loadEnv(): void {
  for (const candidate of getEnvFileCandidates()) {
    parseEnvFile(candidate);
  }
}
