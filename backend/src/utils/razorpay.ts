import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { HttpError } from '../middleware/auth.js';

export function getRazorpayCredentials(): { keyId: string; keySecret: string } {
  const keyId = (process.env.RAZORPAY_KEY_ID || process.env.RAZORPAYX_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAYX_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) {
    throw new HttpError(500, 'Razorpay credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured.');
  }
  return { keyId, keySecret };
}

export function createRazorpayClient(): { client: Razorpay; keyId: string; keySecret: string } {
  const { keyId, keySecret } = getRazorpayCredentials();
  return {
    client: new Razorpay({ key_id: keyId, key_secret: keySecret }),
    keyId,
    keySecret,
  };
}

export function verifyRazorpaySignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const expected = crypto
    .createHmac('sha256', params.keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  const sigBuf = Buffer.from(params.signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
}
