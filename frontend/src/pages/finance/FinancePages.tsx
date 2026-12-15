import React from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ColumnDef } from '@tanstack/react-table';
import { ArrowUpRight, CheckCircle2, FileText, IndianRupee, Landmark, Lock, MessageSquareWarning, Plus, RefreshCw, Search, Store, Tags, Trash2, Users, Vault } from 'lucide-react';
import { Allocation, CompanyBill, EscrowDocument, EscrowRefund, EscrowReleaseRequest, ExpenseReceipt, Vendor, Wallet } from '@/types';
import {
    clawbackAllocation,
    createAllocation,
    createEscrow,
    createTreasuryTopupOrder,
    decideExpenseReceipt,
    fetchAllocationById,
    fetchAllocations,
    fetchBills,
    fetchEscrowById,
    fetchEscrows,
    fetchExpenseReceipts,
    fetchPolicies,
    fetchReferenceData,
    fetchTransactions,
    fetchUsers,
    fetchVendorById,
    fetchVendors,
    fetchWallets,
    approveEscrowRefundRequest,
    decideEscrowRelease,
    executeEscrowRefundRequest,
    executeEscrowRelease,
    fetchEscrowDocuments,
    fetchEscrowRefunds,
    fetchEscrowReleaseRequests,
    freezeEscrowDispute,
    fundEscrowAgreement,
    payCompanyBill,
    requestEscrowRefund,
    uploadEscrowDocument,
    resolveEscrowDispute,
    verifyMilestone,
    verifyTreasuryTopup,
} from '@/api';
import { useAuthStore, useDbStore, useToastStore } from '@/store';
import { buildDeclineCategoryData, buildSevenDayTrend } from '@/utils/analytics';
import { formatINR } from '@/utils/currency';
import { addDaysIso, daysUntil, formatDateIN } from '@/utils/dates';
import { ensureRazorpayLoaded } from '@/utils/razorpay';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Modal, Select } from '@/components/ui/Primitives';
import { ConfirmDialog, EmptyState, StatCard, StatusBadge } from '@/components/shared/SharedComponents';
import { DataTable } from '@/components/shared/DataTable';
import { OrgKybSetupModal } from '@/components/shared/OrgKybSetupModal';
import { CategoryBarChart, SpendAreaChart } from '@/components/charts/Charts';

export const FinanceDashboard: React.FC = () => {
    const { wallets, allocations, transactions, policies, escrows, settings, referenceData, orgs } = useDbStore();
    const activeOrgId = useAuthStore((s) => s.activeOrgId);
    const activeOrg = orgs.find((o) => o.id === activeOrgId);
    const needsKyb =
        !activeOrg ||
        activeOrg.kybStatus !== 'verified' ||
        !wallets.some((w) => w.walletType === 'ORG_POOL' && !w.frozen);
    const [kybOpen, setKybOpen] = React.useState(false);

    React.useEffect(() => {
        void fetchWallets();
        void fetchAllocations();
        void fetchTransactions();
        void fetchPolicies();
        void fetchEscrows();
        void fetchReferenceData();
    }, []);

    const thresholdDays = settings.expiringSoonThresholdDays || 7;
    const treasury = wallets.find((w) => w.ownerType === 'treasury')?.balanceInr || 0;
    const allocated = allocations.filter((a) => a.status === 'active').reduce((s, a) => s + a.amountInr, 0);
    const spent = transactions.filter((t) => t.decision === 'passed').reduce((s, t) => s + t.amountInr, 0);
    const declinedCount = transactions.filter((t) => t.decision === 'declined').length;
    const escrowLocked = escrows.reduce((s, e) => s + e.lockedAmountInr, 0);
    const activePoliciesCount = policies.filter((p) => p.status === 'active').length;
    const expiringSoon = allocations.filter((a) => a.status === 'active' && daysUntil(a.expiresAt) <= thresholdDays).length;

    const sevenDayTrend = React.useMemo(() => buildSevenDayTrend(transactions), [transactions]);
    const declineData = React.useMemo(
        () => buildDeclineCategoryData(transactions, referenceData.reasonCodeDocs),
        [transactions, referenceData.reasonCodeDocs]
    );

    return (
        <div>
            <PageHeader
                title="Finance & Treasury Command"
                breadcrumbs={['Finance', 'Dashboard']}
                action={
                    <div className="flex flex-wrap gap-2">
                        <Link to="/finance/allocations"><Button><Plus className="w-4 h-4" /> Issue Tagged e₹</Button></Link>
                    </div>
                }
            />
            {needsKyb && (
                <Card className="mb-5 border-brand-blue/40 bg-brand-blue/5 p-4">
                    <p className="text-sm font-bold text-ink-primary">KYB &amp; Treasury wallet setup required</p>
                    <p className="mt-1 text-xs text-ink-secondary">
                        Treasury, allocations and top-ups are locked until organisation KYB, bank account and the
                        PIN-protected Master Treasury wallet are configured.
                    </p>
                    <Button className="mt-3" size="sm" onClick={() => setKybOpen(true)}>
                        Complete KYB &amp; Add Bank Account
                    </Button>
                </Card>
            )}
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <StatCard title="Master Treasury Balance" value={formatINR(treasury)} isMoney icon={<Vault className="w-5 h-5" />} />
                <StatCard title="Active Allocated e₹" value={formatINR(allocated)} isMoney icon={<Tags className="w-5 h-5" />} subtitle={`Expiring within ${thresholdDays}d: ${expiringSoon} tag(s)`} />
                <StatCard title="Escrow Locked Vault" value={formatINR(escrowLocked)} isMoney icon={<Lock className="w-5 h-5" />} />
                <StatCard title="Active Policies" value={activePoliciesCount} icon={<CheckCircle2 className="w-5 h-5" />} subtitle={`${declinedCount} blocked txns (${formatINR(spent)} settled)`} />
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
                <Card className="p-5">
                    <h3 className="text-sm font-bold mb-3">7-Day e₹ Settlement Trend</h3>
                    <SpendAreaChart data={sevenDayTrend} />
                </Card>
                <Card className="p-5">
                    <h3 className="text-sm font-bold mb-3">Rule Declines by Category</h3>
                    <CategoryBarChart data={declineData} />
                </Card>
            </div>
            <OrgKybSetupModal open={kybOpen} onClose={() => setKybOpen(false)} />
        </div>
    );
};

export const ExpenseReportsPage: React.FC = () => {
    const { expenseReceipts } = useDbStore();
    const pushToast = useToastStore((s) => s.pushToast);
    const [processingId, setProcessingId] = React.useState<string | null>(null);
    const [rejecting, setRejecting] = React.useState<ExpenseReceipt | null>(null);
    const [rejectNote, setRejectNote] = React.useState('');

    React.useEffect(() => {
        void fetchExpenseReceipts();
    }, []);

    const submitted = expenseReceipts.filter((r) => r.status === 'submitted');
    const approved = expenseReceipts.filter((r) => r.status === 'approved');
    const rejected = expenseReceipts.filter((r) => r.status === 'rejected');
    const pendingAmount = submitted.reduce((sum, r) => sum + r.amountInr, 0);

    const handleDecision = async (receipt: ExpenseReceipt, decision: 'approved' | 'rejected', note?: string) => {
        setProcessingId(receipt.id);
        try {
            await decideExpenseReceipt(receipt.id, decision, note);
            pushToast({
                title: decision === 'approved' ? 'Expense Report Approved' : 'Expense Report Rejected',
                description: `${receipt.userName} • ${receipt.merchantName} (${formatINR(receipt.amountInr)})`,
                variant: decision === 'approved' ? 'success' : 'info',
            });
            setRejecting(null);
            setRejectNote('');
        } catch (e: any) {
            pushToast({ title: 'Review Failed', description: e?.message || 'Unable to record decision.', variant: 'error' });
        } finally {
            setProcessingId(null);
        }
    };

    const columns: ColumnDef<ExpenseReceipt>[] = [
        {
            accessorKey: 'userName',
            header: 'Employee',
            cell: ({ row }) => (
                <div>
                    <p className="font-semibold">{row.original.userName}</p>
                    <p className="text-[11px] text-ink-muted">{row.original.expenseType}</p>
                </div>
            ),
        },
        {
            accessorKey: 'merchantName',
            header: 'Merchant / Proof',
            cell: ({ row }) => (
                <div>
                    <p className="font-semibold">{row.original.merchantName}</p>
                    <p className="text-[11px] text-ink-muted truncate max-w-[220px]">
                        {row.original.invoiceNumber ? `${row.original.invoiceNumber} • ` : ''}
                        {row.original.fileName}
                    </p>
                </div>
            ),
        },
        { accessorKey: 'receiptDate', header: 'Receipt Date', cell: ({ row }) => formatDateIN(row.original.receiptDate) },
        { accessorKey: 'amountInr', header: 'Amount', cell: ({ row }) => <span className="tabular-nums font-bold">{formatINR(row.original.amountInr)}</span> },
        { accessorKey: 'status', header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.status} /> },
        {
            id: 'reviewer',
            header: 'Verified By',
            cell: ({ row }) => (
                <div className="text-xs">
                    <p className="font-semibold">{row.original.reviewedByName || '—'}</p>
                    {row.original.reviewedAt && <p className="text-[11px] text-ink-muted">{formatDateIN(row.original.reviewedAt)}</p>}
                    {row.original.reviewNote && <p className="text-[11px] text-ink-muted mt-1">{row.original.reviewNote}</p>}
                </div>
            ),
        },
        {
            id: 'actions',
            header: 'Verification',
            cell: ({ row }) => {
                if (row.original.status !== 'submitted') {
                    return <span className="text-[11px] text-ink-muted">No action required</span>;
                }
                return (
                    <div className="flex flex-wrap gap-2">
                        <Button
                            size="sm"
                            loading={processingId === row.original.id}
                            onClick={() => handleDecision(row.original, 'approved')}
                        >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </Button>
                        <Button
                            size="sm"
                            variant="danger"
                            disabled={processingId === row.original.id}
                            onClick={() => {
                                setRejecting(row.original);
                                setRejectNote('');
                            }}
                        >
                            Reject
                        </Button>
                    </div>
                );
            },
        },
    ];

    return (
        <div>
            <PageHeader
                title="Expense Report Verification"
                subtitle="Employee-submitted expense reports must be approved by Finance or an Org Admin before they are verified."
                breadcrumbs={['Finance', 'Expense Reports']}
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <StatCard title="Awaiting Verification" value={submitted.length} icon={<FileText className="w-5 h-5" />} subtitle={`${formatINR(pendingAmount)} pending`} />
                <StatCard title="Approved" value={approved.length} icon={<CheckCircle2 className="w-5 h-5" />} />
                <StatCard title="Rejected" value={rejected.length} icon={<MessageSquareWarning className="w-5 h-5" />} />
                <StatCard title="Total Reports" value={expenseReceipts.length} icon={<FileText className="w-5 h-5" />} />
            </div>
            <DataTable
                data={expenseReceipts}
                columns={columns}
                exportFilename="expense-reports.csv"
                filterTabs={[
                    { label: `All (${expenseReceipts.length})`, predicate: () => true },
                    { label: `Pending (${submitted.length})`, predicate: (r) => r.status === 'submitted' },
                    { label: `Approved (${approved.length})`, predicate: (r) => r.status === 'approved' },
                    { label: `Rejected (${rejected.length})`, predicate: (r) => r.status === 'rejected' },
                ]}
            />

            <Modal
                open={Boolean(rejecting)}
                onClose={() => {
                    setRejecting(null);
                    setRejectNote('');
                }}
                title="Reject Expense Report"
                subtitle={rejecting ? `${rejecting.userName} • ${rejecting.merchantName} (${formatINR(rejecting.amountInr)})` : undefined}
            >
                <div className="space-y-4">
                    <label className="block text-xs font-semibold text-ink-secondary">
                        Reason for rejection *
                        <textarea
                            value={rejectNote}
                            onChange={(e) => setRejectNote(e.target.value)}
                            rows={4}
                            placeholder="Explain what proof or correction the employee needs to provide."
                            className="mt-1.5 w-full rounded-control border border-line-strong bg-[var(--bg-input)] px-3 py-2 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-blue/40"
                        />
                    </label>
                    <div className="flex justify-end gap-2">
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setRejecting(null);
                                setRejectNote('');
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="danger"
                            loading={Boolean(rejecting && processingId === rejecting.id)}
                            disabled={!rejectNote.trim()}
                            onClick={() => rejecting && handleDecision(rejecting, 'rejected', rejectNote.trim())}
                        >
                            Reject Report
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export const TreasuryWallets: React.FC = () => {
    const { wallets, users, settings, orgs } = useDbStore();
    const { activeOrgId, currentUserId } = useAuthStore();
    const activeOrg = orgs.find((o) => o.id === activeOrgId);
    const needsKyb =
        !activeOrg ||
        activeOrg.kybStatus !== 'verified' ||
        !wallets.some((w) => w.walletType === 'ORG_POOL' && !w.frozen);
    const [kybOpen, setKybOpen] = React.useState(false);
    const pushToast = useToastStore((s) => s.pushToast);
    const [topupOpen, setTopupOpen] = React.useState(false);
    const [topupAmt, setTopupAmt] = React.useState(0);
    const [topupLoading, setTopupLoading] = React.useState(false);
    const [employeeQuery, setEmployeeQuery] = React.useState('');

    React.useEffect(() => {
        void fetchWallets();
    }, []);

    const getWalletBalance = (w: Wallet) => (w.balancePaise !== undefined ? w.balancePaise / 100 : w.balanceInr);

    const companyWallets = React.useMemo(
        () =>
            wallets.filter(
                (w) =>
                    w.walletType === 'ORG_POOL' ||
                    w.walletType === 'ESCROW_POOL' ||
                    w.ownerType === 'treasury' ||
                    w.ownerType === 'escrow'
            ),
        [wallets]
    );
    const employeeWallets = React.useMemo(
        () => wallets.filter((w) => w.walletType === 'EMPLOYEE_SUB' || w.ownerType === 'employee'),
        [wallets]
    );
    const vendorWallets = React.useMemo(
        () => wallets.filter((w) => w.walletType === 'VENDOR_ESCROW' || w.ownerType === 'vendor'),
        [wallets]
    );

    const filteredEmployeeWallets = React.useMemo(() => {
        const q = employeeQuery.trim().toLowerCase();
        if (!q) return employeeWallets;
        return employeeWallets.filter(
            (w) =>
                w.ownerName.toLowerCase().includes(q) ||
                w.ownerId.toLowerCase().includes(q) ||
                w.id.toLowerCase().includes(q) ||
                w.externalRef.toLowerCase().includes(q)
        );
    }, [employeeWallets, employeeQuery]);

    const treasury = wallets.find((w) => w.walletType === 'ORG_POOL' || w.ownerType === 'treasury');
    const escrowPool = wallets.find((w) => w.walletType === 'ESCROW_POOL' || w.ownerType === 'escrow');
    const employeeTotalInr = employeeWallets.reduce((sum, w) => sum + getWalletBalance(w), 0);
    const currentUser = users.find((u) => u.id === currentUserId);
    const effectiveOrgId = treasury?.orgId || activeOrgId;
    const minTopupInr = settings.minTopupInr || 1;
    const maxTopupInr = settings.maxTestTopupInr || 500000;

    const handleProceedTopup = async () => {
        if (!Number.isFinite(topupAmt) || topupAmt < minTopupInr) {
            pushToast({ title: 'Invalid Amount', description: `Top-up amount must be at least ${formatINR(minTopupInr)}.`, variant: 'error' });
            return;
        }
        if (maxTopupInr > 0 && topupAmt > maxTopupInr) {
            pushToast({
                title: 'Exceeds Top-Up Limit',
                description: `Configured single top-up limit is ${formatINR(maxTopupInr)} per order.`,
                variant: 'error',
            });
            return;
        }

        setTopupLoading(true);
        try {
            await ensureRazorpayLoaded();
            if (!window.Razorpay) {
                throw new Error('Razorpay Checkout SDK is unavailable.');
            }

            const order = await createTreasuryTopupOrder({
                amountInRupees: topupAmt,
                orgId: effectiveOrgId,
            });

            setTopupOpen(false);

            const rzp = new window.Razorpay({
                key: order.keyId,
                amount: order.amount,
                currency: order.currency,
                name: settings.brandName || 'Rupee Vault',
                description: `Treasury Top-Up • ${treasury?.ownerName || 'ORG_POOL'}`,
                order_id: order.orderId,
                prefill: {
                    name: currentUser?.name || '',
                    email: currentUser?.email || '',
                },
                notes: {
                    orgId: effectiveOrgId,
                    purpose: 'TREASURY_TOPUP',
                },
                theme: {
                    color: settings.razorpayThemeColor || '#106EBE',
                },
                modal: {
                    ondismiss: () => {
                        setTopupLoading(false);
                    },
                },
                handler: async (response) => {
                    try {
                        const verified = await verifyTreasuryTopup({
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                            orgId: effectiveOrgId,
                            amountPaise: order.amount,
                        });
                        setTopupAmt(0);
                        setTopupOpen(false);
                        pushToast({
                            title: 'Treasury Topped Up',
                            description: `+${formatINR(topupAmt)} credited. New balance: ${formatINR(verified.newBalancePaise / 100)}`,
                            variant: 'success',
                        });
                    } catch (err: any) {
                        pushToast({
                            title: 'Verification Failed',
                            description: err?.message || 'Unable to verify Razorpay treasury payment.',
                            variant: 'error',
                        });
                    } finally {
                        setTopupLoading(false);
                    }
                },
            });

            rzp.on('payment.failed', (resp: any) => {
                setTopupLoading(false);
                pushToast({
                    title: 'Payment Failed',
                    description: resp?.error?.description || 'Razorpay payment failed.',
                    variant: 'error',
                });
            });

            rzp.open();
        } catch (err: any) {
            setTopupLoading(false);
            pushToast({
                title: 'Top-Up Initialization Failed',
                description: err?.message || 'Unable to initiate Razorpay top-up.',
                variant: 'error',
            });
        }
    };

    return (
        <div className="space-y-6">
            <PageHeader
                title="Treasury & e₹ Wallets"
                breadcrumbs={['Finance', 'Treasury']}
                action={
                    <div className="flex flex-wrap gap-2">
                        {needsKyb && (
                            <Button onClick={() => setKybOpen(true)}>
                                <Vault className="w-4 h-4" /> Complete KYB &amp; Add Bank Account
                            </Button>
                        )}
                        <Button disabled={needsKyb} onClick={() => { setTopupAmt(0); setTopupOpen(true); }}>
                            <Plus className="w-4 h-4" /> Test Top-Up
                        </Button>
                    </div>
                }
            />
            {needsKyb && (
                <Card className="border-brand-blue/40 bg-brand-blue/5 p-4">
                    <p className="text-sm font-bold text-ink-primary">Treasury is not configured</p>
                    <p className="mt-1 text-xs text-ink-secondary">
                        No ORG_POOL wallet is active for this organisation. Complete KYB and bank account setup to
                        create the PIN-protected Master Treasury wallet at ₹0.
                    </p>
                </Card>
            )}

            {/* Top Summary Strip */}
            <div className="grid sm:grid-cols-3 gap-4">
                <StatCard
                    title="Company Master Treasury"
                    value={formatINR(treasury ? getWalletBalance(treasury) : 0)}
                    isMoney
                    icon={<Landmark className="w-5 h-5" />}
                    subtitle={treasury ? `${treasury.id} • ${treasury.externalRef}` : 'ORG_POOL'}
                />
                <StatCard
                    title="Escrow Vault Locked"
                    value={formatINR(escrowPool ? getWalletBalance(escrowPool) : 0)}
                    isMoney
                    icon={<Lock className="w-5 h-5" />}
                    subtitle={escrowPool ? `${escrowPool.id} • ${escrowPool.externalRef}` : 'ESCROW_POOL'}
                />
                <StatCard
                    title="Employee Wallets Total"
                    value={formatINR(employeeTotalInr)}
                    isMoney
                    icon={<Users className="w-5 h-5" />}
                    subtitle={`${employeeWallets.length} active employee sub-wallets`}
                />
            </div>

            {/* Section 1: Company Treasury & Escrow Pools */}
            <section className="space-y-3">
                <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-ink-primary flex items-center gap-2">
                        <Landmark className="w-4 h-4 text-brand-blue" />
                        Company Treasury &amp; Escrow Pools ({companyWallets.length})
                    </h2>
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                    {companyWallets.map((w: Wallet) => {
                        const isTreasury = w.walletType === 'ORG_POOL' || w.ownerType === 'treasury';
                        return (
                            <Card key={w.id} className="p-5 space-y-3 border-brand-blue/20">
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-brand-blue/10 text-brand-blue">
                                            {w.rail} • {w.walletType || w.ownerType}
                                        </span>
                                        <h3 className="text-sm font-bold mt-2">{w.ownerName}</h3>
                                    </div>
                                    <StatusBadge status={w.frozen ? 'suspended' : 'active'} label={w.frozen ? 'Frozen' : 'Active'} />
                                </div>
                                <p className="text-2xl font-extrabold tabular-nums">
                                    {formatINR(getWalletBalance(w))}
                                </p>
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line-subtle text-xs">
                                    <div className="font-mono text-ink-muted space-y-0.5">
                                        <div>Wallet ID: <span className="text-ink-primary">{w.id}</span></div>
                                        <div>Ref: {w.externalRef}</div>
                                    </div>
                                    {isTreasury ? (
                                        <Button size="sm" variant="outline" onClick={() => { setTopupAmt(0); setTopupOpen(true); }}>
                                            <Plus className="w-3.5 h-3.5" /> Top-Up
                                        </Button>
                                    ) : (
                                        <Link to="/finance/escrows">
                                            <Button size="sm" variant="outline">
                                                Escrows <ArrowUpRight className="w-3.5 h-3.5" />
                                            </Button>
                                        </Link>
                                    )}
                                </div>
                            </Card>
                        );
                    })}
                </div>
            </section>

            {/* Section 2: Employee Sub-Wallets */}
            <section className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h2 className="text-sm font-bold text-ink-primary flex items-center gap-2">
                        <Users className="w-4 h-4 text-brand-blue" />
                        Employee Sub-Wallets ({employeeWallets.length})
                    </h2>
                    <div className="relative w-full sm:w-72">
                        <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            value={employeeQuery}
                            onChange={(e) => setEmployeeQuery(e.target.value)}
                            placeholder="Search employee, ID, Wallet ID..."
                            className="w-full h-9 pl-9 pr-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs text-ink-primary placeholder:text-ink-muted"
                        />
                    </div>
                </div>
                {filteredEmployeeWallets.length === 0 ? (
                    <EmptyState
                        title="No Matching Employee Wallets"
                        description={employeeWallets.length === 0 ? 'Register an employee in Users to automatically create their ₹0 wallet.' : 'No employee wallets match your search.'}
                    />
                ) : (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {filteredEmployeeWallets.map((w: Wallet) => (
                            <Card key={w.id} className="p-5 space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-surface-subtle">
                                            {w.rail} • {w.walletType || w.ownerType}
                                        </span>
                                        <h3 className="text-sm font-bold mt-2 truncate">{w.ownerName}</h3>
                                        <p className="text-[11px] text-ink-muted">Employee ID: <span className="font-mono">{w.ownerId}</span></p>
                                    </div>
                                    <StatusBadge status={w.frozen ? 'suspended' : 'active'} label={w.frozen ? 'Frozen' : 'Active'} />
                                </div>
                                <p className="text-2xl font-extrabold tabular-nums">
                                    {formatINR(getWalletBalance(w))}
                                </p>
                                <div className="flex items-center justify-between gap-2 pt-2 border-t border-line-subtle text-xs">
                                    <div className="font-mono text-[11px] text-ink-muted min-w-0">
                                        <div className="truncate">ID: {w.id}</div>
                                        <div className="truncate">Ref: {w.externalRef}</div>
                                    </div>
                                    <Link to={`/finance/allocations?walletId=${encodeURIComponent(w.id)}`} className="shrink-0">
                                        <Button size="sm" variant="secondary">
                                            <Tags className="w-3.5 h-3.5" /> Issue Funds
                                        </Button>
                                    </Link>
                                </div>
                            </Card>
                        ))}
                    </div>
                )}
            </section>

            {/* Section 3: Vendor Wallets */}
            {vendorWallets.length > 0 && (
                <section className="space-y-3">
                    <h2 className="text-sm font-bold text-ink-primary flex items-center gap-2">
                        <Store className="w-4 h-4 text-brand-blue" />
                        Vendor Settlement Wallets ({vendorWallets.length})
                    </h2>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {vendorWallets.map((w: Wallet) => (
                            <Card key={w.id} className="p-5 space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-surface-subtle">
                                            {w.rail} • {w.walletType || w.ownerType}
                                        </span>
                                        <h3 className="text-sm font-bold mt-2 truncate">{w.ownerName}</h3>
                                        <p className="text-[11px] text-ink-muted">Vendor ID: <span className="font-mono">{w.ownerId}</span></p>
                                    </div>
                                    <StatusBadge status={w.frozen ? 'suspended' : 'active'} label={w.frozen ? 'Frozen' : 'Active'} />
                                </div>
                                <p className="text-2xl font-extrabold tabular-nums">
                                    {formatINR(getWalletBalance(w))}
                                </p>
                                <div className="flex items-center justify-between gap-2 pt-2 border-t border-line-subtle text-xs">
                                    <div className="font-mono text-[11px] text-ink-muted min-w-0">
                                        <div className="truncate">ID: {w.id}</div>
                                        <div className="truncate">Ref: {w.externalRef}</div>
                                    </div>
                                    <Link to={`/finance/vendors/${w.ownerId}`} className="shrink-0">
                                        <Button size="sm" variant="outline">
                                            Vendor <ArrowUpRight className="w-3.5 h-3.5" />
                                        </Button>
                                    </Link>
                                </div>
                            </Card>
                        ))}
                    </div>
                </section>
            )}

            <Modal
                open={topupOpen}
                onClose={() => {
                    if (!topupLoading) setTopupOpen(false);
                }}
                title={settings.testMode ? 'Simulated Treasury Top-Up' : 'Treasury Top-Up'}
            >
                <div className="space-y-4">
                    <Input
                        label={settings.testMode ? 'Amount (₹ Test Money)' : 'Amount (₹)'}
                        type="number"
                        min={minTopupInr}
                        max={maxTopupInr > 0 ? maxTopupInr : undefined}
                        value={topupAmt || ''}
                        onChange={(e) => setTopupAmt(Number(e.target.value))}
                        placeholder="Enter top-up amount"
                        hint={`Supports ${formatINR(minTopupInr)} to ${formatINR(maxTopupInr)} per order.`}
                    />
                    <div className="flex justify-end gap-2">
                        <Button variant="secondary" onClick={() => setTopupOpen(false)} disabled={topupLoading}>
                            Cancel
                        </Button>
                        <Button onClick={() => void handleProceedTopup()} loading={topupLoading}>
                            Proceed
                        </Button>
                    </div>
                </div>
            </Modal>
            <OrgKybSetupModal open={kybOpen} onClose={() => setKybOpen(false)} />
        </div>
    );
};

export const AllocationsPage: React.FC = () => {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const preselectedWalletId = searchParams.get('walletId') || '';
    const { allocations, policies, wallets, settings, orgs, users } = useDbStore();
    const activeOrgId = useAuthStore((s) => s.activeOrgId);
    const activeOrg = orgs.find((o) => o.id === activeOrgId);
    const needsKyb =
        !activeOrg ||
        activeOrg.kybStatus !== 'verified' ||
        !wallets.some((w) => w.walletType === 'ORG_POOL' && !w.frozen);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchAllocations();
        void fetchPolicies();
        void fetchWallets();
    }, []);

    const [issueOpen, setIssueOpen] = React.useState(Boolean(preselectedWalletId));
    const [issuing, setIssuing] = React.useState(false);
    const activePolicies = policies.filter((p) => p.status === 'active');
    const employeeWallets = wallets.filter((w) => w.ownerType === 'employee');
    const treasury = wallets.find((w) => w.walletType === 'ORG_POOL' || w.ownerType === 'treasury');
    const treasuryBalanceInr = treasury
        ? treasury.balancePaise !== undefined
            ? treasury.balancePaise / 100
            : treasury.balanceInr
        : 0;
    const [policyId, setPolicyId] = React.useState(activePolicies[0]?.id || '');
    const selectedPolicy = activePolicies.find((p) => p.id === policyId);
    const policyEmployees = React.useMemo(() => {
        const allowedIds = selectedPolicy?.rules.who.userIds || [];
        return users.filter(
            (u) => u.role === 'employee' && (allowedIds.length === 0 || allowedIds.includes(u.id))
        );
    }, [users, selectedPolicy]);
    const [employeeId, setEmployeeId] = React.useState(preselectedWalletId || policyEmployees[0]?.id || '');
    const [amountInr, setAmountInr] = React.useState(0);

    React.useEffect(() => {
        if (preselectedWalletId) {
            const targetWallet = employeeWallets.find((w) => w.id === preselectedWalletId);
            if (targetWallet) {
                const matchingPolicy = activePolicies.find((p) =>
                    p.rules.who.userIds.includes(targetWallet.ownerId)
                );
                if (matchingPolicy) {
                    setPolicyId(matchingPolicy.id);
                }
                setEmployeeId(targetWallet.ownerId);
            }
            setIssueOpen(true);
            setSearchParams({}, { replace: true });
        }
    }, [preselectedWalletId, setSearchParams, employeeWallets, activePolicies]);

    React.useEffect(() => {
        if (!activePolicies.some((p) => p.id === policyId) && activePolicies[0]) {
            setPolicyId(activePolicies[0].id);
        }
    }, [activePolicies, policyId]);

    React.useEffect(() => {
        if (!policyEmployees.some((u) => u.id === employeeId)) {
            setEmployeeId(policyEmployees[0]?.id || '');
        }
    }, [policyEmployees, employeeId]);

    const columns: ColumnDef<Allocation>[] = [
        { accessorKey: 'policyName', header: 'Policy', cell: ({ row }) => <span className="font-semibold">{row.original.policyName}</span> },
        { accessorKey: 'assigneeName', header: 'Holder' },
        { accessorKey: 'amountInr', header: 'Issued', cell: ({ row }) => formatINR(row.original.amountInr) },
        { accessorKey: 'remainingInr', header: 'Remaining', cell: ({ row }) => <span className="font-bold tabular-nums">{formatINR(row.original.remainingInr)}</span> },
        { accessorKey: 'expiresAt', header: 'Expiry', cell: ({ row }) => `${formatDateIN(row.original.expiresAt)} (${daysUntil(row.original.expiresAt)}d)` },
        { accessorKey: 'status', header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.status} /> },
    ];

    return (
        <div>
            <PageHeader
                title="Tagged e₹ Allocations"
                breadcrumbs={['Finance', 'Allocations']}
                action={
                    <Button disabled={needsKyb} title={needsKyb ? 'Complete KYB and Treasury setup first' : undefined} onClick={() => setIssueOpen(true)}>
                        <Plus className="w-4 h-4" /> Issue Tagged Funds
                    </Button>
                }
            />
            {needsKyb && (
                <Card className="mb-4 border-brand-blue/40 bg-brand-blue/5 p-4 text-xs text-ink-secondary">
                    Complete organisation KYB, bank account and Master Treasury wallet setup before issuing allocations.
                </Card>
            )}
            <DataTable data={allocations} columns={columns} onRowClick={(a) => navigate(`/finance/allocations/${a.id}`)} exportFilename="allocations.csv" />

            <Modal
                open={issueOpen}
                onClose={() => {
                    if (!issuing) setIssueOpen(false);
                }}
                title="Issue Tagged e₹ Allocation"
            >
                <div className="space-y-3">
                    <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle flex items-center justify-between text-xs">
                        <span className="text-ink-secondary">Master Treasury Available</span>
                        <span className="font-bold tabular-nums">{formatINR(treasuryBalanceInr)}</span>
                    </div>
                    <Select label="Policy" value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
                        {activePolicies.length === 0 ? (
                            <option value="">No active policies — create one in Rule Engine</option>
                        ) : (
                            activePolicies.map((p) => (
                                <option key={p.id} value={p.id}>{p.name} (Cap {formatINR(p.budgetInr)})</option>
                            ))
                        )}
                    </Select>
                    <Select label="Target Employee (from Policy WHO)" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                        {policyEmployees.length === 0 ? (
                            <option value="">No matching employees for this policy</option>
                        ) : (
                            policyEmployees.map((u) => (
                                <option key={u.id} value={u.id}>
                                    {u.name} • {u.id} • {u.kycStatus === 'verified' ? 'KYC Verified' : 'Pending KYC (funds held)'}
                                </option>
                            ))
                        )}
                    </Select>
                    <Input label="Amount (₹ Test Money)" type="number" min={1} value={amountInr || ''} onChange={(e) => setAmountInr(Number(e.target.value))} placeholder="Enter allocation amount" />
                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="secondary" onClick={() => setIssueOpen(false)} disabled={issuing}>Cancel</Button>
                        <Button
                            loading={issuing}
                            onClick={async () => {
                                if (!policyId) {
                                    pushToast({ title: 'Policy Required', description: 'Create an active policy first.', variant: 'error' });
                                    return;
                                }
                                if (!employeeId) {
                                    pushToast({ title: 'Target Employee Required', description: 'Select an employee from the policy WHO list.', variant: 'error' });
                                    return;
                                }
                                if (!Number.isFinite(amountInr) || amountInr <= 0) {
                                    pushToast({ title: 'Invalid Amount', description: 'Enter an allocation amount greater than ₹0.', variant: 'error' });
                                    return;
                                }
                                const resolvedExpiresAt =
                                    selectedPolicy?.rules.when.endDate ||
                                    addDaysIso(settings.defaultAllocationValidityDays || 30);
                                setIssuing(true);
                                try {
                                    await createAllocation({ orgId: activeOrgId, policyId, employeeId, amountInr, expiresAt: resolvedExpiresAt });
                                    const target = policyEmployees.find((u) => u.id === employeeId);
                                    pushToast({
                                        title: 'Tagged Funds Issued',
                                        description:
                                            target?.kycStatus === 'verified'
                                                ? `${formatINR(amountInr)} deducted from Treasury and credited to ${target.name}'s wallet.`
                                                : `${formatINR(amountInr)} deducted from Treasury and held for ${target?.name || 'the employee'} until KYC is completed.`,
                                        variant: 'success',
                                    });
                                    setAmountInr(0);
                                    setIssueOpen(false);
                                } catch (e: any) {
                                    pushToast({ title: 'Allocation Error', description: e.message, variant: 'error' });
                                } finally {
                                    setIssuing(false);
                                }
                            }}
                        >
                            Issue e₹ Tag
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export const AllocationDetail: React.FC = () => {
    const { id } = useParams();
    const alloc = useDbStore((s) => s.allocations.find((a) => a.id === id));
    const pushToast = useToastStore((s) => s.pushToast);
    const [confirmOpen, setConfirmOpen] = React.useState(false);

    React.useEffect(() => {
        if (id) void fetchAllocationById(id);
    }, [id]);

    if (!alloc) {
        return <EmptyState title="Allocation Not Found" description="No tagged e₹ allocation matches this ID in the database." />;
    }

    return (
        <div>
            <PageHeader
                title={`Allocation ${alloc.id}`}
                subtitle={`${alloc.policyName} • Assigned to ${alloc.assigneeName}`}
                breadcrumbs={['Finance', 'Allocations', alloc.id]}
                backTo="/finance/allocations"
                backLabel="Back to Allocations"
                action={
                    alloc.status === 'active' && alloc.remainingInr > 0 ? (
                        <Button variant="danger" onClick={() => setConfirmOpen(true)}>Manual Clawback</Button>
                    ) : undefined
                }
            />
            <div className="grid sm:grid-cols-3 gap-4">
                <StatCard title="Amount Remaining" value={formatINR(alloc.remainingInr)} isMoney icon={<Tags className="w-5 h-5" />} />
                <StatCard title="Spent" value={formatINR(alloc.spentInr || 0)} isMoney icon={<IndianRupee className="w-5 h-5" />} subtitle={`Reserved ${formatINR(alloc.reservedInr || 0)}`} />
                <StatCard title="Refunded" value={formatINR(alloc.refundedInr || 0)} isMoney icon={<RefreshCw className="w-5 h-5" />} subtitle={alloc.refundStatus || 'PENDING'} />
                <StatCard title="Auto-Refund Status" value={alloc.autoRefundScheduled ? 'Scheduled on Expiry' : 'Completed'} icon={<RefreshCw className="w-5 h-5" />} subtitle={`Expires ${formatDateIN(alloc.expiresAt)}`} />
                <StatCard title="Original Treasury" value={alloc.treasuryWalletId || 'Unassigned'} icon={<Vault className="w-5 h-5" />} subtitle="Refund destination" />
                <StatCard title="Rules Hash" value={`${alloc.rulesHash.slice(0, 12)}…`} icon={<Lock className="w-5 h-5" />} subtitle={`Status: ${alloc.status}`} />
            </div>

            <ConfirmDialog
                open={confirmOpen}
                onClose={() => setConfirmOpen(false)}
                danger
                title="Confirm Manual Clawback"
                description={`Return remaining ${formatINR(alloc.remainingInr)} from ${alloc.assigneeName} back to original Treasury wallet ${alloc.treasuryWalletId || '(unassigned)'}?`}
                onConfirm={async () => {
                    try {
                        const res = await clawbackAllocation(alloc.id);
                        const ok = res.data.status === 'COMPLETED' || res.data.status === 'ZERO_BALANCE';
                        pushToast({
                            title: ok ? 'Clawback Complete' : 'Clawback Not Completed',
                            description:
                                res.data.message ||
                                `${formatINR(res.data.clawedBackInr)} returned to the original Treasury wallet.`,
                            variant: ok ? 'success' : 'error',
                        });
                    } catch (e: any) {
                        pushToast({ title: 'Clawback Failed', description: e?.message || 'Unable to claw back funds.', variant: 'error' });
                    } finally {
                        setConfirmOpen(false);
                    }
                }}
            />
        </div>
    );
};

export const CompanyBillsPage: React.FC = () => {
    const { bills, referenceData } = useDbStore();
    const pushToast = useToastStore((s) => s.pushToast);
    const [payTarget, setPayTarget] = React.useState<CompanyBill | null>(null);
    const [catFilter, setCatFilter] = React.useState<string>('all');

    React.useEffect(() => {
        void fetchBills();
        void fetchReferenceData();
    }, []);

    const categories = referenceData.billCategories;
    const visible = catFilter === 'all' ? bills : bills.filter((b) => b.category === catFilter);

    return (
        <div>
            <PageHeader
                title="Company Bills & Utility Payables"
                breadcrumbs={['Finance', 'Company Bills']}
            />
            <div className="flex flex-wrap gap-1.5 mb-5">
                <button
                    type="button"
                    onClick={() => setCatFilter('all')}
                    className={`px-3 py-1 rounded-full text-xs font-semibold ${catFilter === 'all' ? 'bg-brand-gradient text-white' : 'bg-surface border border-line-subtle'}`}
                >
                    All ({bills.length})
                </button>
                {categories.map((c) => (
                    <button
                        key={c.id}
                        type="button"
                        onClick={() => setCatFilter(c.id)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold capitalize ${catFilter === c.id ? 'bg-brand-gradient text-white' : 'bg-surface border border-line-subtle'}`}
                    >
                        {c.label}
                    </button>
                ))}
            </div>

            <div className="grid md:grid-cols-2 gap-4">
                {visible.map((b) => (
                    <Card key={b.id} className="p-4 flex items-center justify-between gap-3">
                        <div>
                            <div className="flex items-center gap-2">
                                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-surface-subtle">{b.category}</span>
                                {b.recurring && <span className="text-[10px] text-brand-blue font-semibold">Recurring ({b.frequency})</span>}
                            </div>
                            <h3 className="text-sm font-bold mt-1.5">{b.payeeName}</h3>
                            <p className="text-xs text-ink-muted">Inv: {b.invoiceNo} • Due {formatDateIN(b.dueDate)}</p>
                        </div>
                        <div className="text-right space-y-2">
                            <p className="text-base font-extrabold tabular-nums">{formatINR(b.amountInr + b.gstInr)}</p>
                            <div className="flex items-center justify-end gap-2">
                                <StatusBadge status={b.status} />
                                {b.status !== 'paid' && (
                                    <Button size="sm" onClick={() => setPayTarget(b)}>Pay e₹</Button>
                                )}
                            </div>
                        </div>
                    </Card>
                ))}
            </div>

            <ConfirmDialog
                open={Boolean(payTarget)}
                onClose={() => setPayTarget(null)}
                title="Confirm Company Bill Payment"
                description={`Debit ${formatINR((payTarget?.amountInr || 0) + (payTarget?.gstInr || 0))} from Master Treasury to settle ${payTarget?.payeeName}?`}
                onConfirm={async () => {
                    if (!payTarget) return;
                    try {
                        await payCompanyBill(payTarget.id);
                        pushToast({ title: 'Bill Paid via e₹', description: `${payTarget.payeeName} settled.`, variant: 'success' });
                    } catch (e: any) {
                        pushToast({ title: 'Payment Blocked', description: e?.message || 'Unable to settle bill.', variant: 'error' });
                    } finally {
                        setPayTarget(null);
                    }
                }}
            />
        </div>
    );
};

export const VendorsList: React.FC = () => {
    const navigate = useNavigate();
    const { vendors, users } = useDbStore();

    React.useEffect(() => {
        void fetchVendors();
        void fetchUsers();
    }, []);

    const columns: ColumnDef<Vendor>[] = [
        { accessorKey: 'name', header: 'Business Partner', cell: ({ row }) => <span className="font-semibold">{row.original.name}</span> },
        { accessorKey: 'gstin', header: 'GSTIN', cell: ({ row }) => <span className="font-mono text-xs">{row.original.gstin || '—'}</span> },
        { accessorKey: 'pan', header: 'PAN', cell: ({ row }) => <span className="font-mono text-xs">{row.original.pan || '—'}</span> },
        {
            id: 'linkedUser',
            header: 'Vendor Login User',
            cell: ({ row }) => {
                const linkedUser = users.find((u) => u.vendorId === row.original.id);
                if (!linkedUser) {
                    return <span className="text-xs text-ink-muted">No portal login</span>;
                }
                return (
                    <Link
                        to="/org/users"
                        onClick={(e) => e.stopPropagation()}
                        className="text-xs text-[var(--text-link)] hover:underline"
                    >
                        {linkedUser.name} ({linkedUser.id})
                    </Link>
                );
            },
        },
        { accessorKey: 'totalReceivedInr', header: 'Total Released', cell: ({ row }) => formatINR(row.original.totalReceivedInr) },
    ];
    return (
        <div>
            <PageHeader
                title="Vendors (Business-Partner Master)"
                breadcrumbs={['Finance', 'Vendors']}
                action={
                    <Link to="/org/users">
                        <Button size="sm"><Plus className="w-4 h-4" /> Register Vendor User</Button>
                    </Link>
                }
            />
            <DataTable data={vendors} columns={columns} onRowClick={(v) => navigate(`/finance/vendors/${v.id}`)} exportFilename="vendors.csv" />
        </div>
    );
};

export const VendorDetail: React.FC = () => {
    const { id } = useParams();
    const { vendors, escrows, users } = useDbStore();
    const vendor = vendors.find((v) => v.id === id);

    React.useEffect(() => {
        if (id) void fetchVendorById(id);
        void fetchEscrows();
        void fetchUsers();
    }, [id]);

    if (!vendor) {
        return <EmptyState title="Vendor Not Found" description="No vendor matches this ID in the database." />;
    }

    const vEscrows = escrows.filter((e) => e.vendorId === vendor.id);
    const linkedUser = users.find((u) => u.vendorId === vendor.id);

    return (
        <div>
            <PageHeader
                title={vendor.name}
                subtitle={`GSTIN ${vendor.gstin || '—'} • PAN ${vendor.pan || '—'} • IFSC ${vendor.ifsc || '—'}`}
                breadcrumbs={['Finance', 'Vendors', vendor.id]}
                backTo="/finance/vendors"
                backLabel="Back to Vendors"
            />
            <div className="grid sm:grid-cols-3 gap-4 mb-6">
                <StatCard title="Total Released (Test e₹)" value={formatINR(vendor.totalReceivedInr)} isMoney icon={<Vault className="w-5 h-5" />} />
                <StatCard title="Bank Account" value={vendor.bankAccount || '—'} icon={<CheckCircle2 className="w-5 h-5" />} subtitle={vendor.ifsc || 'Not set'} />
                <StatCard title="Active Escrows" value={vEscrows.length} icon={<Lock className="w-5 h-5" />} />
            </div>

            <Card className="p-5 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h3 className="text-sm font-bold">Linked Vendor Portal Account</h3>
                    {linkedUser ? (
                        <p className="text-xs text-ink-secondary mt-1">
                            <strong>{linkedUser.name}</strong> ({linkedUser.id}) • {linkedUser.email} • Status:{' '}
                            <span className="uppercase font-semibold">{linkedUser.status}</span>
                        </p>
                    ) : (
                        <p className="text-xs text-ink-muted mt-1">
                            No Vendor Portal login user is currently linked to this business partner.
                        </p>
                    )}
                </div>
                <Link to="/org/users">
                    <Button size="sm" variant="outline">
                        {linkedUser ? 'View in Users Directory' : 'Add Vendor User'}
                    </Button>
                </Link>
            </Card>
            {vEscrows.length > 0 && (
                <Card className="p-5 space-y-3">
                    <h3 className="text-sm font-bold">Vendor Escrows</h3>
                    {vEscrows.map((e) => (
                        <Link
                            key={e.id}
                            to={`/finance/escrows/${e.id}`}
                            className="flex items-center justify-between p-3 rounded-control bg-surface-subtle hover:bg-hover transition"
                        >
                            <div>
                                <p className="text-sm font-semibold">{e.title}</p>
                                <p className="text-xs text-ink-muted">Expires {formatDateIN(e.expiryDate)}</p>
                            </div>
                            <StatusBadge status={e.status} />
                        </Link>
                    ))}
                </Card>
            )}
        </div>
    );
};

export const EscrowsPage: React.FC = () => {
    const navigate = useNavigate();
    const { escrows, vendors, wallets, settings } = useDbStore();
    const activeOrgId = useAuthStore((s) => s.activeOrgId);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchEscrows();
        void fetchVendors();
        void fetchWallets();
    }, []);

    const defaultExpiryStr = addDaysIso(settings.defaultEscrowExpiryDays || 60).slice(0, 10);
    const defaultDueStr = addDaysIso(settings.defaultMilestoneDueDays || 30).slice(0, 10);

    const [createOpen, setCreateOpen] = React.useState(false);
    const [creating, setCreating] = React.useState(false);
    const [searchQuery, setSearchQuery] = React.useState('');
    const [statusFilter, setStatusFilter] = React.useState<'all' | 'locked' | 'partially_released' | 'released' | 'disputed'>('all');

    const [title, setTitle] = React.useState('');
    const [description, setDescription] = React.useState('');
    const [projectDetails, setProjectDetails] = React.useState('');
    const [startDate, setStartDate] = React.useState('');
    const [completionDate, setCompletionDate] = React.useState('');
    const [depositDeadline, setDepositDeadline] = React.useState('');
    const [vendorId, setVendorId] = React.useState(vendors[0]?.id || '');
    const [escrowExpiryDate, setEscrowExpiryDate] = React.useState(defaultExpiryStr);
    const [milestones, setMilestones] = React.useState<Array<{ title: string; amountInr: number; dueDate: string }>>([
        { title: '', amountInr: 0, dueDate: defaultDueStr },
    ]);

    React.useEffect(() => {
        if (settings.defaultEscrowExpiryDays) {
            setEscrowExpiryDate(addDaysIso(settings.defaultEscrowExpiryDays).slice(0, 10));
        }
        if (settings.defaultMilestoneDueDays) {
            const nextDue = addDaysIso(settings.defaultMilestoneDueDays).slice(0, 10);
            setMilestones((prev) =>
                prev.map((m, idx) => (idx === 0 && !m.title && !m.amountInr ? { ...m, dueDate: nextDue } : m))
            );
        }
    }, [settings.defaultEscrowExpiryDays, settings.defaultMilestoneDueDays]);

    React.useEffect(() => {
        if (!vendors.some((v) => v.id === vendorId) && vendors[0]) {
            setVendorId(vendors[0].id);
        }
    }, [vendors, vendorId]);

    const treasury = wallets.find((w) => w.walletType === 'ORG_POOL' || w.ownerType === 'treasury');
    const treasuryBalanceInr = treasury
        ? treasury.balancePaise !== undefined
            ? treasury.balancePaise / 100
            : treasury.balanceInr
        : 0;
    const escrowGstRate = settings.defaultEscrowGstRate ?? 0.18;
    const escrowGstPct = Math.round(escrowGstRate * 100);

    const totalDraftAmount = milestones.reduce((sum, m) => sum + (Number.isFinite(m.amountInr) ? Math.max(0, m.amountInr) : 0), 0);
    const estimatedDraftGst = Math.round(totalDraftAmount * escrowGstRate);
    const exceedsTreasury = totalDraftAmount > treasuryBalanceInr;

    const resetCreateForm = () => {
        setTitle('');
        setDescription('');
        setProjectDetails('');
        setStartDate('');
        setCompletionDate('');
        setDepositDeadline('');
        setVendorId(vendors[0]?.id || '');
        setEscrowExpiryDate(addDaysIso(settings.defaultEscrowExpiryDays || 60).slice(0, 10));
        setMilestones([{ title: '', amountInr: 0, dueDate: addDaysIso(settings.defaultMilestoneDueDays || 30).slice(0, 10) }]);
    };

    const addMilestoneRow = () => {
        setMilestones((prev) => [
            ...prev,
            { title: '', amountInr: 0, dueDate: escrowExpiryDate || defaultDueStr },
        ]);
    };

    const removeMilestoneRow = (idx: number) => {
        setMilestones((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
    };

    const updateMilestoneRow = (idx: number, patch: Partial<{ title: string; amountInr: number; dueDate: string }>) => {
        setMilestones((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
    };

    const handleCreateEscrow = async (draft = false) => {
        if (creating) return;
        if (!title.trim()) {
            pushToast({ title: 'Escrow Title Required', description: 'Enter a contract title.', variant: 'error' });
            return;
        }
        if (!vendorId) {
            pushToast({ title: 'Vendor Required', description: 'Select a business-partner vendor.', variant: 'error' });
            return;
        }
        if (!escrowExpiryDate) {
            pushToast({ title: 'Expiry Date Required', description: 'Select an escrow expiry date.', variant: 'error' });
            return;
        }
        const expiryMs = new Date(escrowExpiryDate).getTime();
        if (Number.isNaN(expiryMs)) {
            pushToast({ title: 'Invalid Expiry Date', description: 'Select a valid escrow expiry date.', variant: 'error' });
            return;
        }

        for (let i = 0; i < milestones.length; i += 1) {
            const m = milestones[i];
            if (!m.title.trim()) {
                pushToast({ title: `Milestone ${i + 1} Title Required`, description: 'Enter a deliverable title for every milestone.', variant: 'error' });
                return;
            }
            if (!Number.isFinite(m.amountInr) || m.amountInr <= 0) {
                pushToast({ title: `Invalid Milestone ${i + 1} Amount`, description: 'Each milestone amount must be greater than ₹0.', variant: 'error' });
                return;
            }
            if (!m.dueDate) {
                pushToast({ title: `Milestone ${i + 1} Due Date Required`, description: 'Select a due date for every milestone.', variant: 'error' });
                return;
            }
            if (new Date(m.dueDate).getTime() > expiryMs) {
                pushToast({
                    title: `Invalid Milestone ${i + 1} Due Date`,
                    description: 'Milestone due date cannot be later than the Escrow Expiry Date.',
                    variant: 'error',
                });
                return;
            }
        }

        setCreating(true);
        try {
            await createEscrow({
                orgId: activeOrgId,
                title: title.trim(),
                vendorId,
                expiryDate: new Date(escrowExpiryDate).toISOString(),
                description: description.trim(),
                projectDetails: projectDetails.trim(),
                startDate: startDate ? new Date(startDate).toISOString() : undefined,
                completionDate: completionDate ? new Date(completionDate).toISOString() : undefined,
                depositDeadline: depositDeadline ? new Date(depositDeadline).toISOString() : undefined,
                draft,
                milestones: milestones.map((m) => ({
                    title: m.title.trim(),
                    amountInr: m.amountInr,
                    dueDate: new Date(m.dueDate).toISOString(),
                })),
            });
            pushToast({
                title: draft ? 'Agreement Saved as Draft' : 'Agreement Submitted to Vendor',
                description: draft
                    ? 'Edit and submit it when the terms are final.'
                    : `${formatINR(totalDraftAmount)} across ${milestones.length} milestone(s). Funding happens after vendor acceptance.`,
                variant: 'success',
            });
            resetCreateForm();
            setCreateOpen(false);
        } catch (e: any) {
            pushToast({ title: 'Escrow Error', description: e?.message || 'Unable to create escrow agreement.', variant: 'error' });
        } finally {
            setCreating(false);
        }
    };

    const filteredEscrows = React.useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return escrows.filter((e) => {
            if (statusFilter !== 'all' && e.status !== statusFilter) return false;
            if (!q) return true;
            return (
                e.title.toLowerCase().includes(q) ||
                e.vendorName.toLowerCase().includes(q) ||
                e.id.toLowerCase().includes(q)
            );
        });
    }, [escrows, searchQuery, statusFilter]);

    const totalLockedInr = escrows.reduce((s, e) => s + e.lockedAmountInr, 0);
    const totalReleasedInr = escrows.reduce((s, e) => s + e.releasedAmountInr, 0);
    const disputedCount = escrows.filter((e) => e.status === 'disputed').length;

    return (
        <div className="space-y-6">
            <PageHeader
                title="Milestone-Locked Escrows"
                breadcrumbs={['Finance', 'Escrows']}
                action={
                    <Button
                        onClick={() => {
                            resetCreateForm();
                            setCreateOpen(true);
                        }}
                    >
                        <Plus className="w-4 h-4" /> Create Escrow
                    </Button>
                }
            />

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard title="Escrow Contracts" value={escrows.length} icon={<FileText className="w-5 h-5" />} />
                <StatCard title="Locked in Vault" value={formatINR(totalLockedInr)} isMoney icon={<Lock className="w-5 h-5" />} />
                <StatCard title="Released to Vendors" value={formatINR(totalReleasedInr)} isMoney icon={<CheckCircle2 className="w-5 h-5" />} />
                <StatCard title="Disputed / Frozen" value={disputedCount} icon={<MessageSquareWarning className="w-5 h-5" />} />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search contract, vendor, or escrow ID..."
                        className="w-full h-9 pl-9 pr-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted"
                    />
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {(
                        [
                            ['all', `All (${escrows.length})`],
                            ['locked', `Locked (${escrows.filter((e) => e.status === 'locked').length})`],
                            ['partially_released', `Partial (${escrows.filter((e) => e.status === 'partially_released').length})`],
                            ['released', `Released (${escrows.filter((e) => e.status === 'released').length})`],
                            ['disputed', `Disputed (${disputedCount})`],
                        ] as const
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setStatusFilter(key)}
                            className={`px-3 py-1.5 rounded-control text-xs font-semibold transition ${
                                statusFilter === key
                                    ? 'bg-brand-gradient text-white'
                                    : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            {filteredEscrows.length === 0 ? (
                <EmptyState
                    icon={<Lock className="w-6 h-6" />}
                    title="No Escrows Found"
                    description="Create a milestone-locked escrow or adjust your search filter."
                />
            ) : (
                <div className="grid md:grid-cols-2 gap-5">
                    {filteredEscrows.map((e) => {
                        const pct = e.totalAmountInr > 0 ? Math.round((e.releasedAmountInr / e.totalAmountInr) * 100) : 0;
                        const releasedMilestones = e.milestones.filter((m) => m.status === 'released').length;
                        return (
                            <Card
                                key={e.id}
                                onClick={() => navigate(`/finance/escrows/${e.id}`)}
                                className="p-5 cursor-pointer hover:border-brand-blue/50 transition space-y-3"
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <h3 className="text-base font-bold truncate">{e.title}</h3>
                                        <p className="text-xs text-ink-muted">
                                            {e.vendorName} • Expires {formatDateIN(e.expiryDate)} ({daysUntil(e.expiryDate)}d left)
                                        </p>
                                    </div>
                                    <StatusBadge status={e.status} />
                                </div>

                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between text-[11px] text-ink-muted">
                                        <span>
                                            {releasedMilestones} / {e.milestones.length} milestones released
                                        </span>
                                        <span className="font-semibold text-ink-primary">{pct}%</span>
                                    </div>
                                    <div className="w-full h-2 bg-surface-subtle rounded-full overflow-hidden">
                                        <div className="h-full bg-brand-gradient transition-all" style={{ width: `${pct}%` }} />
                                    </div>
                                </div>

                                <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-line-subtle">
                                    <div><span className="text-ink-muted block">Total</span><strong className="tabular-nums">{formatINR(e.totalAmountInr)}</strong></div>
                                    <div><span className="text-ink-muted block">Released</span><strong className="tabular-nums text-emerald-600">{formatINR(e.releasedAmountInr)}</strong></div>
                                    <div><span className="text-ink-muted block">Locked</span><strong className="tabular-nums">{formatINR(e.lockedAmountInr)}</strong></div>
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}

            <Modal
                open={createOpen}
                onClose={() => {
                    if (!creating) setCreateOpen(false);
                }}
                title="Create Milestone Escrow"
                maxWidth="max-w-2xl"
            >
                <div className="space-y-4">
                    <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle flex items-center justify-between text-xs">
                        <span className="text-ink-secondary">Master Treasury Available</span>
                        <span className="font-bold tabular-nums">{formatINR(treasuryBalanceInr)}</span>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                        <Input
                            label="Escrow Title *"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="e.g. Q1 Cloud Infrastructure Rollout"
                        />
                        <Select label="Vendor *" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                            {vendors.length === 0 ? (
                                <option value="">No vendors found</option>
                            ) : (
                                vendors.map((v) => (
                                    <option key={v.id} value={v.id}>
                                        {v.name}{v.gstin ? ` (${v.gstin})` : ''}
                                    </option>
                                ))
                            )}
                        </Select>
                    </div>

                    <label className="block text-xs font-semibold text-ink-secondary">
                        Agreement Description
                        <textarea
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            rows={2}
                            className="mt-1.5 w-full rounded-control border border-line-strong bg-[var(--bg-input)] px-3 py-2 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-blue/40"
                            placeholder="Scope of the agreement, deliverables and commercial terms."
                        />
                    </label>
                    <Input
                        label="Project Details"
                        value={projectDetails}
                        onChange={(e) => setProjectDetails(e.target.value)}
                        placeholder="Project, site or engagement reference"
                    />
                    <div className="grid sm:grid-cols-3 gap-3">
                        <Input label="Start Date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                        <Input label="Expected Completion" type="date" value={completionDate} onChange={(e) => setCompletionDate(e.target.value)} />
                        <Input label="Deposit Deadline" type="date" value={depositDeadline} onChange={(e) => setDepositDeadline(e.target.value)} />
                    </div>
                    <Input
                        label="Escrow Expiry Date *"
                        type="date"
                        value={escrowExpiryDate}
                        onChange={(e) => setEscrowExpiryDate(e.target.value)}
                    />

                    <div className="space-y-3 pt-2 border-t border-line-subtle">
                        <div className="flex items-center justify-between">
                            <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                                Milestones ({milestones.length})
                            </p>
                            <Button type="button" size="sm" variant="secondary" onClick={addMilestoneRow}>
                                <Plus className="w-3.5 h-3.5" /> Add Milestone
                            </Button>
                        </div>

                        <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                            {milestones.map((m, idx) => (
                                <div key={idx} className="p-3 rounded-control border border-line-subtle bg-surface-subtle space-y-2.5">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-bold text-ink-primary">Milestone {idx + 1}</span>
                                        {milestones.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => removeMilestoneRow(idx)}
                                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-500 hover:underline"
                                            >
                                                <Trash2 className="w-3 h-3" /> Remove
                                            </button>
                                        )}
                                    </div>
                                    <Input
                                        label="Deliverable Title *"
                                        value={m.title}
                                        onChange={(e) => updateMilestoneRow(idx, { title: e.target.value })}
                                        placeholder={`e.g. Phase ${idx + 1} Sign-off & UAT`}
                                    />
                                    <div className="grid sm:grid-cols-2 gap-3">
                                        <Input
                                            label="Amount (₹) *"
                                            type="number"
                                            min={1}
                                            value={m.amountInr || ''}
                                            onChange={(e) => updateMilestoneRow(idx, { amountInr: Number(e.target.value) })}
                                            placeholder="Enter amount"
                                        />
                                        <Input
                                            label="Due Date *"
                                            type="date"
                                            max={escrowExpiryDate || undefined}
                                            value={m.dueDate}
                                            onChange={(e) => updateMilestoneRow(idx, { dueDate: e.target.value })}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className={`p-3 rounded-control border text-xs space-y-1.5 ${
                        exceedsTreasury
                            ? 'bg-red-500/10 border-red-500/40 text-red-600'
                            : 'bg-surface-subtle border-line-subtle'
                    }`}>
                        <div className="flex justify-between">
                            <span>Total e₹ to Lock ({milestones.length} milestone{milestones.length === 1 ? '' : 's'})</span>
                            <strong className="tabular-nums">{formatINR(totalDraftAmount)}</strong>
                        </div>
                        <div className="flex justify-between text-ink-muted">
                            <span>Estimated GST on Release ({escrowGstPct}%)</span>
                            <span className="tabular-nums">{formatINR(estimatedDraftGst)}</span>
                        </div>
                        {exceedsTreasury && (
                            <p className="font-semibold pt-1">
                                Treasury currently holds {formatINR(treasuryBalanceInr)}. Balance is validated when Finance funds the accepted agreement.
                            </p>
                        )}
                    </div>

                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
                            Cancel
                        </Button>
                        <Button variant="secondary" loading={creating} disabled={creating} onClick={() => void handleCreateEscrow(true)}>
                            Save Draft
                        </Button>
                        <Button loading={creating} disabled={creating} onClick={() => void handleCreateEscrow(false)}>
                            Submit Agreement to Vendor
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export const EscrowDetail: React.FC = () => {
    const { id } = useParams();
    const escrow = useDbStore((s) => s.escrows.find((e) => e.id === id));
    const pushToast = useToastStore((s) => s.pushToast);
    const [verifyMsId, setVerifyMsId] = React.useState<string | null>(null);
    const [releaseRequests, setReleaseRequests] = React.useState<EscrowReleaseRequest[]>([]);
    const [refunds, setRefunds] = React.useState<EscrowRefund[]>([]);
    const [documents, setDocuments] = React.useState<EscrowDocument[]>([]);
    const [refundAmount, setRefundAmount] = React.useState(0);
    const [refundReason, setRefundReason] = React.useState('');
    const [docCategory, setDocCategory] = React.useState('SIGNED_AGREEMENT');
    const [uploadingDoc, setUploadingDoc] = React.useState(false);

    const loadWorkflow = React.useCallback(async () => {
        if (!id) return;
        const [rr, rf, docs] = await Promise.all([
            fetchEscrowReleaseRequests(id).catch(() => ({ data: [] })),
            fetchEscrowRefunds(id).catch(() => ({ data: [] })),
            fetchEscrowDocuments(id).catch(() => ({ data: [] })),
        ]);
        setReleaseRequests(rr.data);
        setRefunds(rf.data);
        setDocuments(docs.data);
    }, [id]);

    React.useEffect(() => {
        if (!id) return;
        void fetchEscrowById(id);
        void loadWorkflow();
    }, [id, loadWorkflow]);

    if (!escrow) {
        return <EmptyState title="Escrow Not Found" description="No escrow contract matches this ID in the database." />;
    }

    const pct = escrow.totalAmountInr > 0 ? Math.round((escrow.releasedAmountInr / escrow.totalAmountInr) * 100) : 0;
    const releasedCount = escrow.milestones.filter((m) => m.status === 'released').length;

    return (
        <div className="space-y-6">
            <PageHeader
                title={escrow.title}
                subtitle={`${escrow.vendorName} • Expires ${formatDateIN(escrow.expiryDate)} (${daysUntil(escrow.expiryDate)}d left)`}
                breadcrumbs={['Finance', 'Escrows', escrow.id]}
                backTo="/finance/escrows"
                backLabel="Back to Escrows"
                action={
                    <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/finance/vendors/${escrow.vendorId}`}>
                            <Button size="sm" variant="outline">View Vendor</Button>
                        </Link>
                        {(escrow.lifecycleStatus === 'AWAITING_DEPOSIT' || escrow.lifecycleStatus === 'ACCEPTED') && (
                            <Button
                                size="sm"
                                onClick={async () => {
                                    try {
                                        await fundEscrowAgreement(escrow.id, 'SIMULATED');
                                        pushToast({ title: 'Escrow Funded', description: 'Simulated Treasury deposit posted.', variant: 'success' });
                                    } catch (e: any) {
                                        pushToast({ title: 'Funding Failed', description: e?.message || 'Unable to fund escrow.', variant: 'error' });
                                    }
                                }}
                            >
                                Fund Escrow (Simulated)
                            </Button>
                        )}
                        <StatusBadge status={escrow.status} />
                        {escrow.status !== 'disputed' ? (
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={async () => {
                                    try {
                                        await freezeEscrowDispute(escrow.id);
                                        pushToast({ title: 'Escrow Frozen on Dispute', variant: 'warning' });
                                    } catch (e: any) {
                                        pushToast({ title: 'Freeze Failed', description: e?.message || 'Unable to freeze escrow.', variant: 'error' });
                                    }
                                }}
                            >
                                Freeze on Dispute
                            </Button>
                        ) : (
                            <Button
                                size="sm"
                                onClick={async () => {
                                    try {
                                        await resolveEscrowDispute(escrow.id);
                                        pushToast({ title: 'Dispute Resolved & Escrow Unfrozen', variant: 'success' });
                                    } catch (e: any) {
                                        pushToast({ title: 'Resolve Failed', description: e?.message || 'Unable to resolve dispute.', variant: 'error' });
                                    }
                                }}
                            >
                                Resolve Dispute &amp; Unfreeze
                            </Button>
                        )}
                    </div>
                }
            />

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard title="Total Locked Value" value={formatINR(escrow.totalAmountInr)} isMoney icon={<IndianRupee className="w-5 h-5" />} />
                <StatCard title="Released to Vendor" value={formatINR(escrow.releasedAmountInr)} isMoney icon={<CheckCircle2 className="w-5 h-5" />} />
                <StatCard title="Remaining Locked" value={formatINR(escrow.lockedAmountInr)} isMoney icon={<Lock className="w-5 h-5" />} />
                <StatCard title="Completion" value={`${pct}%`} icon={<Tags className="w-5 h-5" />} subtitle={`${releasedCount} / ${escrow.milestones.length} milestones`} />
            </div>

            <Card className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-ink-secondary">Escrow Release Progress</span>
                    <span className="font-bold">{pct}% Released</span>
                </div>
                <div className="w-full h-2.5 bg-surface-subtle rounded-full overflow-hidden">
                    <div className="h-full bg-brand-gradient transition-all" style={{ width: `${pct}%` }} />
                </div>
            </Card>

            <div className="space-y-3">
                {escrow.milestones.map((m, idx) => (
                    <Card key={m.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-0.5 rounded bg-surface-subtle font-mono text-[11px] font-bold">
                                    M{idx + 1}
                                </span>
                                <h3 className="text-sm font-bold">{m.title}</h3>
                                <StatusBadge status={m.status} />
                            </div>
                            <p className="text-xs text-ink-muted">
                                Amount: <strong className="text-ink-primary">{formatINR(m.amountInr)}</strong> (+GST {formatINR(m.gstInr)}) • Due {formatDateIN(m.dueDate)}
                                {m.invoiceNumber && ` • Invoice: ${m.invoiceNumber}`}
                                {m.grnFileName && ` • GRN Proof: ${m.grnFileName}`}
                            </p>
                            {m.releasedAt && (
                                <p className="text-[11px] text-emerald-600 font-medium">
                                    Released on {formatDateIN(m.releasedAt)}
                                </p>
                            )}
                        </div>
                        {(m.status === 'submitted' || m.status === 'pending') && escrow.status !== 'disputed' && (
                            <Button size="sm" onClick={() => setVerifyMsId(m.id)}>
                                Verify &amp; Release e₹
                            </Button>
                        )}
                    </Card>
                ))}
            </div>

            {escrow.disputes.length > 0 && (
                <Card className="p-5 space-y-3">
                    <h3 className="text-sm font-bold flex items-center gap-2">
                        <MessageSquareWarning className="w-4 h-4 text-amber-500" />
                        Disputes ({escrow.disputes.length})
                    </h3>
                    {escrow.disputes.map((d) => (
                        <div key={d.id} className="p-3 rounded-control bg-surface-subtle border border-line-subtle space-y-2 text-xs">
                            <div className="flex items-center justify-between">
                                <span className="font-semibold">{d.reason}</span>
                                <StatusBadge status={d.status} />
                            </div>
                            {d.messages.length > 0 && (
                                <div className="space-y-1.5 pt-2 border-t border-line-subtle">
                                    {d.messages.map((msg, i) => (
                                        <div key={i} className="text-ink-secondary">
                                            <strong>{msg.sender}</strong> ({msg.role}): {msg.text}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </Card>
            )}

            <div className="grid lg:grid-cols-2 gap-6">
                <Card className="p-5 space-y-3">
                    <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold">Release Requests</h3>
                        <Button size="sm" variant="ghost" onClick={() => void loadWorkflow()}>
                            <RefreshCw className="w-3.5 h-3.5" /> Refresh
                        </Button>
                    </div>
                    {releaseRequests.length === 0 ? (
                        <p className="text-xs text-ink-muted">No release requests yet.</p>
                    ) : (
                        releaseRequests.map((r) => (
                            <div key={r.id} className="rounded-control border border-line-subtle bg-surface-subtle p-3 text-xs space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold">{formatINR(r.amountInr)}</span>
                                    <span className="rounded-full border border-line-strong px-2 py-0.5 text-[10px] font-bold">
                                        {r.status.replace(/_/g, ' ')}
                                    </span>
                                </div>
                                <p className="text-ink-muted">
                                    Requested by {r.requestedByName} • Maker {r.makerId}
                                    {r.checkerName ? ` • Checker ${r.checkerName}` : ''}
                                </p>
                                {r.rejectionReason && <p className="text-[var(--status-danger-text)]">{r.rejectionReason}</p>}
                                <div className="flex flex-wrap gap-2">
                                    {r.status === 'PENDING_APPROVAL' && (
                                        <>
                                            <Button
                                                size="sm"
                                                onClick={async () => {
                                                    try {
                                                        await decideEscrowRelease(r.id, 'APPROVED');
                                                        pushToast({ title: 'Release Approved', variant: 'success' });
                                                        await loadWorkflow();
                                                    } catch (e: any) {
                                                        pushToast({ title: 'Approval Failed', description: e?.message, variant: 'error' });
                                                    }
                                                }}
                                            >
                                                Approve
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="danger"
                                                onClick={async () => {
                                                    const reason = window.prompt('Rejection reason');
                                                    if (!reason?.trim()) return;
                                                    try {
                                                        await decideEscrowRelease(r.id, 'REJECTED', reason.trim());
                                                        pushToast({ title: 'Release Rejected', variant: 'info' });
                                                        await loadWorkflow();
                                                    } catch (e: any) {
                                                        pushToast({ title: 'Rejection Failed', description: e?.message, variant: 'error' });
                                                    }
                                                }}
                                            >
                                                Reject
                                            </Button>
                                        </>
                                    )}
                                    {r.status === 'APPROVED' && (
                                        <Button
                                            size="sm"
                                            onClick={async () => {
                                                try {
                                                    const res = await executeEscrowRelease(r.id);
                                                    pushToast({ title: 'Escrow Released', description: `${formatINR(res.data.releasedInr)} paid to vendor.`, variant: 'success' });
                                                    await loadWorkflow();
                                                } catch (e: any) {
                                                    pushToast({ title: 'Release Failed', description: e?.message, variant: 'error' });
                                                }
                                            }}
                                        >
                                            Execute Release
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </Card>

                <Card className="p-5 space-y-3">
                    <h3 className="text-sm font-bold">Escrow Refunds</h3>
                    <div className="grid sm:grid-cols-2 gap-2">
                        <Input
                            label="Refund Amount (₹)"
                            type="number"
                            value={refundAmount || ''}
                            onChange={(e) => setRefundAmount(Number(e.target.value))}
                        />
                        <Input
                            label="Refund Reason"
                            value={refundReason}
                            onChange={(e) => setRefundReason(e.target.value)}
                            placeholder="Unused balance / cancellation"
                        />
                    </div>
                    <Button
                        size="sm"
                        variant="secondary"
                        disabled={refundAmount <= 0 || !refundReason.trim()}
                        onClick={async () => {
                            try {
                                await requestEscrowRefund(escrow.id, refundAmount, refundReason.trim());
                                pushToast({ title: 'Refund Requested', description: 'A different Finance user must approve it.', variant: 'success' });
                                setRefundAmount(0);
                                setRefundReason('');
                                await loadWorkflow();
                            } catch (e: any) {
                                pushToast({ title: 'Refund Request Failed', description: e?.message, variant: 'error' });
                            }
                        }}
                    >
                        Request Refund
                    </Button>
                    {refunds.length === 0 ? (
                        <p className="text-xs text-ink-muted">No refund requests yet.</p>
                    ) : (
                        refunds.map((r) => (
                            <div key={r.id} className="rounded-control border border-line-subtle bg-surface-subtle p-3 text-xs space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold">{formatINR(r.amountInr)}</span>
                                    <span className="rounded-full border border-line-strong px-2 py-0.5 text-[10px] font-bold">{r.status}</span>
                                </div>
                                <p className="text-ink-muted">{r.reason}</p>
                                <div className="flex flex-wrap gap-2">
                                    {r.status === 'PENDING_APPROVAL' && (
                                        <Button
                                            size="sm"
                                            onClick={async () => {
                                                try {
                                                    await approveEscrowRefundRequest(r.id);
                                                    pushToast({ title: 'Refund Approved', variant: 'success' });
                                                    await loadWorkflow();
                                                } catch (e: any) {
                                                    pushToast({ title: 'Approval Failed', description: e?.message, variant: 'error' });
                                                }
                                            }}
                                        >
                                            Approve
                                        </Button>
                                    )}
                                    {r.status === 'APPROVED' && (
                                        <Button
                                            size="sm"
                                            onClick={async () => {
                                                try {
                                                    const res = await executeEscrowRefundRequest(r.id);
                                                    pushToast({ title: 'Refund Executed', description: `${formatINR(res.data.refundedInr)} returned to Treasury.`, variant: 'success' });
                                                    await loadWorkflow();
                                                } catch (e: any) {
                                                    pushToast({ title: 'Refund Failed', description: e?.message, variant: 'error' });
                                                }
                                            }}
                                        >
                                            Execute Refund
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </Card>

                <Card className="p-5 space-y-3 lg:col-span-2">
                    <h3 className="text-sm font-bold">Agreement Documents</h3>
                    <div className="flex flex-wrap items-end gap-2">
                        <Select label="Category" value={docCategory} onChange={(e) => setDocCategory(e.target.value)} className="w-56">
                            <option value="SIGNED_AGREEMENT">Signed agreement</option>
                            <option value="VENDOR_INVOICE">Vendor invoice</option>
                            <option value="DELIVERY_RECEIPT">Delivery receipt</option>
                            <option value="WORK_COMPLETION">Work completion evidence</option>
                            <option value="MILESTONE_EVIDENCE">Milestone evidence</option>
                            <option value="DISPUTE_EVIDENCE">Dispute evidence</option>
                            <option value="REFUND_SUPPORT">Refund supporting document</option>
                        </Select>
                        <label className="text-xs font-semibold text-ink-secondary">
                            Upload (PDF, PNG, JPEG, TXT, CSV, XLSX • max 2 MB)
                            <input
                                type="file"
                                accept=".pdf,.png,.jpg,.jpeg,.txt,.csv,.xlsx"
                                disabled={uploadingDoc}
                                onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    setUploadingDoc(true);
                                    try {
                                        const contentBase64 = await new Promise<string>((resolve, reject) => {
                                            const reader = new FileReader();
                                            reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
                                            reader.onerror = () => reject(reader.error);
                                            reader.readAsDataURL(file);
                                        });
                                        await uploadEscrowDocument(escrow.id, {
                                            category: docCategory,
                                            fileName: file.name,
                                            mimeType: file.type || 'application/octet-stream',
                                            contentBase64,
                                        });
                                        pushToast({ title: 'Document Uploaded', description: file.name, variant: 'success' });
                                        await loadWorkflow();
                                    } catch (err: any) {
                                        pushToast({ title: 'Upload Failed', description: err?.message, variant: 'error' });
                                    } finally {
                                        setUploadingDoc(false);
                                    }
                                }}
                                className="mt-1.5 block w-64 rounded-control border border-line-strong bg-[var(--bg-input)] px-3 py-2 text-xs text-ink-primary"
                            />
                        </label>
                    </div>
                    {documents.length === 0 ? (
                        <p className="text-xs text-ink-muted">No documents attached.</p>
                    ) : (
                        <div className="grid sm:grid-cols-2 gap-2">
                            {documents.map((d) => (
                                <div key={d.id} className="rounded-control border border-line-subtle bg-surface-subtle p-2.5 text-xs">
                                    <p className="font-semibold text-ink-primary">{d.fileName}</p>
                                    <p className="text-[11px] text-ink-muted">
                                        {d.category.replace(/_/g, ' ')} • {(d.sizeBytes / 1024).toFixed(1)} KB • {d.uploadedByName}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                </Card>
            </div>

            <ConfirmDialog
                open={Boolean(verifyMsId)}
                onClose={() => setVerifyMsId(null)}
                title="Verify Trigger & Release Escrow"
                description="Confirm GRN/Invoice trigger is verified and release milestone e₹ to the vendor wallet?"
                onConfirm={async () => {
                    if (!verifyMsId) return;
                    try {
                        const res = await verifyMilestone(verifyMsId);
                        if (res.data.pendingApproval) {
                            pushToast({
                                title: 'Approval Required',
                                description: res.data.message || 'A different Org Admin or Finance user must approve this release.',
                                variant: 'info',
                            });
                        } else {
                            pushToast({ title: 'Milestone Released', description: `${formatINR(res.data.releasedInr)} paid to vendor.`, variant: 'success' });
                        }
                    } catch (e: any) {
                        pushToast({ title: 'Release Blocked', description: e.message, variant: 'error' });
                    }
                    setVerifyMsId(null);
                }}
            />
        </div>
    );
};
