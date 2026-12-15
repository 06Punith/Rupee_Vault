import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import PDFDocument from 'pdfkit';
import { appendAuditLog, getPlatformSettings } from '../db/repository.js';
import { getEnvSetting } from '../utils/env.js';
import { sendMail } from '../utils/mailer.js';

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

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function formatInr(value: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(
    Number(value) || 0
  );
}

function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function addCycle(iso: string, cycle: string): string {
  const d = new Date(iso);
  if (cycle === 'annual') d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  return d.toISOString();
}

export function mapReceiptRow(row: any, db?: Database.Database): SubscriptionReceipt {
  const orgName = db
    ? (db.prepare('SELECT name FROM orgs WHERE id = ?').get(row.org_id) as { name?: string } | undefined)?.name
    : undefined;
  return {
    id: row.id,
    receiptNumber: row.receipt_number,
    orgId: row.org_id,
    orgName,
    userId: row.user_id || null,
    subscriptionId: row.subscription_id || null,
    razorpayPaymentId: row.razorpay_payment_id,
    razorpayOrderId: row.razorpay_order_id,
    razorpaySubscriptionId: row.razorpay_subscription_id || null,
    planName: row.plan_name,
    billingCycle: row.billing_cycle,
    amountInr: round2(row.amount_inr),
    taxAmountInr: round2(row.tax_amount_inr),
    totalAmountInr: round2(row.total_amount_inr),
    currency: row.currency || 'INR',
    paymentMethod: row.payment_method || null,
    paymentStatus: row.payment_status,
    recipientEmail: row.recipient_email,
    emailStatus: row.email_status,
    emailSentAt: row.email_sent_at || null,
    emailError: row.email_error || null,
    createdAt: row.created_at,
    hasPdf: Boolean(row.receipt_pdf_base64),
    subscriptionStartDate: row.created_at,
    subscriptionRenewalDate: row.created_at ? addCycle(row.created_at, row.billing_cycle) : undefined,
  };
}

export function getReceiptById(db: Database.Database, id: string): any {
  return db.prepare('SELECT * FROM subscription_receipts WHERE id = ?').get(id);
}

export function getReceiptByPaymentId(db: Database.Database, paymentId: string): any {
  return db.prepare('SELECT * FROM subscription_receipts WHERE razorpay_payment_id = ?').get(paymentId);
}

export function listReceiptsForOrg(db: Database.Database, orgId: string): SubscriptionReceipt[] {
  return (db
    .prepare('SELECT * FROM subscription_receipts WHERE org_id = ? ORDER BY created_at DESC')
    .all(orgId) as any[]).map((r) => mapReceiptRow(r, db));
}

export function getReceiptPdf(db: Database.Database, receiptId: string): { fileName: string; buffer: Buffer } | null {
  const row = getReceiptById(db, receiptId);
  if (!row?.receipt_pdf_base64) return null;
  return {
    fileName: `${row.receipt_number}.pdf`,
    buffer: Buffer.from(row.receipt_pdf_base64, 'base64'),
  };
}

function tryLogoPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '../frontend/src/assets/RupeeVaultLogo.png'),
    path.resolve(process.cwd(), 'frontend/src/assets/RupeeVaultLogo.png'),
    path.resolve(process.cwd(), '../frontend/public/RupeeVaultLogo.svg'),
  ];
  return candidates.find((p) => fs.existsSync(p) && p.toLowerCase().endsWith('.png')) || null;
}

export async function generateReceiptPdf(db: Database.Database, receipt: SubscriptionReceipt): Promise<Buffer> {
  const settings = getPlatformSettings(db);
  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const blue = '#106EBE';
  const mint = '#0FFCBE';
  const navy = '#062B4A';
  doc.rect(0, 0, 595, 110).fill(navy);
  doc.rect(0, 108, 595, 4).fill(mint);
  const logo = tryLogoPath();
  if (logo) {
    try {
      doc.image(logo, 48, 28, { fit: [48, 48] });
    } catch {
      // Ignore unsupported logo formats and continue with text branding.
    }
  }
  doc.fillColor('#FFFFFF').fontSize(22).font('Helvetica-Bold').text("Rupee Vault", 108, 32);
  doc.fontSize(9).font('Helvetica').fillColor('#D7E8F7').text("Programmable e₹ Treasury & Spend Control", 108, 59);
  doc.fontSize(8).fillColor('#D7E8F7').text("SUBSCRIPTION PAYMENT RECEIPT", 108, 76);

  let y = 140;
  doc.fillColor(navy).fontSize(18).font('Helvetica-Bold').text('Payment Receipt', 48, y);
  doc.fontSize(9).font('Helvetica').fillColor('#4B5563').text(`Receipt No: ${receipt.receiptNumber}`, 48, y + 28);
  doc.text(`Issued: ${formatDate(receipt.createdAt)}`, 48, y + 42);
  doc.text(`Payment Status: ${receipt.paymentStatus}`, 48, y + 56);

  const boxX = 330;
  const boxW = 217;
  doc.roundedRect(boxX, y, boxW, 74, 6).fillAndStroke('#F1F8FD', '#C9DFF0');
  doc.fillColor(navy).fontSize(8).font('Helvetica-Bold').text('TOTAL PAID', boxX + 12, y + 12);
  doc.fontSize(18).fillColor(blue).text(formatInr(receipt.totalAmountInr), boxX + 12, y + 26);
  doc.fontSize(8).font('Helvetica').fillColor('#4B5563').text(`${receipt.currency} • ${receipt.billingCycle}`, boxX + 12, y + 52);

  y += 105;
  doc.fillColor(navy).fontSize(10).font('Helvetica-Bold').text('BILLED TO', 48, y);
  doc.fontSize(10).font('Helvetica-Bold').fillColor('#111827').text(receipt.orgName || receipt.orgId, 48, y + 16);
  doc.fontSize(9).font('Helvetica').fillColor('#4B5563').text(receipt.recipientEmail, 48, y + 31);

  y += 62;
  doc.fillColor(navy).fontSize(10).font('Helvetica-Bold').text('SUBSCRIPTION & PAYMENT DETAILS', 48, y);
  y += 18;
  const details: Array<[string, string]> = [
    ['Subscription plan', receipt.planName],
    ['Billing cycle', receipt.billingCycle === 'annual' ? 'Yearly / Annual' : 'Monthly'],
    ['Subscription start', formatDate(receipt.subscriptionStartDate || receipt.createdAt)],
    ['Renewal / expiry', formatDate(receipt.subscriptionRenewalDate)],
    ['Razorpay payment ID', receipt.razorpayPaymentId],
    ['Razorpay order ID', receipt.razorpayOrderId],
    ...(receipt.razorpaySubscriptionId ? [['Razorpay subscription ID', receipt.razorpaySubscriptionId] as [string, string]] : []),
    ...(receipt.paymentMethod ? [['Payment method', receipt.paymentMethod] as [string, string]] : []),
  ];
  for (const [label, value] of details) {
    doc.fontSize(9).font('Helvetica').fillColor('#6B7280').text(label, 48, y);
    doc.font('Helvetica-Bold').fillColor('#111827').text(value, 220, y, { width: 320, align: 'right' });
    y += 18;
  }

  y += 8;
  doc.moveTo(48, y).lineTo(547, y).strokeColor('#D1D5DB').stroke();
  y += 16;
  const amountLines: Array<[string, string]> = [
    ['Subscription amount', formatInr(receipt.amountInr)],
    ['GST / tax', formatInr(receipt.taxAmountInr)],
    ['Total paid', formatInr(receipt.totalAmountInr)],
  ];
  for (const [label, value] of amountLines) {
    const bold = label === 'Total paid';
    doc.fontSize(bold ? 11 : 9).font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(bold ? navy : '#4B5563').text(label, 48, y);
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor(bold ? blue : '#111827').text(value, 400, y, { width: 147, align: 'right' });
    y += bold ? 24 : 18;
  }

  y += 12;
  doc.roundedRect(48, y, 499, 52, 6).fillAndStroke('#E8F8F3', '#B9EADF');
  doc.fillColor('#0A5C49').fontSize(9).font('Helvetica-Bold').text('Payment confirmed', 60, y + 10);
  doc.font('Helvetica').fontSize(8).fillColor('#0A5C49').text(
    'This receipt is generated from verified Razorpay payment records. It is not a tax invoice unless your organisation has configured one.',
    60,
    y + 24,
    { width: 475 }
  );

  doc.fontSize(8).font('Helvetica').fillColor('#6B7280').text(
    `Support: ${settings.supportEmail || 'support@rupeevault.in'}  |  ${settings.brandName || 'Rupee Vault'}  |  ${settings.brandTagline || 'Programmable e₹'}`,
    48,
    780,
    { width: 499, align: 'center' }
  );
  doc.end();
  return done;
}

function receiptNumber(db: Database.Database): string {
  const date = new Date();
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
  return `RVSUB-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function registeredOrgEmail(db: Database.Database, orgId: string): string {
  const admin = db
    .prepare("SELECT email FROM users WHERE org_id = ? AND role IN ('org_admin','finance') ORDER BY rowid ASC LIMIT 1")
    .get(orgId) as { email?: string } | undefined;
  if (!admin?.email) throw new Error('Registered organisation email not found.');
  return admin.email;
}

export async function createSubscriptionReceiptForOrder(
  db: Database.Database,
  input: {
    orderRow: any;
    paymentId: string;
    paymentMethod?: string;
    subscriptionId?: string;
    userId?: string;
    actor?: { id: string; name: string };
    skipEmail?: boolean;
  }
): Promise<SubscriptionReceipt> {
  const existing = getReceiptByPaymentId(db, input.paymentId);
  if (existing) return mapReceiptRow(existing, db);

  const plan = db.prepare('SELECT name FROM plans WHERE id = ?').get(input.orderRow.plan_id) as { name?: string } | undefined;
  const planName = plan?.name || 'Subscription';
  const totalAmount = round2(Number(input.orderRow.amount_paise) / 100);
  const settings = getPlatformSettings(db);
  const gstRate = Number(settings.defaultEscrowGstRate) || 0;
  const baseAmount = round2(totalAmount / (1 + gstRate));
  const taxAmount = round2(totalAmount - baseAmount);
  const recipient = registeredOrgEmail(db, input.orderRow.org_id);
  const now = new Date().toISOString();
  const id = `rcpt-${crypto.randomUUID()}`;
  const number = receiptNumber(db);

  db.prepare(`
    INSERT INTO subscription_receipts (
      id, receipt_number, org_id, user_id, subscription_id, razorpay_payment_id, razorpay_order_id,
      razorpay_subscription_id, plan_name, billing_cycle, amount_inr, tax_amount_inr, total_amount_inr,
      currency, payment_method, payment_status, receipt_pdf_base64, recipient_email, email_status,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, 'SUCCESS', NULL, ?, 'PENDING', ?)
  `).run(
    id,
    number,
    input.orderRow.org_id,
    input.userId || null,
    input.subscriptionId || null,
    input.paymentId,
    input.orderRow.razorpay_order_id,
    input.subscriptionId || null,
    planName,
    input.orderRow.billing_cycle,
    baseAmount,
    taxAmount,
    totalAmount,
    input.paymentMethod || null,
    recipient,
    now
  );

  const row = getReceiptById(db, id);
  const mapped = mapReceiptRow(row, db);
  const pdf = await generateReceiptPdf(db, mapped);
  db.prepare('UPDATE subscription_receipts SET receipt_pdf_base64 = ? WHERE id = ?').run(pdf.toString('base64'), id);

  if (input.actor) {
    appendAuditLog(db, input.actor, 'SUBSCRIPTION_RECEIPT_GENERATED', `${number} • ${input.paymentId} • ₹${totalAmount}`, 'platform');
  }
  if (!input.skipEmail) {
    await sendReceiptEmail(db, id, input.actor);
  }
  return mapReceiptRow(getReceiptById(db, id), db);
}

function receiptLink(receiptId: string): string {
  const base = (getEnvSetting('APP_BASE_URL') || 'http://localhost:5173').replace(/\/$/, '');
  return `${base}/app/subscription?receipt=${encodeURIComponent(receiptId)}`;
}

export async function sendReceiptEmail(
  db: Database.Database,
  receiptId: string,
  actor?: { id: string; name: string }
): Promise<{ sent: boolean; error?: string }> {
  const row = getReceiptById(db, receiptId);
  if (!row) throw new Error('Receipt not found.');
  if (!row.receipt_pdf_base64) throw new Error('Receipt PDF is not available.');
  const receipt = mapReceiptRow(row, db);
  try {
    await sendMail({
      to: row.recipient_email,
      subject: 'Rupee Vault – Subscription Payment Receipt',
      text: `Thank you for subscribing to Rupee Vault.

Plan: ${receipt.planName}
Amount paid: ${formatInr(receipt.totalAmountInr)}
Payment date: ${formatDate(receipt.createdAt)}
Receipt number: ${receipt.receiptNumber}

View or download your receipt after signing in: ${receiptLink(receipt.id)}

Thank you,
Rupee Vault`,
      html: `<p>Thank you for subscribing to <strong>Rupee Vault</strong>.</p>
        <p><strong>Plan:</strong> ${receipt.planName}<br/>
        <strong>Amount paid:</strong> ${formatInr(receipt.totalAmountInr)}<br/>
        <strong>Payment date:</strong> ${formatDate(receipt.createdAt)}<br/>
        <strong>Receipt number:</strong> ${receipt.receiptNumber}</p>
        <p><a href="${receiptLink(receipt.id)}">View or download your receipt</a> (sign-in required).</p>
        <p>The PDF receipt is attached to this email.</p>
        <p>Thank you,<br/>Rupee Vault</p>`,
      attachments: [
        {
          filename: `${receipt.receiptNumber}.pdf`,
          content: Buffer.from(row.receipt_pdf_base64, 'base64'),
          contentType: 'application/pdf',
        },
      ],
    });
    db.prepare("UPDATE subscription_receipts SET email_status = 'SENT', email_sent_at = ?, email_error = NULL WHERE id = ?").run(
      new Date().toISOString(),
      receiptId
    );
    if (actor) appendAuditLog(db, actor, 'SUBSCRIPTION_RECEIPT_EMAILED', `${receipt.receiptNumber} → ${row.recipient_email}`, 'platform');
    return { sent: true };
  } catch (err: any) {
    const message = err?.message || 'Email delivery failed.';
    db.prepare("UPDATE subscription_receipts SET email_status = 'FAILED', email_error = ? WHERE id = ?").run(
      message,
      receiptId
    );
    return { sent: false, error: message };
  }
}
