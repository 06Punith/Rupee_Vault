import nodemailer, { type Transporter } from 'nodemailer';
import { getEnvSetting, loadEnv } from './env.js';

loadEnv();

let transporter: Transporter | null = null;

export function getSmtpConfig(): {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  user: string;
  from: string;
} {
  const host = getEnvSetting('SMTP_HOST').trim();
  const port = Number(getEnvSetting('SMTP_PORT') || 587);
  const secure = getEnvSetting('SMTP_USE_SSL').toLowerCase() === 'true';
  const requireTls = getEnvSetting('SMTP_USE_TLS').toLowerCase() === 'true';
  const user = getEnvSetting('SMTP_USERNAME').trim();
  const from = getEnvSetting('MAIL_FROM').trim() || user;
  return { host, port: Number.isFinite(port) ? port : 587, secure, requireTls, user, from };
}

export function isSmtpConfigured(): boolean {
  const cfg = getSmtpConfig();
  return Boolean(cfg.host && cfg.user && getEnvSetting('SMTP_PASSWORD'));
}

function getTransporter(): Transporter {
  if (transporter) return transporter;
  const cfg = getSmtpConfig();
  if (!isSmtpConfigured()) throw new Error('SMTP is not configured.');
  transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure && cfg.requireTls,
    auth: {
      user: cfg.user,
      pass: getEnvSetting('SMTP_PASSWORD'),
    },
  });
  return transporter;
}

export async function verifySmtp(): Promise<boolean> {
  await getTransporter().verify();
  return true;
}

export async function sendMail(input: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: Array<{ filename: string; content: Buffer | string; contentType?: string }>;
}): Promise<void> {
  if (!input.to?.trim()) throw new Error('Recipient email is required.');
  const cfg = getSmtpConfig();
  await getTransporter().sendMail({
    from: cfg.from,
    to: input.to.trim(),
    subject: input.subject,
    text: input.text,
    ...(input.html ? { html: input.html } : {}),
    ...(input.attachments ? { attachments: input.attachments } : {}),
  });
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}
