import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ColumnDef } from '@tanstack/react-table';
import {
    ArrowRight,
    Bell,
    CalendarClock,
    CheckCircle2,
    Clock,
    Eye,
    FileText,
    Link2,
    MapPin,
    QrCode,
    Receipt,
    RefreshCw,
    Send,
    Store,
    Trash2,
    Upload,
    Wallet,
} from 'lucide-react';
import { ExpenseReceipt, Transaction } from '@/types';
import {
    authorizePayment,
    completeEmployeeKyc,
    createExpenseReceipt,
    deleteExpenseReceipt,
    fetchAllocations,
    fetchNotifications,
    fetchPolicies,
    fetchReferenceData,
    fetchTransactions,
    fetchWallets,
    linkExpenseReceiptToTxn,
    markAllNotificationsRead,
    markNotificationRead,
    submitExpenseReceiptReport,
} from '@/api';
import { useAuthStore, useDbStore, useToastStore } from '@/store';
import { formatINR } from '@/utils/currency';
import { daysUntil, formatDateIN, formatDateTimeIN } from '@/utils/dates';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Modal, Select } from '@/components/ui/Primitives';
import {
    EmptyState,
    FileUploader,
    QRScannerMock,
    ReasonCodeChip,
    RuleCheckAnimation,
    StatCard,
    StatusBadge,
    UploadedFileMeta,
} from '@/components/shared/SharedComponents';
import { DataTable } from '@/components/shared/DataTable';

const EmployeeKycModal: React.FC = () => {
    const { users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const hydrateFromServer = useDbStore((s) => s.hydrateFromServer);
    const pushToast = useToastStore((s) => s.pushToast);
    const me = users.find((u) => u.id === currentUserId);
    const [pan, setPan] = React.useState('');
    const [aadhaarLast4, setAadhaarLast4] = React.useState('');
    const [govtId, setGovtId] = React.useState('');
    const [dob, setDob] = React.useState('');
    const [submitting, setSubmitting] = React.useState(false);

    if (!me || me.role !== 'employee' || me.kycStatus === 'verified') return null;

    const submit = async () => {
        if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan.trim().toUpperCase())) {
            pushToast({ title: 'Invalid PAN', description: 'Enter a valid 10-character PAN.', variant: 'error' });
            return;
        }
        if (!dob) {
            pushToast({ title: 'Date of Birth Required', variant: 'error' });
            return;
        }
        if (!/^\d{4}$/.test(aadhaarLast4.trim()) && !govtId.trim()) {
            pushToast({ title: 'Identity Reference Required', description: 'Enter Aadhaar last 4 digits or a government ID.', variant: 'error' });
            return;
        }
        setSubmitting(true);
        try {
            await completeEmployeeKyc({
                pan: pan.trim().toUpperCase(),
                aadhaarLast4: aadhaarLast4.trim() || undefined,
                govtId: govtId.trim() || undefined,
                dob,
            });
            await hydrateFromServer();
            pushToast({ title: 'KYC Completed', description: 'Your wallet and policy-bound spending are now unlocked.', variant: 'success' });
        } catch (e: any) {
            pushToast({ title: 'KYC Failed', description: e?.message || 'Unable to complete KYC.', variant: 'error' });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            open
            onClose={() => undefined}
            title="Complete KYC to Access Your Wallet"
            subtitle="Your organisation added you with Pending KYC. Submit these details once to unlock your employee wallet and policy-bound spending."
        >
            <div className="space-y-3">
                <Input
                    label="PAN *"
                    value={pan}
                    maxLength={10}
                    onChange={(e) => setPan(e.target.value.toUpperCase())}
                    placeholder="ABCDE1234F"
                />
                <div className="grid sm:grid-cols-2 gap-3">
                    <Input
                        label="Aadhaar Last 4 Digits"
                        value={aadhaarLast4}
                        maxLength={4}
                        inputMode="numeric"
                        onChange={(e) => setAadhaarLast4(e.target.value.replace(/\D/g, ''))}
                        placeholder="1234"
                    />
                    <Input
                        label="Government ID (alternative)"
                        value={govtId}
                        onChange={(e) => setGovtId(e.target.value)}
                        placeholder="Passport / Voter ID / DL"
                    />
                </div>
                <Input label="Date of Birth *" type="date" value={dob} onChange={(e) => setDob(e.target.value)} />
                <div className="rounded-control bg-surface-subtle p-3 text-[11px] text-ink-muted">
                    This is a development KYC check. No external identity provider is contacted and no Aadhaar number is stored.
                </div>
                <div className="flex justify-end">
                    <Button loading={submitting} onClick={() => void submit()}>
                        Submit KYC &amp; Unlock Wallet
                    </Button>
                </div>
            </div>
        </Modal>
    );
};

export const EmployeeDashboard: React.FC = () => {
    const { allocations, transactions, users, notifications } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);
    const navigate = useNavigate();

    React.useEffect(() => {
        void fetchAllocations();
        void fetchTransactions();
    }, []);

    React.useEffect(() => {
        if (me?.role) void fetchNotifications(me.role);
    }, [me?.role]);

    if (!me) return null;

    const myAllocs = allocations
        .filter((a) => a.assigneeId === me.id && a.status === 'active')
        .sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());
    const myTxns = transactions
        .filter((t) => t.actorId === me.id)
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    const totalLeft = myAllocs.reduce((s, a) => s + a.remainingInr, 0);
    const nextExpiry = myAllocs[0] ? daysUntil(myAllocs[0].expiresAt) : 0;
    const blockedCount = myTxns.filter((t) => t.decision === 'declined').length;
    const recentTxns = myTxns.slice(0, 5);

    const myNotifications = notifications
        .filter((n) => n.targetRoles.includes(me.role))
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    const unreadNotifications = myNotifications.filter((n) => !n.read);
    const recentNotifications = myNotifications.slice(0, 4);

    return (
        <div>
            <EmployeeKycModal />
            <PageHeader
                title={`Welcome, ${me.name}`}
                breadcrumbs={['Employee', 'Dashboard']}
                action={
                    <div className="flex flex-wrap gap-2">
                        <Link to="/employee/pay"><Button><QrCode className="w-4 h-4" /> Pay with e₹</Button></Link>
                    </div>
                }
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <StatCard title="Available Tagged e₹" value={formatINR(totalLeft)} isMoney icon={<Wallet className="w-5 h-5" />} onClick={() => navigate('/employee/wallet')} />
                <StatCard title="Days Until Auto-Refund" value={`${nextExpiry} days`} icon={<RefreshCw className="w-5 h-5" />} subtitle="Unspent sweeps back to Treasury" />
                <StatCard title="My Transactions" value={myTxns.length} icon={<QrCode className="w-5 h-5" />} subtitle={`${blockedCount} rule-blocked`} onClick={() => navigate('/employee/transactions')} />
                <StatCard title="Unread Alerts" value={unreadNotifications.length} icon={<Bell className="w-5 h-5" />} subtitle={`${myNotifications.length} total notifications`} onClick={() => navigate('/app/notifications')} />
            </div>

            <Card className="p-5 mb-6">
                <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold">My Active Tagged Funds</h3>
                    <Link to="/employee/wallet" className="text-xs font-semibold text-brand-royal dark:text-brand-mint inline-flex items-center gap-1 hover:underline">
                        Manage <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                </div>
                {myAllocs.length === 0 ? (
                    <p className="text-xs text-ink-muted">No active tagged e₹ allocations assigned to you right now.</p>
                ) : (
                    <div className="space-y-3">
                        {myAllocs.map((a) => (
                            <div key={a.id} className="p-4 rounded-card bg-surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div>
                                    <p className="font-bold text-sm">{a.policyName}</p>
                                    <p className="text-xs text-ink-muted">
                                        Expires {formatDateIN(a.expiresAt)} • {a.autoRefundScheduled ? 'Auto-refund enabled' : 'Manual release'}
                                    </p>
                                </div>
                                <div className="text-right">
                                    <p className="text-lg font-extrabold tabular-nums">{formatINR(a.remainingInr)} <span className="text-xs font-normal text-ink-muted">/ {formatINR(a.amountInr)}</span></p>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </Card>

            <div className="grid lg:grid-cols-2 gap-4">
                <Card className="p-5">
                    <div className="flex items-center justify-between mb-1">
                        <h3 className="text-sm font-bold">Recent Transactions</h3>
                        <Link to="/employee/transactions" className="text-xs font-semibold text-brand-royal dark:text-brand-mint inline-flex items-center gap-1 hover:underline">
                            View all <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                    </div>
                    {recentTxns.length === 0 ? (
                        <p className="text-xs text-ink-muted py-6 text-center">No transactions yet. Your e₹ payments will appear here.</p>
                    ) : (
                        <div className="divide-y divide-line-subtle">
                            {recentTxns.map((t) => (
                                <Link
                                    key={t.id}
                                    to="/employee/transactions"
                                    className="flex items-center justify-between gap-3 py-2.5 -mx-2 px-2 rounded-control hover:bg-surface-subtle transition"
                                >
                                    <div className="min-w-0">
                                        <p className="text-sm font-semibold truncate">{t.counterpartyName}</p>
                                        <p className="text-[11px] text-ink-muted flex items-center gap-1">
                                            <Clock className="w-3 h-3" /> {t.voucherNo} • {formatDateTimeIN(t.timestamp)}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <span className="text-sm font-bold tabular-nums">{formatINR(t.amountInr)}</span>
                                        <StatusBadge status={t.decision} />
                                    </div>
                                </Link>
                            ))}
                        </div>
                    )}
                </Card>

                <Card className="p-5">
                    <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2">
                            <h3 className="text-sm font-bold">Notifications</h3>
                            {unreadNotifications.length > 0 && (
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand-blue/10 text-brand-royal dark:text-brand-mint font-semibold">
                                    {unreadNotifications.length} unread
                                </span>
                            )}
                        </div>
                        <Link to="/app/notifications" className="text-xs font-semibold text-brand-royal dark:text-brand-mint inline-flex items-center gap-1 hover:underline">
                            View all <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                    </div>
                    {recentNotifications.length === 0 ? (
                        <p className="text-xs text-ink-muted py-6 text-center">You're all caught up — no notifications.</p>
                    ) : (
                        <div className="divide-y divide-line-subtle">
                            {recentNotifications.map((n) => (
                                <div key={n.id} className={`flex items-start justify-between gap-3 py-2.5 ${n.read ? 'opacity-70' : ''}`}>
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${n.read ? 'bg-ink-muted' : 'bg-brand-mint'}`} />
                                            <p className="text-sm font-semibold truncate">{n.title}</p>
                                        </div>
                                        <p className="text-xs text-ink-secondary mt-0.5">{n.message}</p>
                                        <p className="text-[11px] text-ink-muted mt-0.5">{formatDateTimeIN(n.timestamp)}</p>
                                    </div>
                                    <Button size="sm" variant="secondary" onClick={() => void markNotificationRead(n.id, !n.read)}>
                                        {n.read ? 'Mark Unread' : 'Mark Read'}
                                    </Button>
                                </div>
                            ))}
                        </div>
                    )}
                    {unreadNotifications.length > 0 && (
                        <div className="mt-3 pt-3 border-t border-line-subtle flex justify-end">
                            <Button size="sm" variant="secondary" onClick={() => void markAllNotificationsRead(me.role)}>
                                Mark All Read
                            </Button>
                        </div>
                    )}
                </Card>
            </div>
        </div>
    );
};

export const EmployeeWallet: React.FC = () => {
    const { allocations, policies, users, wallets, referenceData } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);

    React.useEffect(() => {
        void fetchAllocations();
        void fetchPolicies();
        void fetchWallets();
        void fetchReferenceData();
    }, []);

    if (!me) return null;

    const myWallet = wallets.find((w) => w.ownerType === 'employee' && w.ownerId === me.id);
    const myAllocs = allocations.filter((a) => a.assigneeId === me.id);
    const activeAllocs = myAllocs.filter((a) => a.status === 'active');
    const totalRemaining = activeAllocs.reduce((sum, a) => sum + a.remainingInr, 0);

    const mccMap = new Map(referenceData.mccCatalog.map((m) => [m.code, m.label.split('(')[0].trim()]));

    const triggerLabelMap: Record<string, string> = {
        none: 'Instant QR / POS payment',
        milestone: 'Requires verified milestone',
        invoice: 'Requires GST invoice verification',
        goods_receipt: 'Requires Goods Receipt Note (GRN)',
    };

    return (
        <div className="space-y-6">
            <EmployeeKycModal />
            <PageHeader
                title="My Wallet & Purpose-Bound Tags"
                breadcrumbs={['Employee', 'My Wallet']}
                action={
                    activeAllocs.length > 0 ? (
                        <Link to="/employee/pay">
                            <Button><QrCode className="w-4 h-4" /> Pay with e₹</Button>
                        </Link>
                    ) : undefined
                }
            />

            {/* Wallet Summary Banner */}
            <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-brand-blue/20">
                <div className="space-y-1">
                    <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                            My e₹ Wallet
                        </span>
                        {myWallet && (
                            <StatusBadge
                                status={myWallet.frozen ? 'suspended' : 'active'}
                                label={myWallet.frozen ? 'Frozen' : 'Active'}
                            />
                        )}
                    </div>
                    <p className="text-3xl font-extrabold tabular-nums">
                        {formatINR(totalRemaining)}
                        <span className="text-xs font-normal text-ink-muted ml-2">
                            available across {activeAllocs.length} active tag{activeAllocs.length === 1 ? '' : 's'}
                        </span>
                    </p>
                    {myWallet && (
                        <p className="text-xs font-mono text-ink-muted">
                            Wallet ID: {myWallet.id} • Ref: {myWallet.externalRef}
                        </p>
                    )}
                </div>
                {activeAllocs.length > 0 && (
                    <Link to="/employee/pay" className="shrink-0">
                        <Button variant="secondary"><QrCode className="w-4 h-4" /> Scan &amp; Pay</Button>
                    </Link>
                )}
            </Card>

            {myAllocs.length === 0 ? (
                <EmptyState
                    icon={<Wallet className="w-6 h-6" />}
                    title="No Tagged Allocations"
                    description="Ask Finance to issue a purpose-bound e₹ allocation to your wallet."
                />
            ) : (
                <div className="space-y-4">
                    {myAllocs.map((a) => {
                        const pol = policies.find((p) => p.id === a.policyId);
                        const spentInr = Math.max(0, Number(a.spentInr) || a.amountInr - a.remainingInr);
                        const pctLeft = a.amountInr > 0 ? Math.min(100, Math.round((a.remainingInr / a.amountInr) * 100)) : 0;
                        const daysLeft = daysUntil(a.expiresAt);
                        const allowedMccs = pol?.rules.where.allowedMccs || [];
                        const allowedLocations = pol?.rules.where.allowedLocations || [];
                        const merchantAllowlist = pol?.rules.where.merchantAllowlist || [];
                        const triggerType = pol?.rules.trigger.type || 'none';

                        return (
                            <Card key={a.id} className="p-5 space-y-4">
                                {/* Card Header */}
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="text-base font-bold text-ink-primary">{a.policyName}</h3>
                                            <StatusBadge status={a.status} />
                                        </div>
                                        <p className="text-xs text-ink-muted mt-0.5">
                                            Tag ID: <span className="font-mono">{a.id}</span>
                                        </p>
                                    </div>
                                    <div className="text-left sm:text-right">
                                        <p className="text-2xl font-extrabold tabular-nums text-ink-primary">
                                            {formatINR(a.remainingInr)}
                                        </p>
                                        <p className="text-xs text-ink-muted tabular-nums">
                                            of {formatINR(a.amountInr)} issued ({formatINR(spentInr)} spent)
                                        </p>
                                    </div>
                                </div>

                                {/* Progress Bar */}
                                <div className="space-y-1">
                                    <div className="w-full h-2.5 bg-surface-subtle rounded-full overflow-hidden">
                                        <div className="h-full bg-brand-gradient transition-all" style={{ width: `${pctLeft}%` }} />
                                    </div>
                                    <div className="flex justify-between text-[11px] text-ink-muted">
                                        <span>{pctLeft}% remaining</span>
                                        <span>{a.status === 'active' ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left` : `Ended ${formatDateIN(a.expiresAt)}`}</span>
                                    </div>
                                </div>

                                {a.refundStatus && a.refundStatus !== 'PENDING' && (
                                    <div className="flex flex-wrap items-center gap-2 rounded-control border border-line-subtle bg-surface-subtle px-3 py-2 text-xs">
                                        <span className="font-semibold text-ink-secondary">Treasury refund:</span>
                                        <span className="font-medium text-ink-primary">{a.refundStatus.replace(/_/g, ' ')}</span>
                                        {(a.refundedInr || 0) > 0 && (
                                            <span className="text-ink-muted">• {formatINR(a.refundedInr || 0)} recovered by company</span>
                                        )}
                                    </div>
                                )}

                                {/* Friendly Visual Rule Summary */}
                                {pol && (
                                    <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-line-subtle text-xs">
                                        <div className="p-3 rounded-control bg-surface-subtle space-y-1.5">
                                            <p className="font-semibold text-ink-secondary flex items-center gap-1.5">
                                                <Store className="w-3.5 h-3.5 text-brand-blue" />
                                                Where You Can Spend
                                            </p>
                                            <div className="flex flex-wrap gap-1.5">
                                                {allowedMccs.map((code) => (
                                                    <span
                                                        key={code}
                                                        className="px-2 py-0.5 rounded-full bg-surface border border-line-subtle text-[11px] font-medium text-ink-primary"
                                                    >
                                                        {mccMap.get(code) || `Category ${code}`}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="p-3 rounded-control bg-surface-subtle space-y-1.5">
                                            <p className="font-semibold text-ink-secondary flex items-center gap-1.5">
                                                <MapPin className="w-3.5 h-3.5 text-brand-blue" />
                                                Valid Locations{merchantAllowlist.length > 0 ? ' & Merchants' : ''}
                                            </p>
                                            <div className="flex flex-wrap gap-1.5">
                                                {allowedLocations.map((loc) => (
                                                    <span
                                                        key={loc}
                                                        className="px-2 py-0.5 rounded-full bg-surface border border-line-subtle text-[11px] font-medium text-ink-primary"
                                                    >
                                                        {loc}
                                                    </span>
                                                ))}
                                                {merchantAllowlist.map((m) => (
                                                    <span
                                                        key={m}
                                                        className="px-2 py-0.5 rounded-full bg-brand-blue/10 border border-brand-blue/20 text-[11px] font-medium text-brand-blue"
                                                    >
                                                        {m}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="p-3 rounded-control bg-surface-subtle space-y-1">
                                            <p className="font-semibold text-ink-secondary flex items-center gap-1.5">
                                                <CalendarClock className="w-3.5 h-3.5 text-brand-blue" />
                                                Validity &amp; Expiry
                                            </p>
                                            <p className="text-ink-primary font-medium">
                                                Valid until {formatDateIN(a.expiresAt)}
                                            </p>
                                            <p className="text-[11px] text-ink-muted">
                                                Unused balance automatically returns to company treasury on expiry.
                                            </p>
                                        </div>

                                        <div className="p-3 rounded-control bg-surface-subtle space-y-1">
                                            <p className="font-semibold text-ink-secondary flex items-center gap-1.5">
                                                <Receipt className="w-3.5 h-3.5 text-brand-blue" />
                                                Payment &amp; Receipt Rule
                                            </p>
                                            <p className="text-ink-primary font-medium flex items-center gap-1.5">
                                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                                {triggerLabelMap[triggerType] || triggerType}
                                            </p>
                                            <p className="text-[11px] text-ink-muted">
                                                {pol.rules.trigger.requiresProof
                                                    ? 'Please upload receipt/invoice after paying.'
                                                    : 'Receipt upload is optional.'}
                                            </p>
                                        </div>
                                    </div>
                                )}

                                {a.status === 'active' && (
                                    <div className="flex justify-end pt-1">
                                        <Link to="/employee/pay">
                                            <Button size="sm"><QrCode className="w-3.5 h-3.5" /> Pay with This Tag</Button>
                                        </Link>
                                    </div>
                                )}
                            </Card>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export const PayWithRules: React.FC = () => {
    const { allocations, users, referenceData, policies } = useDbStore();
    const { demoQrMerchants, locationOptions, geofenceTestLocations } = referenceData;
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const actor = users.find((u) => u.id === currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchAllocations();
        void fetchReferenceData();
    }, []);

    const myActiveAllocs = allocations.filter((a) => a.assigneeId === actor?.id && a.status === 'active');
    const [selectedAllocId, setSelectedAllocId] = React.useState(myActiveAllocs[0]?.id || '');
    const activeAlloc = myActiveAllocs.find((a) => a.id === selectedAllocId) || myActiveAllocs[0];
    const activePolicy = activeAlloc ? policies.find((p) => p.id === activeAlloc.policyId) : undefined;
    const [selectedMerchant, setSelectedMerchant] = React.useState(
        demoQrMerchants[0] || { id: '', merchantName: '', mcc: '', location: '', suggestedAmount: 0 }
    );
    const [amountInr, setAmountInr] = React.useState(demoQrMerchants[0]?.suggestedAmount || 0);
    const [location, setLocation] = React.useState(demoQrMerchants[0]?.location || '');
    const [idemKey, setIdemKey] = React.useState(() => `idem-pay-${Date.now()}`);
    const [loading, setLoading] = React.useState(false);
    const [resultTxn, setResultTxn] = React.useState<Transaction | null>(null);
    const [scannerOpen, setScannerOpen] = React.useState(false);
    const [scanError, setScanError] = React.useState<string | null>(null);
    const [merchantChosen, setMerchantChosen] = React.useState(false);
    const [scannedQrPayload, setScannedQrPayload] = React.useState('');
    const [triggerReference, setTriggerReference] = React.useState('');
    const videoRef = React.useRef<HTMLVideoElement>(null);
    const streamRef = React.useRef<MediaStream | null>(null);

    const selectMerchant = (m: typeof selectedMerchant) => {
        setSelectedMerchant(m);
        setAmountInr(m.suggestedAmount);
        setLocation(m.location);
        setIdemKey(`idem-pay-${Date.now()}`);
        setResultTxn(null);
        setMerchantChosen(true);
    };

    const applyScannedValue = (raw: string) => {
        const normalized = raw.trim();
        setScannedQrPayload(normalized);
        let merchant: typeof selectedMerchant | undefined = demoQrMerchants.find(
            (m) => normalized.includes(m.id) || normalized.includes(m.merchantName)
        );
        if (!merchant) {
            try {
                const parsed = JSON.parse(normalized);
                const name = typeof parsed.merchantName === 'string' ? parsed.merchantName : parsed.name;
                if (typeof name === 'string' && name.trim()) {
                    merchant =
                        demoQrMerchants.find((m) => m.merchantName.toLowerCase() === name.toLowerCase()) || {
                            id: '',
                            merchantName: name,
                            mcc: typeof parsed.mcc === 'string' ? parsed.mcc : typeof parsed.mc === 'string' ? parsed.mc : '',
                            location: typeof parsed.location === 'string' ? parsed.location : locationOptions[0] || '',
                            suggestedAmount: Number(parsed.amount) || Number(parsed.am) || 0,
                            merchantVpa:
                                typeof parsed.merchantVpa === 'string'
                                    ? parsed.merchantVpa
                                    : typeof parsed.pa === 'string'
                                      ? parsed.pa
                                      : undefined,
                        };
                }
            } catch {
                // Not a JSON payload; fall through to the unrecognised message.
            }
        }
        if (!merchant) {
            setScanError(`Unrecognised QR payload: ${normalized.slice(0, 80)}`);
            return;
        }
        selectMerchant(merchant);
        setScannerOpen(false);
    };

    React.useEffect(() => {
        if (!scannerOpen) return;
        let cancelled = false;
        let timer: number | undefined;
        setScanError(null);

        const start = async () => {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
                if (cancelled) {
                    stream.getTracks().forEach((t) => t.stop());
                    return;
                }
                streamRef.current = stream;
                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                    await videoRef.current.play();
                }
                const Detector = (window as any).BarcodeDetector;
                if (!Detector) {
                    setScanError('Live QR detection is not supported in this browser. Upload a QR image or pick a merchant below.');
                    return;
                }
                const detector = new Detector({ formats: ['qr_code'] });
                const tick = async () => {
                    if (cancelled) return;
                    const video = videoRef.current;
                    if (video && video.readyState >= 2) {
                        try {
                            const codes = await detector.detect(video);
                            if (codes?.length) {
                                applyScannedValue(String(codes[0].rawValue));
                                return;
                            }
                        } catch {
                            // Ignore frame-level detection errors and keep scanning.
                        }
                    }
                    timer = window.setTimeout(tick, 350);
                };
                void tick();
            } catch {
                if (!cancelled) {
                    setScanError('Camera unavailable or permission denied. Upload a QR image or pick a merchant below.');
                }
            }
        };

        void start();
        return () => {
            cancelled = true;
            if (timer) window.clearTimeout(timer);
            streamRef.current?.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scannerOpen]);

    const handleQrImage = async (file?: File) => {
        if (!file) return;
        const Detector = (window as any).BarcodeDetector;
        if (!Detector) {
            setScanError('QR image decoding is not supported in this browser. Pick a merchant below.');
            return;
        }
        try {
            const bitmap = await createImageBitmap(file);
            const codes = await new Detector({ formats: ['qr_code'] }).detect(bitmap);
            bitmap.close();
            if (!codes?.length) {
                setScanError('No QR code found in that image.');
                return;
            }
            applyScannedValue(String(codes[0].rawValue));
        } catch {
            setScanError('Could not read that QR image.');
        }
    };

    React.useEffect(() => {
        if (!activeAlloc && myActiveAllocs[0]) {
            setSelectedAllocId(myActiveAllocs[0].id);
        }
    }, [activeAlloc, myActiveAllocs]);

    React.useEffect(() => {
        if (!selectedMerchant.id && demoQrMerchants[0]) {
            setSelectedMerchant(demoQrMerchants[0]);
            setAmountInr(demoQrMerchants[0].suggestedAmount);
            setLocation(demoQrMerchants[0].location);
        }
    }, [demoQrMerchants, selectedMerchant.id]);

    const scannerModal = (
        <Modal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            title="Scan Merchant QR"
            subtitle="Point your camera at the merchant's e₹ QR code, upload a QR image, or pick a simulated merchant."
        >
            <div className="space-y-4">
                <div className="relative aspect-video overflow-hidden rounded-card border border-brand-blue/40 bg-slate-950">
                    <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
                    <div className="pointer-events-none absolute inset-8 rounded-card border-2 border-brand-mint/80" />
                </div>
                {scanError && (
                    <p className="text-xs font-medium text-[var(--status-danger-text)]">{scanError}</p>
                )}
                <label className="block text-xs font-semibold text-ink-secondary">
                    Upload QR image
                    <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                            void handleQrImage(e.target.files?.[0]);
                            e.target.value = '';
                        }}
                        className="mt-1.5 block w-full rounded-control border border-line-strong bg-[var(--bg-input)] px-3 py-2 text-xs text-ink-primary file:mr-3 file:rounded file:border-0 file:bg-brand-blue file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-white"
                    />
                </label>
            </div>
        </Modal>
    );

    if (!activeAlloc) {
        return (
            <div>
                <EmployeeKycModal />
                <PageHeader title="Pay with Programmable e₹" subtitle="No active allocation available." breadcrumbs={['Employee', 'Pay']} />
                <Card className="w-full p-5 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="text-sm font-semibold text-ink-primary">Scan a merchant QR</p>
                            <p className="text-xs text-ink-muted">Open the camera and scan an e₹ QR to start a payment.</p>
                        </div>
                        <Button variant="secondary" onClick={() => setScannerOpen(true)}>
                            <QrCode className="w-4 h-4" /> Scan QR
                        </Button>
                    </div>

                    {merchantChosen ? (
                        <div className="rounded-card border border-brand-blue/40 bg-surface p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <p className="text-sm font-bold text-ink-primary">{selectedMerchant.merchantName}</p>
                                    <p className="text-xs text-ink-muted">
                                        MCC {selectedMerchant.mcc || '—'} • {location || selectedMerchant.location}
                                    </p>
                                </div>
                                <span className="rounded-full bg-brand-mint/20 px-2.5 py-1 text-[11px] font-semibold text-ink-primary">
                                    QR scanned
                                </span>
                            </div>
                            <div className="grid sm:grid-cols-2 gap-3">
                                <Input
                                    label="Amount (₹ Test Money)"
                                    type="number"
                                    value={amountInr || ''}
                                    onChange={(e) => setAmountInr(Number(e.target.value))}
                                />
                                <Select label="Terminal Location" value={location} onChange={(e) => setLocation(e.target.value)}>
                                    {locationOptions.filter((l) => l !== 'Pan-India').map((l) => (
                                        <option key={l} value={l}>{l}</option>
                                    ))}
                                    {geofenceTestLocations.map((l) => (
                                        <option key={l} value={l}>{l} (Outside Geofence Test)</option>
                                    ))}
                                </Select>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button disabled title="Request an active e₹ tag from Finance to pay">
                                    Pay with e₹
                                </Button>
                                <Link to="/employee/wallet">
                                    <Button variant="secondary">Request e₹ Tag</Button>
                                </Link>
                            </div>
                            <p className="text-xs text-[var(--status-warning-text)]">
                                No active e₹ tag is available yet. Ask Finance to issue one, then return here to complete the payment.
                            </p>
                        </div>
                    ) : (
                        <EmptyState
                            icon={<QrCode className="w-6 h-6" />}
                            title="No Active e₹ Tag Available"
                            description="Scan a merchant QR to see the payment option, then request Finance to issue an active tagged allocation."
                        />
                    )}
                </Card>
                {scannerModal}
            </div>
        );
    }

    const runPay = async (customKey?: string) => {
        if (!selectedMerchant.merchantName) {
            pushToast({ title: 'Select Merchant', description: 'Pick a merchant QR before authorizing.', variant: 'error' });
            return;
        }
        if (!Number.isFinite(amountInr) || amountInr <= 0) {
            pushToast({ title: 'Invalid Amount', description: 'Enter an amount greater than ₹0.', variant: 'error' });
            return;
        }
        setLoading(true);
        const keyToUse = customKey || (resultTxn ? `idem-pay-${Date.now()}` : idemKey);
        if (!customKey && resultTxn) {
            setIdemKey(keyToUse);
        }
        try {
            const res = await authorizePayment({
                allocationId: activeAlloc.id,
                ...(selectedMerchant.id && !selectedMerchant.id.startsWith('scanned-')
                    ? { merchantId: selectedMerchant.id }
                    : {}),
                merchantVpa: selectedMerchant.merchantVpa,
                merchantName: selectedMerchant.merchantName,
                qrMcc: selectedMerchant.mcc,
                qrPayload: scannedQrPayload || undefined,
                triggerReference: triggerReference.trim() || undefined,
                location,
                amountInr,
                idempotencyKey: keyToUse,
            });
            setResultTxn(res.data);
            pushToast({
                title: customKey
                    ? `Idempotency Replay (${res.data.voucherNo})`
                    : res.data.decision === 'passed'
                        ? 'e₹ Payment Authorized'
                        : `Declined: ${res.data.reasonCode}`,
                description: res.data.reasonExplanation,
                variant: res.data.decision === 'passed' ? 'success' : 'error',
            });
        } catch (e: any) {
            pushToast({ title: 'Payment Failed', description: e?.message || 'Unable to authorize payment.', variant: 'error' });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div>
            <EmployeeKycModal />
            <PageHeader
                title="Pay with Programmable e₹"
                breadcrumbs={['Employee', 'Pay']}
            />

            <Card className="w-full p-5 space-y-5">
                {myActiveAllocs.length > 1 && (
                    <Select label="Active Tagged Allocation" value={activeAlloc.id} onChange={(e) => setSelectedAllocId(e.target.value)}>
                        {myActiveAllocs.map((a) => (
                            <option key={a.id} value={a.id}>{a.policyName} — {formatINR(a.remainingInr)} remaining</option>
                        ))}
                    </Select>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-ink-muted">Choose a merchant QR or scan it with your camera.</p>
                    <Button variant="secondary" onClick={() => setScannerOpen(true)}>
                        <QrCode className="w-4 h-4" /> Scan QR
                    </Button>
                </div>

                <QRScannerMock
                    selectedId={selectedMerchant.id}
                    onSelect={(m) => {
                        setScannedQrPayload('');
                        selectMerchant(m);
                    }}
                />

                <div className="grid sm:grid-cols-2 gap-3">
                    <Input label="Amount (₹ Test Money)" type="number" value={amountInr || ''} onChange={(e) => setAmountInr(Number(e.target.value))} />
                    <Select label="Terminal Location" value={location} onChange={(e) => setLocation(e.target.value)}>
                        {locationOptions.filter((l) => l !== 'Pan-India').map((l) => (
                            <option key={l} value={l}>{l}</option>
                        ))}
                        {geofenceTestLocations.map((l) => (
                            <option key={l} value={l}>{l} (Outside Geofence Test)</option>
                        ))}
                    </Select>
                </div>

                {activePolicy && activePolicy.rules.trigger.type !== 'none' && (
                    <Input
                        label={`Trigger Reference (${activePolicy.rules.trigger.type.replace(/_/g, ' ')}) *`}
                        value={triggerReference}
                        onChange={(e) => setTriggerReference(e.target.value)}
                        hint="A verified milestone, invoice or goods-receipt reference is required for this policy."
                        placeholder="Milestone ID / invoice number / receipt ID"
                    />
                )}

                <div className="flex flex-wrap gap-2">
                    <Button loading={loading} onClick={() => runPay()}>
                        Authorize & Settle e₹
                    </Button>
                    {resultTxn && (
                        <Button variant="secondary" onClick={() => runPay(resultTxn.idempotencyKey)}>
                            Test Idempotency Replay
                        </Button>
                    )}
                </div>
            </Card>

            {scannerModal}
        </div>
    );
};

export const EmployeeTransactions: React.FC = () => {
    const { transactions, users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);
    const mine = me ? transactions.filter((t) => t.actorId === me.id) : [];
    const [selectedTxn, setSelectedTxn] = React.useState<Transaction | null>(null);

    React.useEffect(() => {
        void fetchTransactions();
    }, []);

    const columns: ColumnDef<Transaction>[] = [
        { accessorKey: 'voucherNo', header: 'Voucher' },
        { accessorKey: 'counterpartyName', header: 'Merchant' },
        { accessorKey: 'amountInr', header: 'Amount', cell: ({ row }) => formatINR(row.original.amountInr) },
        { accessorKey: 'decision', header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.decision} /> },
        { accessorKey: 'reasonCode', header: 'Rule Outcome', cell: ({ row }) => <ReasonCodeChip code={row.original.reasonCode} /> },
    ];

    return (
        <div>
            <PageHeader title="My Transactions" breadcrumbs={['Employee', 'Transactions']} />
            <DataTable data={mine} columns={columns} onRowClick={(t) => setSelectedTxn(t)} exportFilename="my-transactions.csv" />
            <Modal
                open={Boolean(selectedTxn)}
                onClose={() => setSelectedTxn(null)}
                title={`Voucher ${selectedTxn?.voucherNo}`}
                subtitle={selectedTxn?.counterpartyName}
            >
                {selectedTxn && (
                    <div className="space-y-4 text-sm">
                        <RuleCheckAnimation results={selectedTxn.ruleResults} />
                        <p className="text-xs text-ink-secondary">{selectedTxn.reasonExplanation}</p>
                    </div>
                )}
            </Modal>
        </div>
    );
};

const SAP_EXPENSE_TYPES = [
    'Airfare / Travel',
    'Hotel & Lodging',
    'Local Cab / Transit',
    'Client Meals & Dining',
    'Software & Cloud',
    'Office Supplies',
    'Other Business Expense',
];

const inferExpenseTypeFromMcc = (mcc?: string): string => {
    if (mcc === '4511') return 'Airfare / Travel';
    if (mcc === '7011') return 'Hotel & Lodging';
    if (mcc === '4121') return 'Local Cab / Transit';
    if (mcc === '5812' || mcc === '5814') return 'Client Meals & Dining';
    if (mcc === '5734' || mcc === '7372') return 'Software & Cloud';
    if (mcc === '5943' || mcc === '5111') return 'Office Supplies';
    return 'Other Business Expense';
};

export const EmployeeProofs: React.FC = () => {
    const { transactions, users, expenseReceipts } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchTransactions();
    }, []);

    const passedMine = React.useMemo(
        () => (me ? transactions.filter((t) => t.actorId === me.id && t.decision === 'passed') : []),
        [me, transactions]
    );
    const myReceipts = React.useMemo(
        () => (me ? expenseReceipts.filter((r) => r.userId === me.id) : []),
        [me, expenseReceipts]
    );

    const [mode, setMode] = React.useState<'standalone' | 'attach'>(passedMine.length > 0 ? 'attach' : 'standalone');
    const [rightTab, setRightTab] = React.useState<'receipts' | 'queue'>('receipts');
    const [txnId, setTxnId] = React.useState(passedMine[0]?.id || '');

    const [uploadedFile, setUploadedFile] = React.useState<UploadedFileMeta | null>(null);
    const [expenseType, setExpenseType] = React.useState<string>('Airfare / Travel');
    const [merchantName, setMerchantName] = React.useState('');
    const [receiptDate, setReceiptDate] = React.useState(() => new Date().toISOString().slice(0, 10));
    const [amountInr, setAmountInr] = React.useState<string>('');
    const [gstInr, setGstInr] = React.useState<string>('0');
    const [invoiceNumber, setInvoiceNumber] = React.useState('');
    const [paymentMethod, setPaymentMethod] = React.useState<'programmable_erupee' | 'out_of_pocket'>(
        passedMine.length > 0 ? 'programmable_erupee' : 'out_of_pocket'
    );
    const [notes, setNotes] = React.useState('');
    const [submitting, setSubmitting] = React.useState(false);

    const [linkSelection, setLinkSelection] = React.useState<Record<string, string>>({});
    const [previewReceipt, setPreviewReceipt] = React.useState<ExpenseReceipt | null>(null);

    React.useEffect(() => {
        if (passedMine.length === 0 && mode === 'attach') {
            setMode('standalone');
            setPaymentMethod('out_of_pocket');
        }
        if (passedMine.length > 0 && !passedMine.some((t) => t.id === txnId)) {
            setTxnId(passedMine[0].id);
        }
    }, [passedMine, txnId, mode]);

    const applyTxnToForm = (t: Transaction) => {
        setTxnId(t.id);
        setMode('attach');
        setMerchantName(t.counterpartyName);
        setReceiptDate(t.timestamp.slice(0, 10));
        setAmountInr(String(t.amountInr));
        setGstInr(String(t.gstInr || 0));
        setExpenseType(inferExpenseTypeFromMcc(t.mcc));
        setPaymentMethod('programmable_erupee');
    };

    React.useEffect(() => {
        if (mode === 'attach' && txnId) {
            const matched = passedMine.find((t) => t.id === txnId);
            if (matched) {
                setMerchantName((prev) => prev || matched.counterpartyName);
                setAmountInr((prev) => prev || String(matched.amountInr));
                setGstInr((prev) => (prev && prev !== '0' ? prev : String(matched.gstInr || 0)));
                setExpenseType(inferExpenseTypeFromMcc(matched.mcc));
                setReceiptDate(matched.timestamp.slice(0, 10));
                setPaymentMethod('programmable_erupee');
            }
        }
    }, [mode, txnId, passedMine]);

    const pendingProofTxns = passedMine.filter((t) => !t.proofUploaded);
    const availableCount = myReceipts.filter((r) => r.status === 'available').length;
    const submittedCount = myReceipts.filter((r) => r.status === 'submitted' || r.status === 'approved').length;
    const totalDocumentedInr = myReceipts.reduce((acc, r) => acc + r.amountInr, 0);
    const totalGstInr = myReceipts.reduce((acc, r) => acc + r.gstInr, 0);

    const handleSaveReceipt = async (submitImmediately: boolean) => {
        if (!uploadedFile?.fileName?.trim()) {
            pushToast({ title: 'Receipt File Required', description: 'Drop or select a PDF/JPG/PNG receipt before saving.', variant: 'error' });
            return;
        }
        const amt = Number(amountInr);
        const gst = Number(gstInr || 0);
        if (!merchantName.trim()) {
            pushToast({ title: 'Merchant Required', description: 'Enter the merchant or vendor name.', variant: 'error' });
            return;
        }
        if (!Number.isFinite(amt) || amt <= 0) {
            pushToast({ title: 'Invalid Amount', description: 'Enter a valid expense amount greater than ₹0.', variant: 'error' });
            return;
        }

        setSubmitting(true);
        try {
            const linkedTxnId = mode === 'attach' && txnId ? txnId : null;
            await createExpenseReceipt({
                transactionId: linkedTxnId,
                expenseType,
                merchantName: merchantName.trim(),
                receiptDate: receiptDate || new Date().toISOString().slice(0, 10),
                amountInr: amt,
                gstInr: Number.isFinite(gst) && gst >= 0 ? gst : 0,
                invoiceNumber: invoiceNumber.trim() || undefined,
                paymentMethod: linkedTxnId ? 'programmable_erupee' : paymentMethod,
                fileName: uploadedFile.fileName,
                fileSizeBytes: uploadedFile.fileSizeBytes,
                mimeType: uploadedFile.mimeType,
                previewDataUrl: uploadedFile.previewDataUrl ?? null,
                notes: notes.trim() || undefined,
                submitImmediately,
            });

            setUploadedFile(null);
            setInvoiceNumber('');
            setNotes('');
            if (mode === 'standalone') {
                setMerchantName('');
                setAmountInr('');
                setGstInr('0');
            }
            pushToast({
                title: submitImmediately
                    ? 'Expense Report Submitted'
                    : linkedTxnId
                        ? 'Proof Attached to e₹ Voucher'
                        : 'Receipt Saved to Available Receipts',
                description: `${uploadedFile.fileName} • ${merchantName.trim()} (${formatINR(amt)})`,
                variant: 'success',
            });
            setRightTab('receipts');
        } catch (e: any) {
            pushToast({ title: 'Upload Failed', description: e?.message || 'Unable to save receipt.', variant: 'error' });
        } finally {
            setSubmitting(false);
        }
    };

    const setGstRate = (pct: number) => {
        const amt = Number(amountInr);
        if (!Number.isFinite(amt) || amt <= 0) return;
        const calculated = pct === 0 ? 0 : Math.round((amt - amt / (1 + pct / 100)) * 100) / 100;
        setGstInr(String(calculated));
    };

    return (
        <div className="space-y-5">
            <PageHeader
                title="Receipt Proof & Expense Report"
                subtitle="Receipt Vault: capture invoices anytime, attach proofs to settled e₹ vouchers, or file reimbursement expense reports."
                breadcrumbs={['Employee', 'Proof Upload']}
            />

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                    title="Available Receipts"
                    value={String(availableCount)}
                    subtitle="Ready to link or submit"
                    icon={<Receipt className="w-4 h-4" />}
                />
                <StatCard
                    title="Pending e₹ Proofs"
                    value={String(pendingProofTxns.length)}
                    subtitle={pendingProofTxns.length > 0 ? 'Settled txns awaiting bill' : 'All settled txns documented'}
                    icon={<Upload className="w-4 h-4" />}
                />
                <StatCard
                    title="Submitted Reports"
                    value={String(submittedCount)}
                    subtitle="Filed to Finance audit queue"
                    icon={<Send className="w-4 h-4" />}
                />
                <StatCard
                    title="Documented Spend"
                    value={formatINR(totalDocumentedInr)}
                    subtitle={`Includes ${formatINR(totalGstInr)} GST ITC`}
                    icon={<FileText className="w-4 h-4" />}
                />
            </div>

            <div className="grid lg:grid-cols-12 gap-6 items-start">
                <Card className="lg:col-span-5 p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                        <div>
                            <h2 className="text-sm font-semibold text-ink-primary">Capture Receipt & Expense Entry</h2>
                            <p className="text-xs text-ink-muted">Upload bills anytime — with or without a prior e₹ payment</p>
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 p-1 rounded-control bg-surface-subtle border border-line-subtle">
                        <button
                            type="button"
                            onClick={() => {
                                setMode('standalone');
                                setPaymentMethod('out_of_pocket');
                            }}
                            className={`text-xs font-semibold py-2 px-3 rounded-control transition ${
                                mode === 'standalone'
                                    ? 'bg-surface text-brand-blue shadow-sm'
                                    : 'text-ink-secondary hover:text-ink-primary'
                            }`}
                        >
                            Available Receipt / Claim
                        </button>
                        <button
                            type="button"
                            disabled={passedMine.length === 0}
                            onClick={() => {
                                setMode('attach');
                                setPaymentMethod('programmable_erupee');
                                if (passedMine[0]) applyTxnToForm(passedMine[0]);
                            }}
                            className={`text-xs font-semibold py-2 px-3 rounded-control transition disabled:opacity-50 disabled:cursor-not-allowed ${
                                mode === 'attach'
                                    ? 'bg-surface text-brand-blue shadow-sm'
                                    : 'text-ink-secondary hover:text-ink-primary'
                            }`}
                        >
                            Link to e₹ Voucher ({passedMine.length})
                        </button>
                    </div>

                    {mode === 'standalone' && passedMine.length === 0 && (
                        <div className="rounded-control border border-blue-200 bg-blue-50/70 dark:bg-blue-950/20 dark:border-blue-900 px-3.5 py-2.5 text-xs text-ink-secondary">
                            No settled e₹ vouchers yet — upload receipts directly to your <strong>Available Receipts Vault</strong> and submit or link them whenever a payment settles.
                        </div>
                    )}

                    {mode === 'attach' && passedMine.length > 0 && (
                        <Select
                            label="Settled e₹ Voucher"
                            value={txnId}
                            onChange={(e) => {
                                const found = passedMine.find((t) => t.id === e.target.value);
                                if (found) applyTxnToForm(found);
                            }}
                        >
                            {passedMine.map((t) => (
                                <option key={t.id} value={t.id}>
                                    {t.voucherNo} — {t.counterpartyName} ({formatINR(t.amountInr)}) {t.proofUploaded ? '• Proof Attached' : '• Proof Missing'}
                                </option>
                            ))}
                        </Select>
                    )}

                    <FileUploader
                        label="Drag & drop receipt or click to browse"
                        fileName={uploadedFile?.fileName}
                        fileSizeBytes={uploadedFile?.fileSizeBytes}
                        previewDataUrl={uploadedFile?.previewDataUrl}
                        onUpload={(name) =>
                            setUploadedFile((prev) => ({
                                fileName: name,
                                fileSizeBytes: prev?.fileName === name ? prev.fileSizeBytes : 0,
                                mimeType: prev?.fileName === name ? prev.mimeType : '',
                                previewDataUrl: prev?.fileName === name ? prev.previewDataUrl : null,
                            }))
                        }
                        onFileSelect={(meta) => setUploadedFile(meta)}
                        onClear={() => setUploadedFile(null)}
                    />

                    <div className="grid sm:grid-cols-2 gap-3">
                        <Select
                            label="Expense Type"
                            value={expenseType}
                            onChange={(e) => setExpenseType(e.target.value)}
                        >
                            {SAP_EXPENSE_TYPES.map((type) => (
                                <option key={type} value={type}>{type}</option>
                            ))}
                        </Select>
                        <Input
                            label="Transaction Date"
                            type="date"
                            value={receiptDate}
                            onChange={(e) => setReceiptDate(e.target.value)}
                        />
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                        <Input
                            label="Merchant / Vendor Name"
                            value={merchantName}
                            onChange={(e) => setMerchantName(e.target.value)}
                            placeholder="e.g. IndiGo Airlines, Taj Lands End"
                        />
                        <Input
                            label="Tax Invoice / GST Bill No."
                            value={invoiceNumber}
                            onChange={(e) => setInvoiceNumber(e.target.value)}
                            placeholder="e.g. INV-2026-4418"
                        />
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                        <Input
                            label="Total Amount (₹)"
                            type="number"
                            min={1}
                            step="0.01"
                            value={amountInr}
                            onChange={(e) => setAmountInr(e.target.value)}
                            placeholder="e.g. 6450"
                        />
                        <div>
                            <Input
                                label="GST Component (₹)"
                                type="number"
                                min={0}
                                step="0.01"
                                value={gstInr}
                                onChange={(e) => setGstInr(e.target.value)}
                                placeholder="0"
                            />
                            <div className="flex items-center gap-1.5 mt-1.5">
                                {[0, 5, 12, 18].map((pct) => (
                                    <button
                                        key={pct}
                                        type="button"
                                        onClick={() => setGstRate(pct)}
                                        className="text-[10px] font-medium px-2 py-0.5 rounded bg-surface-subtle border border-line-subtle text-ink-secondary hover:text-brand-blue hover:border-brand-blue transition"
                                    >
                                        {pct}% GST
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {mode === 'standalone' && (
                        <Select
                            label="Payment Method"
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value as 'programmable_erupee' | 'out_of_pocket')}
                        >
                            <option value="out_of_pocket">Out-of-Pocket / Corporate Reimbursement</option>
                            <option value="programmable_erupee">Programmable e₹ Tag (Pre-Settlement Receipt)</option>
                        </Select>
                    )}

                    <Input
                        label="Business Purpose / Notes"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="e.g. Client site visit boarding pass & GST tax invoice"
                    />

                    <div className="flex flex-wrap gap-2.5 pt-1">
                        {mode === 'attach' ? (
                            <Button
                                className="flex-1"
                                loading={submitting}
                                onClick={() => void handleSaveReceipt(false)}
                            >
                                <Upload className="w-4 h-4" /> Attach Proof & Link Voucher
                            </Button>
                        ) : (
                            <>
                                <Button
                                    variant="secondary"
                                    className="flex-1"
                                    loading={submitting}
                                    onClick={() => void handleSaveReceipt(false)}
                                >
                                    <Upload className="w-4 h-4" /> Save to Available Receipts
                                </Button>
                                <Button
                                    className="flex-1"
                                    loading={submitting}
                                    onClick={() => void handleSaveReceipt(true)}
                                >
                                    <Send className="w-4 h-4" /> Save & Submit Report
                                </Button>
                            </>
                        )}
                    </div>
                </Card>

                <Card className="lg:col-span-7 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-3">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setRightTab('receipts')}
                                className={`px-3 py-1.5 rounded-control text-xs font-semibold transition ${
                                    rightTab === 'receipts'
                                        ? 'bg-brand-blue text-white'
                                        : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                                }`}
                            >
                                Available Receipts & Reports ({myReceipts.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setRightTab('queue')}
                                className={`px-3 py-1.5 rounded-control text-xs font-semibold transition ${
                                    rightTab === 'queue'
                                        ? 'bg-brand-blue text-white'
                                        : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                                }`}
                            >
                                Settled e₹ Proof Queue ({passedMine.length})
                            </button>
                        </div>
                        <span className="text-[11px] text-ink-muted">Receipt Store Sync</span>
                    </div>

                    {rightTab === 'receipts' ? (
                        myReceipts.length === 0 ? (
                            <EmptyState
                                icon={<Receipt className="w-6 h-6" />}
                                title="Your Receipt Vault is Empty"
                                description="Upload any receipt on the left to store it in Available Receipts, link it to a settled e₹ voucher, or submit an expense claim."
                            />
                        ) : (
                            <div className="space-y-3">
                                {myReceipts.map((r) => {
                                    const linkedTxn = r.transactionId
                                        ? passedMine.find((t) => t.id === r.transactionId)
                                        : undefined;
                                    const selectedLinkTxnId = linkSelection[r.id] || pendingProofTxns[0]?.id || passedMine[0]?.id || '';
                                    return (
                                        <div
                                            key={r.id}
                                            className="p-4 rounded-control border border-line-subtle bg-surface-subtle/40 space-y-3"
                                        >
                                            <div className="flex flex-wrap items-start justify-between gap-3">
                                                <div className="flex items-start gap-3 min-w-0">
                                                    {r.previewDataUrl ? (
                                                        <img
                                                            src={r.previewDataUrl}
                                                            alt={r.fileName}
                                                            className="w-12 h-12 rounded-control object-cover border border-line-subtle shrink-0 bg-surface"
                                                        />
                                                    ) : (
                                                        <div className="w-12 h-12 rounded-control bg-blue-50 dark:bg-blue-950/30 text-brand-blue flex items-center justify-center shrink-0 border border-line-subtle">
                                                            <FileText className="w-5 h-5" />
                                                        </div>
                                                    )}
                                                    <div className="min-w-0">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <p className="text-sm font-semibold text-ink-primary truncate">{r.merchantName}</p>
                                                            <StatusBadge
                                                                status={
                                                                    r.status === 'attached' || r.status === 'approved'
                                                                        ? 'approved'
                                                                        : r.status === 'submitted'
                                                                            ? 'submitted'
                                                                            : 'draft'
                                                                }
                                                                label={
                                                                    r.status === 'available'
                                                                        ? 'Available Receipt'
                                                                        : r.status === 'attached'
                                                                            ? 'Attached to e₹'
                                                                            : r.status === 'submitted'
                                                                                ? 'Submitted Report'
                                                                                : 'Approved'
                                                                }
                                                            />
                                                        </div>
                                                        <p className="text-xs text-ink-secondary mt-0.5">
                                                            {r.expenseType} • {formatDateIN(r.receiptDate)}
                                                            {r.invoiceNumber ? ` • Inv: ${r.invoiceNumber}` : ''}
                                                        </p>
                                                        <p className="text-[11px] text-ink-muted truncate mt-0.5">
                                                            File: {r.fileName}
                                                            {linkedTxn ? ` • Linked Voucher: ${linkedTxn.voucherNo}` : ''}
                                                        </p>
                                                    </div>
                                                </div>

                                                <div className="text-right shrink-0">
                                                    <p className="text-sm font-bold text-ink-primary">{formatINR(r.amountInr)}</p>
                                                    <p className="text-[11px] text-ink-muted">
                                                        {r.gstInr > 0 ? `GST ${formatINR(r.gstInr)}` : 'No GST'} •{' '}
                                                        {r.paymentMethod === 'programmable_erupee' ? 'e₹ Tag' : 'Out-of-Pocket'}
                                                    </p>
                                                </div>
                                            </div>

                                            {r.notes && (
                                                <p className="text-xs text-ink-secondary bg-surface px-3 py-1.5 rounded-control border border-line-subtle">
                                                    {r.notes}
                                                </p>
                                            )}

                                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => setPreviewReceipt(r)}
                                                    >
                                                        <Eye className="w-3.5 h-3.5" /> Inspect
                                                    </Button>

                                                    {r.status === 'available' && passedMine.length > 0 && (
                                                        <div className="flex items-center gap-1.5">
                                                            <select
                                                                value={selectedLinkTxnId}
                                                                onChange={(e) =>
                                                                    setLinkSelection((prev) => ({
                                                                        ...prev,
                                                                        [r.id]: e.target.value,
                                                                    }))
                                                                }
                                                                className="h-8 px-2 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs text-ink-primary"
                                                            >
                                                                {passedMine.map((t) => (
                                                                    <option key={t.id} value={t.id}>
                                                                        {t.voucherNo} ({t.counterpartyName})
                                                                    </option>
                                                                ))}
                                                            </select>
                                                            <Button
                                                                size="sm"
                                                                variant="secondary"
                                                                onClick={async () => {
                                                                    if (!selectedLinkTxnId) return;
                                                                    try {
                                                                        await linkExpenseReceiptToTxn(r.id, selectedLinkTxnId);
                                                                        pushToast({ title: 'Receipt Linked to Voucher', variant: 'success' });
                                                                    } catch (e: any) {
                                                                        pushToast({ title: 'Link Failed', description: e?.message || 'Unable to link receipt.', variant: 'error' });
                                                                    }
                                                                }}
                                                            >
                                                                <Link2 className="w-3.5 h-3.5" /> Link e₹
                                                            </Button>
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="flex items-center gap-2">
                                                    {(r.status === 'available' || r.status === 'attached') && (
                                                        <Button
                                                            size="sm"
                                                            onClick={async () => {
                                                                try {
                                                                    await submitExpenseReceiptReport(r.id);
                                                                    pushToast({ title: 'Expense Report Submitted', description: `${r.merchantName} sent for audit review.`, variant: 'success' });
                                                                } catch (e: any) {
                                                                    pushToast({ title: 'Submit Failed', description: e?.message || 'Unable to submit report.', variant: 'error' });
                                                                }
                                                            }}
                                                        >
                                                            <Send className="w-3.5 h-3.5" /> Submit Report
                                                        </Button>
                                                    )}
                                                    {(r.status === 'available' || r.status === 'attached') && (
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={async () => {
                                                                try {
                                                                    await deleteExpenseReceipt(r.id);
                                                                    pushToast({ title: 'Receipt Removed', variant: 'info' });
                                                                } catch (e: any) {
                                                                    pushToast({ title: 'Delete Failed', description: e?.message || 'Unable to delete receipt.', variant: 'error' });
                                                                }
                                                            }}
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5 text-red-500" />
                                                        </Button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )
                    ) : passedMine.length === 0 ? (
                        <EmptyState
                            icon={<CheckCircle2 className="w-6 h-6" />}
                            title="No Settled e₹ Vouchers Yet"
                            description="You can still upload and submit receipts under Available Receipts on the left — or pay with Programmable e₹ first and return here to match bills."
                        />
                    ) : (
                        <div className="space-y-3">
                            {passedMine.map((t) => (
                                <div
                                    key={t.id}
                                    className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-control border border-line-subtle bg-surface-subtle/40"
                                >
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span className="font-mono text-xs font-semibold text-ink-primary">{t.voucherNo}</span>
                                            <span className="text-sm font-medium text-ink-primary">{t.counterpartyName}</span>
                                            <StatusBadge status={t.proofUploaded ? 'active' : 'pending'} />
                                        </div>
                                        <p className="text-xs text-ink-muted mt-0.5">
                                            {formatDateIN(t.timestamp)} • {t.mccLabel} ({t.location})
                                            {t.proofFileName ? ` • File: ${t.proofFileName}` : ' • Proof Required'}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <span className="text-sm font-semibold text-ink-primary">{formatINR(t.amountInr)}</span>
                                        <Button
                                            size="sm"
                                            variant={t.proofUploaded ? 'outline' : 'primary'}
                                            onClick={() => applyTxnToForm(t)}
                                        >
                                            <Upload className="w-3.5 h-3.5" /> {t.proofUploaded ? 'Replace Proof' : 'Upload Proof'}
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </Card>
            </div>

            <Modal
                open={Boolean(previewReceipt)}
                onClose={() => setPreviewReceipt(null)}
                title={previewReceipt ? `${previewReceipt.merchantName} — Receipt Audit` : 'Receipt Preview'}
                subtitle={previewReceipt ? `${previewReceipt.fileName} • ${formatDateIN(previewReceipt.receiptDate)}` : undefined}
                maxWidth="max-w-2xl"
            >
                {previewReceipt && (
                    <div className="space-y-4">
                        {previewReceipt.previewDataUrl ? (
                            <div className="rounded-card border border-line-subtle bg-surface-subtle p-3 flex justify-center">
                                <img
                                    src={previewReceipt.previewDataUrl}
                                    alt={previewReceipt.fileName}
                                    className="max-h-80 w-auto object-contain rounded-control"
                                />
                            </div>
                        ) : (
                            <div className="rounded-card border border-line-subtle bg-surface-subtle p-6 flex flex-col items-center gap-2 text-center">
                                <FileText className="w-8 h-8 text-brand-blue" />
                                <p className="text-sm font-medium text-ink-primary">{previewReceipt.fileName}</p>
                                <p className="text-xs text-ink-muted">Document attached ({previewReceipt.mimeType || 'PDF / Receipt'})</p>
                            </div>
                        )}

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                            <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle">
                                <p className="text-ink-muted">Expense Type</p>
                                <p className="font-semibold text-ink-primary mt-0.5">{previewReceipt.expenseType}</p>
                            </div>
                            <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle">
                                <p className="text-ink-muted">Amount & GST</p>
                                <p className="font-semibold text-ink-primary mt-0.5">
                                    {formatINR(previewReceipt.amountInr)} ({formatINR(previewReceipt.gstInr)} GST)
                                </p>
                            </div>
                            <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle">
                                <p className="text-ink-muted">Payment Method</p>
                                <p className="font-semibold text-ink-primary mt-0.5">
                                    {previewReceipt.paymentMethod === 'programmable_erupee' ? 'Programmable e₹' : 'Out-of-Pocket'}
                                </p>
                            </div>
                        </div>

                        {previewReceipt.notes && (
                            <p className="text-xs text-ink-secondary bg-surface-subtle p-3 rounded-control border border-line-subtle">
                                <strong>Business Purpose:</strong> {previewReceipt.notes}
                            </p>
                        )}
                    </div>
                )}
            </Modal>
        </div>
    );
};
