import type Database from 'better-sqlite3';
import type { MerchantRegistryEntry } from '../types.js';

export interface MerchantLookupRequest {
  merchantId?: string;
  merchantVpa?: string;
  merchantName?: string;
  qrMcc?: string;
  qrPayload?: string;
}

export interface MerchantVerificationResult {
  verified: boolean;
  merchant?: MerchantRegistryEntry;
  trustedMcc?: string;
  qrMcc?: string;
  mccMismatch?: boolean;
  reason?: string;
  provider: string;
  simulated: boolean;
}

export interface MerchantVerificationProvider {
  id: string;
  label: string;
  simulated: boolean;
  verify(db: Database.Database, request: MerchantLookupRequest): MerchantVerificationResult;
}

export function parseUpiQrPayload(raw: string): {
  merchantVpa?: string;
  merchantName?: string;
  qrMcc?: string;
  amountInr?: number;
  currency?: string;
} {
  const text = raw.trim();
  if (!text) return {};
  const out: { merchantVpa?: string; merchantName?: string; qrMcc?: string; amountInr?: number; currency?: string } = {};
  try {
    if (text.startsWith('{')) {
      const json = JSON.parse(text) as Record<string, unknown>;
      if (typeof json.pa === 'string') out.merchantVpa = json.pa;
      if (typeof json.pn === 'string') out.merchantName = json.pn;
      if (typeof json.mc === 'string') out.qrMcc = json.mc;
      if (json.am !== undefined) out.amountInr = Number(json.am);
      if (typeof json.cu === 'string') out.currency = json.cu;
      if (typeof json.merchantVpa === 'string') out.merchantVpa = json.merchantVpa;
      if (typeof json.merchantName === 'string') out.merchantName = json.merchantName;
      if (typeof json.mcc === 'string') out.qrMcc = json.mcc;
      return out;
    }
    const queryIndex = text.indexOf('?');
    if (queryIndex >= 0) {
      const params = new URLSearchParams(text.slice(queryIndex + 1));
      out.merchantVpa = params.get('pa') || undefined;
      out.merchantName = params.get('pn') || undefined;
      out.qrMcc = params.get('mc') || undefined;
      const am = params.get('am');
      if (am) out.amountInr = Number(am);
      out.currency = params.get('cu') || undefined;
    }
  } catch {
    // Malformed QR payload; caller treats it as unverifiable.
  }
  return out;
}

function mapMerchant(row: any): MerchantRegistryEntry {
  return {
    id: row.id,
    orgId: row.org_id || null,
    merchantName: row.merchant_name,
    merchantVpa: row.merchant_vpa,
    merchantIdentifier: row.merchant_identifier || null,
    acquiringProvider: row.acquiring_provider,
    verifiedMcc: row.verified_mcc || null,
    verificationStatus: row.verification_status,
    verificationSource: row.verification_source,
    verifiedAt: row.verified_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Development-only provider. It reads the clearly labelled mock merchant
 * registry and never claims to be an NPCI, UPI or acquiring-bank verification.
 */
export const mockMerchantVerificationProvider: MerchantVerificationProvider = {
  id: 'mock-merchant-registry',
  label: 'Rupee Vault development merchant registry',
  simulated: true,
  verify(db, request) {
    const parsedQr = request.qrPayload ? parseUpiQrPayload(request.qrPayload) : {};
    const merchantId = request.merchantId?.trim();
    const merchantVpa = (request.merchantVpa || parsedQr.merchantVpa || '').trim();
    const merchantName = (request.merchantName || parsedQr.merchantName || '').trim();
    const qrMcc = (request.qrMcc || parsedQr.qrMcc || '').trim();

    if (!merchantId && !merchantVpa && !merchantName) {
      return {
        verified: false,
        reason: 'Merchant identifier, VPA or QR payload is required.',
        provider: this.id,
        simulated: true,
      };
    }

    let row: any;
    if (merchantId) {
      row = db.prepare('SELECT * FROM merchant_registry WHERE id = ?').get(merchantId);
    }
    if (!row && merchantVpa) {
      row = db.prepare('SELECT * FROM merchant_registry WHERE LOWER(merchant_vpa) = LOWER(?)').get(merchantVpa);
    }
    if (!row && merchantName) {
      row = db.prepare('SELECT * FROM merchant_registry WHERE LOWER(merchant_name) = LOWER(?)').get(merchantName);
    }
    if (!row) {
      return {
        verified: false,
        qrMcc: qrMcc || undefined,
        reason: 'Merchant is not present in the merchant registry.',
        provider: this.id,
        simulated: true,
      };
    }
    const merchant = mapMerchant(row);
    if (merchant.verificationStatus !== 'VERIFIED') {
      return {
        verified: false,
        merchant,
        qrMcc: qrMcc || undefined,
        reason: `Merchant verification status is ${merchant.verificationStatus}.`,
        provider: this.id,
        simulated: true,
      };
    }
    if (!merchant.verifiedMcc) {
      return {
        verified: false,
        merchant,
        qrMcc: qrMcc || undefined,
        reason: 'Merchant has no trusted verified MCC.',
        provider: this.id,
        simulated: true,
      };
    }
    if (qrMcc && qrMcc !== merchant.verifiedMcc) {
      return {
        verified: false,
        merchant,
        trustedMcc: merchant.verifiedMcc,
        qrMcc,
        mccMismatch: true,
        reason: `QR MCC ${qrMcc} does not match the trusted merchant MCC ${merchant.verifiedMcc}.`,
        provider: this.id,
        simulated: true,
      };
    }
    return {
      verified: true,
      merchant,
      trustedMcc: merchant.verifiedMcc,
      qrMcc: qrMcc || undefined,
      provider: this.id,
      simulated: true,
    };
  },
};

export function verifyMerchant(
  db: Database.Database,
  request: MerchantLookupRequest,
  provider: MerchantVerificationProvider = mockMerchantVerificationProvider
): MerchantVerificationResult {
  return provider.verify(db, request);
}
