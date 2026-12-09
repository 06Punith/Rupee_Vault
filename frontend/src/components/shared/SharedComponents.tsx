import React from 'react';
import { useNavigate } from 'react-router-dom';
import * as LucideIcons from 'lucide-react';
import {
    AlertTriangle,
    CheckCircle2,
    Clock,
    Copy,
    FileText,
    FlaskConical,
    QrCode,
    ShieldAlert,
    UploadCloud,
    X,
    XCircle,
} from 'lucide-react';
import { DemoQrMerchant, Policy, PolicyApprovalEvent, ReasonCode, RuleCheckResult } from '@/types';
import { formatINR } from '@/utils/currency';
import { formatDateTimeIN } from '@/utils/dates';
import { policyToPlainEnglish } from '@/utils/rulesEngine';
import { useDbStore, usePublicStore, useToastStore } from '@/store';
import { Button, Card, Modal } from '@/components/ui/Primitives';
import RupeeVaultLogo from '@/assets/RupeeVaultLogo.svg';

export const BrandVaultIcon: React.FC<{
    size?: 'sm' | 'md';
    onTriggered?: () => void;
}> = ({ size = 'md', onTriggered }) => {
    const navigate = useNavigate();
    const clicksRef = React.useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });

    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const now = Date.now();
        if (now - clicksRef.current.lastAt > 2000) {
            clicksRef.current.count = 0;
        }
        clicksRef.current.count += 1;
        clicksRef.current.lastAt = now;
        if (clicksRef.current.count >= 5) {
            clicksRef.current = { count: 0, lastAt: 0 };
            onTriggered?.();
            navigate('/super-admin/login');
        }
    };

    const boxClass = size === 'sm' ? 'w-8 h-8' : 'w-10 h-10';

    return (
        <div
            onClick={handleClick}
            title="Rupee Vault"
            className={`${boxClass} shrink-0 select-none cursor-pointer`}
        >
            <img
                src={RupeeVaultLogo}
                alt="Rupee Vault logo"
                draggable={false}
                className="w-full h-full object-contain"
            />
        </div>
    );
};

export const DynamicIcon: React.FC<{ name: string; className?: string }> = ({ name, className = 'w-5 h-5' }) => {
    const IconComp = (LucideIcons as any)[name] || LucideIcons.Circle;
    return <IconComp className={className} />;
};

export const AmountINR: React.FC<{
    amount: number;
    showTestLabel?: boolean;
    className?: string;
}> = ({ amount, showTestLabel = false, className = '' }) => {
    const testMode = useDbStore((s) => s.settings.testMode);
    return (
        <span className={`inline-flex flex-col tabular-nums ${className}`}>
            <span>{formatINR(amount)}</span>
            {showTestLabel && testMode && (
                <span className="text-[10px] font-medium text-ink-muted uppercase tracking-wide">Test money</span>
            )}
        </span>
    );
};

export const TestModeBadge: React.FC<{ compact?: boolean; enabled?: boolean }> = ({ compact = false, enabled }) => {
    const dbTestMode = useDbStore((s) => s.settings.testMode);
    const publicTestMode = usePublicStore((s) => s.landing?.settings?.testMode);
    const isTestMode = enabled ?? (publicTestMode !== undefined ? publicTestMode : dbTestMode);
    if (!isTestMode) return null;
    return (
        <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-400/20 text-amber-200 border border-amber-300/40"
            title="All balances and transactions are simulated test money on a mock e₹ ledger"
        >
            <FlaskConical className="w-3.5 h-3.5" strokeWidth={1.75} />
            {compact ? 'Test Mode' : 'Test Mode • Simulated e₹'}
        </span>
    );
};

const STATUS_STYLES: Record<string, string> = {
    approved: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    active: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    passed: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    paid: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    verified: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    released: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    matched: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    synced: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    completed: 'bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-border)]',
    pending_approval: 'bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] border-[var(--status-warning-border)]',
    pending_payment: 'bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] border-[var(--status-warning-border)]',
    pending: 'bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] border-[var(--status-warning-border)]',
    submitted: 'bg-[var(--status-info-bg)] text-[var(--status-info-text)] border-[var(--status-info-border)]',
    scheduled: 'bg-[var(--status-info-bg)] text-[var(--status-info-text)] border-[var(--status-info-border)]',
    partially_released: 'bg-[var(--status-info-bg)] text-[var(--status-info-text)] border-[var(--status-info-border)]',
    draft: 'bg-surface-subtle text-ink-secondary border-line-strong',
    locked: 'bg-[var(--status-escrow-bg)] text-[var(--status-escrow-text)] border-[var(--status-escrow-border)]',
    escrow_locked: 'bg-[var(--status-escrow-bg)] text-[var(--status-escrow-text)] border-[var(--status-escrow-border)]',
    refunded: 'bg-[var(--status-escrow-bg)] text-[var(--status-escrow-text)] border-[var(--status-escrow-border)]',
    expired_refunded: 'bg-[var(--status-escrow-bg)] text-[var(--status-escrow-text)] border-[var(--status-escrow-border)]',
    declined: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-border)]',
    rejected: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-border)]',
    disputed: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-border)]',
    suspended: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-border)]',
    failed: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-border)]',
    unmatched: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-border)]',
    variance: 'bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] border-[var(--status-warning-border)]',
    clawed_back: 'bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] border-[var(--status-warning-border)]',
};

export const StatusBadge: React.FC<{ status: string; label?: string }> = ({ status, label }) => {
    const style = STATUS_STYLES[status.toLowerCase()] || STATUS_STYLES.draft;
    return (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${style}`}>
            {(label || status).replace(/_/g, ' ')}
        </span>
    );
};

export const ReasonCodeChip: React.FC<{ code: ReasonCode }> = ({ code }) => {
    const reasonCodeDocs = useDbStore((s) => s.referenceData.reasonCodeDocs);
    if (code === 'NONE') {
        return (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[11px] font-mono bg-[var(--status-success-bg)] text-[var(--status-success-text)]">
                <CheckCircle2 className="w-3 h-3" /> ALL_RULES_OK
            </span>
        );
    }
    const doc = reasonCodeDocs[code];
    return (
        <span
            title={doc ? `${doc.title}: ${doc.description}` : code}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[11px] font-mono font-semibold bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border border-[var(--status-danger-border)]"
        >
            <ShieldAlert className="w-3 h-3" /> {code}
        </span>
    );
};

export const StatCard: React.FC<{
    title: string;
    value: string | number;
    subtitle?: string;
    icon: React.ReactNode;
    trend?: string;
    isMoney?: boolean;
    onClick?: () => void;
}> = ({ title, value, subtitle, icon, trend, isMoney, onClick }) => {
    const testMode = useDbStore((s) => s.settings.testMode);
    return (
        <Card
            onClick={onClick}
            className={`p-4 flex flex-col justify-between gap-3 ${onClick ? 'cursor-pointer hover:border-brand-blue/50 transition' : ''}`}
        >
            <div className="flex items-start justify-between gap-2">
                <div>
                    <p className="text-xs font-medium text-ink-muted">{title}</p>
                    <p className="text-2xl font-bold text-ink-primary mt-1 tabular-nums">{value}</p>
                </div>
                <div className="p-2.5 rounded-control bg-surface-subtle text-brand-blue dark:text-brand-mint">{icon}</div>
            </div>
            <div className="flex items-center justify-between text-xs">
                <span className="text-ink-muted">
                    {subtitle || (isMoney ? (testMode ? 'Test money (e₹)' : 'Digital Rupee (e₹)') : '')}
                </span>
                {trend && <span className="font-semibold text-[var(--status-success-text)]">{trend}</span>}
            </div>
        </Card>
    );
};

export const ApprovalTimeline: React.FC<{ events: PolicyApprovalEvent[] }> = ({ events }) => (
    <ol className="relative border-l border-line-strong ml-3 space-y-5">
        {events.map((ev) => (
            <li key={ev.id} className="ml-5">
                <span className="absolute -left-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-brand-gradient text-white text-[10px] font-bold">
                    {ev.action[0].toUpperCase()}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink-primary">{ev.actorName}</span>
                    <StatusBadge status={ev.action} />
                    <span className="text-xs text-ink-muted">{formatDateTimeIN(ev.timestamp)}</span>
                </div>
                {ev.comment && <p className="text-xs text-ink-secondary mt-1">{ev.comment}</p>}
            </li>
        ))}
    </ol>
);

export const ActivityFeed: React.FC<{
    items: Array<{ id: string; title: string; subtitle: string; time: string; status: string }>;
}> = ({ items }) => (
    <div className="space-y-3">
        {items.map((item) => (
            <div key={item.id} className="flex items-start justify-between gap-3 pb-3 border-b border-line-subtle last:border-0 last:pb-0">
                <div>
                    <p className="text-sm font-medium text-ink-primary">{item.title}</p>
                    <p className="text-xs text-ink-muted">{item.subtitle}</p>
                </div>
                <div className="text-right shrink-0">
                    <StatusBadge status={item.status} />
                    <p className="text-[11px] text-ink-muted mt-1">{formatDateTimeIN(item.time)}</p>
                </div>
            </div>
        ))}
    </div>
);

export const EmptyState: React.FC<{
    icon?: React.ReactNode;
    title: string;
    description: string;
    action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
    <Card className="p-10 text-center flex flex-col items-center justify-center gap-3">
        <div className="p-3 rounded-full bg-surface-subtle text-ink-muted">
            {icon || <FileText className="w-6 h-6" />}
        </div>
        <h3 className="text-base font-semibold text-ink-primary">{title}</h3>
        <p className="text-sm text-ink-muted max-w-md">{description}</p>
        {action && <div className="mt-2">{action}</div>}
    </Card>
);

export const ConfirmDialog: React.FC<{
    open: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title: string;
    description: string;
    confirmLabel?: string;
    danger?: boolean;
    loading?: boolean;
}> = ({ open, onClose, onConfirm, title, description, confirmLabel = 'Confirm Financial Action', danger, loading }) => (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
        <div className="space-y-4">
            <div className="flex items-start gap-3 p-3 rounded-control bg-surface-subtle border border-line-subtle">
                <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${danger ? 'text-red-500' : 'text-amber-500'}`} />
                <p className="text-sm text-ink-secondary">{description}</p>
            </div>
            <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={onClose}>
                    Cancel
                </Button>
                <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
                    {confirmLabel}
                </Button>
            </div>
        </div>
    </Modal>
);

export const Stepper: React.FC<{
    steps: string[];
    currentStep: number;
    onStepClick?: (idx: number) => void;
    fullWidth?: boolean;
}> = ({ steps, currentStep, onStepClick, fullWidth = false }) => (
    <div className={`flex flex-wrap items-center gap-2 ${fullWidth ? 'w-full' : ''}`}>
        {steps.map((step, idx) => {
            const done = idx < currentStep;
            const active = idx === currentStep;
            return (
                <React.Fragment key={step}>
                    <button
                        type="button"
                        disabled={!onStepClick}
                        onClick={() => onStepClick?.(idx)}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold transition shrink-0 ${active
                            ? 'bg-brand-gradient text-white'
                            : done
                                ? 'bg-[var(--status-success-bg)] text-[var(--status-success-text)]'
                                : 'bg-surface-subtle text-ink-muted'
                            }`}
                    >
                        <span className="w-4 h-4 rounded-full bg-white/20 flex items-center justify-center text-[10px]">
                            {done ? '✓' : idx + 1}
                        </span>
                        {step}
                    </button>
                    {idx < steps.length - 1 && (
                        <div className={`h-px bg-line-strong hidden sm:block ${fullWidth ? 'flex-1 min-w-4' : 'w-5'}`} />
                    )}
                </React.Fragment>
            );
        })}
    </div>
);

export const JSONRuleViewer: React.FC<{ policy: Policy }> = ({ policy }) => {
    const [mode, setMode] = React.useState<'english' | 'json'>('english');
    const pushToast = useToastStore((s) => s.pushToast);

    return (
        <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setMode('english')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-control ${mode === 'english' ? 'bg-brand-gradient text-white' : 'bg-surface-subtle text-ink-secondary'
                            }`}
                    >
                        Plain English
                    </button>
                    <button
                        type="button"
                        onClick={() => setMode('json')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-control ${mode === 'json' ? 'bg-brand-gradient text-white' : 'bg-surface-subtle text-ink-secondary'
                            }`}
                    >
                        JSON Rules
                    </button>
                </div>
                <button
                    type="button"
                    onClick={() => {
                        navigator.clipboard?.writeText(policy.rulesHash);
                        pushToast({ title: 'Rules Hash Copied', description: policy.rulesHash, variant: 'info' });
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-mono text-ink-muted hover:text-ink-primary"
                >
                    <Copy className="w-3.5 h-3.5" /> {policy.rulesHash.slice(0, 18)}…
                </button>
            </div>
            {mode === 'english' ? (
                <p className="text-sm leading-relaxed text-ink-secondary bg-surface-subtle p-3.5 rounded-control">
                    {policyToPlainEnglish(policy)}
                </p>
            ) : (
                <pre className="text-xs font-mono bg-slate-950 text-emerald-300 p-3.5 rounded-control overflow-x-auto">
                    {JSON.stringify({ budgetInr: policy.budgetInr, rulesHash: policy.rulesHash, rules: policy.rules }, null, 2)}
                </pre>
            )}
        </Card>
    );
};

export const QRScannerMock: React.FC<{
    selectedId: string;
    onSelect: (merchant: DemoQrMerchant) => void;
}> = ({ selectedId, onSelect }) => {
    const demoQrMerchants = useDbStore((s) => s.referenceData.demoQrMerchants);
    return (
        <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary uppercase tracking-wide">
                <QrCode className="w-4 h-4 text-brand-blue" /> Simulated e₹ Merchant QR Scanner
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {demoQrMerchants.map((m) => {
                    const active = m.id === selectedId;
                    return (
                        <button
                            key={m.id}
                            type="button"
                            onClick={() => onSelect(m)}
                            className={`text-left p-3 rounded-card border transition ${active
                                ? 'border-brand-blue bg-brand-blue/10'
                                : 'border-line-subtle bg-surface hover:bg-hover'
                                }`}
                        >
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-ink-primary">{m.merchantName}</span>
                                <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-surface-subtle text-ink-secondary">
                                    MCC {m.mcc}
                                </span>
                            </div>
                            <p className="text-xs text-ink-muted mt-1">
                                {m.location} • Suggested {formatINR(m.suggestedAmount)}
                            </p>
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

export interface UploadedFileMeta {
    fileName: string;
    fileSizeBytes: number;
    mimeType: string;
    previewDataUrl?: string | null;
}

const formatFileSize = (bytes?: number) => {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const FileUploader: React.FC<{
    label?: string;
    fileName?: string;
    fileSizeBytes?: number;
    previewDataUrl?: string | null;
    accept?: string;
    onUpload: (fileName: string) => void;
    onFileSelect?: (meta: UploadedFileMeta) => void;
    onClear?: () => void;
}> = ({
    label = 'Drag & drop receipt or click to browse',
    fileName,
    fileSizeBytes,
    previewDataUrl,
    accept = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*',
    onUpload,
    onFileSelect,
    onClear,
}) => {
    const [dragging, setDragging] = React.useState(false);
    const pushToast = useToastStore((s) => s.pushToast);

    const processFile = (f?: File) => {
        if (!f) return;
        if (f.size > 10 * 1024 * 1024) {
            pushToast({ title: 'File Too Large', description: 'Please upload a receipt under 10 MB.', variant: 'error' });
            return;
        }
        onUpload(f.name);
        if (!onFileSelect) return;

        if (f.type.startsWith('image/') && f.size <= 2.5 * 1024 * 1024) {
            const reader = new FileReader();
            reader.onload = () => {
                onFileSelect({
                    fileName: f.name,
                    fileSizeBytes: f.size,
                    mimeType: f.type,
                    previewDataUrl: typeof reader.result === 'string' ? reader.result : null,
                });
            };
            reader.readAsDataURL(f);
        } else {
            onFileSelect({
                fileName: f.name,
                fileSizeBytes: f.size,
                mimeType: f.type || 'application/octet-stream',
                previewDataUrl: null,
            });
        }
    };

    return (
        <div
            onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                processFile(e.dataTransfer.files?.[0]);
            }}
            className={`relative rounded-card border-2 border-dashed transition ${
                dragging
                    ? 'border-brand-blue bg-brand-blue/5'
                    : fileName
                        ? 'border-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/10'
                        : 'border-line-strong hover:bg-hover'
            }`}
        >
            <label className="flex flex-col items-center justify-center gap-2 p-5 cursor-pointer text-center">
                {previewDataUrl ? (
                    <img
                        src={previewDataUrl}
                        alt={fileName || 'Receipt preview'}
                        className="h-24 w-auto max-w-full rounded-control object-contain border border-line-subtle bg-surface-card"
                    />
                ) : fileName ? (
                    <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                        <FileText className="w-5 h-5" />
                    </div>
                ) : (
                    <UploadCloud className="w-6 h-6 text-brand-blue" />
                )}
                <span className="text-sm font-medium text-ink-primary break-all">{fileName || label}</span>
                <span className="text-xs text-ink-muted">
                    {fileName
                        ? `${formatFileSize(fileSizeBytes) || 'Ready to attach'} • Click or drop another file to replace`
                        : 'PDF, JPG, PNG, WEBP up to 10 MB • Drag & drop supported'}
                </span>
                <input
                    type="file"
                    accept={accept}
                    className="hidden"
                    onChange={(e) => {
                        processFile(e.target.files?.[0]);
                        e.target.value = '';
                    }}
                />
            </label>
            {fileName && onClear && (
                <button
                    type="button"
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onClear();
                    }}
                    title="Remove selected file"
                    className="absolute top-2.5 right-2.5 p-1 rounded-control text-ink-muted hover:text-ink-primary hover:bg-hover transition"
                >
                    <X className="w-4 h-4" />
                </button>
            )}
        </div>
    );
};

export const RuleCheckAnimation: React.FC<{
    results: RuleCheckResult[];
    activeStep?: number;
}> = ({ results, activeStep = 4 }) => (
    <div className="space-y-2">
        {results.map((r, i) => {
            const revealed = i < activeStep;
            return (
                <div
                    key={r.rule}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-control border transition-all duration-300 ${!revealed
                        ? 'border-line-subtle bg-surface-subtle/50 opacity-50'
                        : r.passed
                            ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)]'
                            : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
                        }`}
                >
                    <div className="flex items-center gap-2.5">
                        {!revealed ? (
                            <Clock className="w-4 h-4 text-ink-muted animate-pulse" />
                        ) : r.passed ? (
                            <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)]" />
                        ) : (
                            <XCircle className="w-4 h-4 text-[var(--status-danger-text)]" />
                        )}
                        <div>
                            <span className="text-xs font-bold tracking-wider uppercase">{r.rule}</span>
                            <p className="text-xs opacity-90">{r.detail}</p>
                        </div>
                    </div>
                    <span className="text-[11px] font-bold uppercase">
                        {!revealed ? 'Checking…' : r.passed ? 'PASS' : 'FAIL'}
                    </span>
                </div>
            );
        })}
    </div>
);

export const ToastContainer: React.FC = () => {
    const { toasts, dismissToast } = useToastStore();
    if (!toasts.length) return null;
    return (
        <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0">
            {toasts.map((t) => (
                <div
                    key={t.id}
                    className="bg-surface-elevated border border-line-strong rounded-card shadow-elevated p-3.5 flex items-start justify-between gap-3"
                >
                    <div>
                        <p className="text-sm font-semibold text-ink-primary">{t.title}</p>
                        {t.description && <p className="text-xs text-ink-secondary mt-0.5">{t.description}</p>}
                        {t.onUndo && (
                            <button
                                type="button"
                                onClick={() => {
                                    t.onUndo?.();
                                    dismissToast(t.id);
                                }}
                                className="mt-1.5 text-xs font-semibold text-[var(--text-link)] hover:underline"
                            >
                                {t.undoLabel || 'Undo'}
                            </button>
                        )}
                    </div>
                    <button
                        onClick={() => dismissToast(t.id)}
                        aria-label="Dismiss notification"
                        className="text-ink-muted hover:text-ink-primary"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            ))}
        </div>
    );
};