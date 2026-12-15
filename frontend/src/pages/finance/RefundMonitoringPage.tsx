import React from 'react';
import { ColumnDef } from '@tanstack/react-table';
import { RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import { AllocationRefund, RefundStatus } from '@/types';
import { fetchRefunds, fetchRefundSummary, fetchWallets, RefundSummaryData, retryAllocationRefund } from '@/api';
import { useDbStore, useToastStore } from '@/store';
import { formatINR } from '@/utils/currency';
import { formatDateTimeIN } from '@/utils/dates';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Modal, Select } from '@/components/ui/Primitives';
import { DataTable } from '@/components/shared/DataTable';

const REFUND_STATUSES: RefundStatus[] = [
    'PENDING',
    'PROCESSING',
    'WAITING_FOR_PENDING_TRANSACTIONS',
    'COMPLETED',
    'FAILED',
    'RETRY_REQUIRED',
    'ZERO_BALANCE',
    'RECONCILIATION_REQUIRED',
];

const statusStyle = (status: RefundStatus): string => {
    if (status === 'COMPLETED') return 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]';
    if (status === 'ZERO_BALANCE') return 'border-line-strong bg-surface-subtle text-ink-secondary';
    if (status === 'FAILED' || status === 'RECONCILIATION_REQUIRED')
        return 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]';
    if (status === 'RETRY_REQUIRED' || status === 'WAITING_FOR_PENDING_TRANSACTIONS')
        return 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]';
    return 'border-brand-blue/40 bg-brand-blue/10 text-[var(--text-link)]';
};

const RefundStatusBadge: React.FC<{ status: RefundStatus }> = ({ status }) => (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusStyle(status)}`}>
        {status.replace(/_/g, ' ')}
    </span>
);

export const RefundMonitoringPage: React.FC = () => {
    const { users, policies, wallets, hydrateFromServer } = useDbStore();
    const pushToast = useToastStore((s) => s.pushToast);
    const [rows, setRows] = React.useState<AllocationRefund[]>([]);
    const [summary, setSummary] = React.useState<RefundSummaryData | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [status, setStatus] = React.useState('');
    const [employeeId, setEmployeeId] = React.useState('');
    const [policyId, setPolicyId] = React.useState('');
    const [treasuryWalletId, setTreasuryWalletId] = React.useState('');
    const [from, setFrom] = React.useState('');
    const [to, setTo] = React.useState('');
    const [detail, setDetail] = React.useState<AllocationRefund | null>(null);
    const [retrying, setRetrying] = React.useState(false);

    const load = React.useCallback(async () => {
        setLoading(true);
        try {
            const [refundRes, summaryRes] = await Promise.all([
                fetchRefunds({ status, employeeId, policyId, treasuryWalletId, from, to }),
                fetchRefundSummary(),
            ]);
            setRows(refundRes.data);
            setSummary(summaryRes.data);
            await Promise.all([fetchWallets(), hydrateFromServer()]);
        } catch (e: any) {
            pushToast({ title: 'Refund Load Failed', description: e?.message || 'Unable to load refunds.', variant: 'error' });
        } finally {
            setLoading(false);
        }
    }, [status, employeeId, policyId, treasuryWalletId, from, to, pushToast]);

    React.useEffect(() => {
        void load();
        const timer = window.setInterval(() => void load(), 20000);
        return () => window.clearInterval(timer);
    }, [load]);

    const retry = async () => {
        if (!detail) return;
        setRetrying(true);
        try {
            const res = await retryAllocationRefund(detail.id);
            pushToast({
                title: 'Refund Retry',
                description: res.data.message || res.data.status.replace(/_/g, ' '),
                variant: res.data.status === 'COMPLETED' ? 'success' : 'info',
            });
            setDetail(res.data.refund);
            await load();
        } catch (e: any) {
            pushToast({ title: 'Retry Failed', description: e?.message || 'Unable to retry refund.', variant: 'error' });
        } finally {
            setRetrying(false);
        }
    };

    const columns: ColumnDef<AllocationRefund>[] = [
        {
            accessorKey: 'employeeName',
            header: 'Employee',
            cell: ({ row }) => (
                <div>
                    <p className="font-semibold text-ink-primary">{row.original.employeeName || row.original.employeeId}</p>
                    <p className="text-[11px] text-ink-muted">{row.original.department || row.original.employeeId}</p>
                </div>
            ),
        },
        { accessorKey: 'policyName', header: 'Policy' },
        {
            accessorKey: 'allocationId',
            header: 'Allocation',
            cell: ({ row }) => <span className="font-mono text-[11px]">{row.original.allocationId}</span>,
        },
        {
            accessorKey: 'allocatedInr',
            header: 'Allocated',
            cell: ({ row }) => <span className="tabular-nums">{formatINR(row.original.allocatedInr || 0)}</span>,
        },
        {
            accessorKey: 'spentInr',
            header: 'Spent',
            cell: ({ row }) => <span className="tabular-nums">{formatINR(row.original.spentInr || 0)}</span>,
        },
        {
            accessorKey: 'reservedInr',
            header: 'Reserved',
            cell: ({ row }) => <span className="tabular-nums">{formatINR(row.original.reservedInr || 0)}</span>,
        },
        {
            accessorKey: 'remainingInr',
            header: 'Remaining',
            cell: ({ row }) => <span className="tabular-nums">{formatINR(row.original.remainingInr || 0)}</span>,
        },
        {
            accessorKey: 'refundAmountInr',
            header: 'Refund',
            cell: ({ row }) => <span className="tabular-nums font-semibold">{formatINR(row.original.refundAmountInr || 0)}</span>,
        },
        {
            accessorKey: 'treasuryWalletId',
            header: 'Treasury Wallet',
            cell: ({ row }) => (
                <span className="text-[11px] text-ink-muted">
                    {row.original.treasuryWalletName || row.original.treasuryWalletId || 'Unassigned'}
                </span>
            ),
        },
        {
            accessorKey: 'status',
            header: 'Status',
            cell: ({ row }) => <RefundStatusBadge status={row.original.status} />,
        },
        {
            accessorKey: 'allocationExpiry',
            header: 'Expiry',
            cell: ({ row }) => (
                <span className="whitespace-nowrap text-[11px] text-ink-muted">
                    {row.original.allocationExpiry ? formatDateTimeIN(row.original.allocationExpiry) : '—'}
                </span>
            ),
        },
        {
            accessorKey: 'completedAt',
            header: 'Completed',
            cell: ({ row }) => (
                <span className="whitespace-nowrap text-[11px] text-ink-muted">
                    {row.original.completedAt ? formatDateTimeIN(row.original.completedAt) : '—'}
                </span>
            ),
        },
        {
            accessorKey: 'journalReference',
            header: 'Journal',
            cell: ({ row }) => (
                <div className="text-[11px]">
                    <p className="font-mono">{row.original.journalReference || '—'}</p>
                    <p className="font-mono text-ink-muted">{row.original.transactionId || ''}</p>
                </div>
            ),
        },
    ];

    const summaryCards: Array<{ label: string; value: string | number }> = [
        { label: 'Total Funds Allocated', value: summary ? formatINR(summary.totalAllocatedInr) : '—' },
        { label: 'Total Funds Spent', value: summary ? formatINR(summary.totalSpentInr) : '—' },
        { label: 'Total Unspent Recovered', value: summary ? formatINR(summary.totalRecoveredInr) : '—' },
        { label: 'Pending Refunds', value: summary?.pendingRefunds ?? '—' },
        { label: 'Failed Refunds', value: summary?.failedRefunds ?? '—' },
        { label: 'Awaiting Expiry Processing', value: summary?.awaitingExpiryProcessing ?? '—' },
    ];

    const treasuryWallets = wallets.filter((w) => w.ownerType === 'treasury');

    return (
        <div>
            <PageHeader
                title="Policy Expiry & Treasury Clawback"
                breadcrumbs={['Finance', 'Expiry & Clawback']}
                action={
                    <Button variant="secondary" loading={loading} onClick={() => void load()}>
                        <RefreshCw className="h-4 w-4" /> Refresh
                    </Button>
                }
            />

            <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {summaryCards.map((c) => (
                    <Card key={c.label} className="p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{c.label}</p>
                        <p className="mt-1 text-xl font-extrabold tabular-nums">{c.value}</p>
                    </Card>
                ))}
            </div>

            {summary && summary.reconciliationRequired > 0 && (
                <Card className="mb-4 border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-4">
                    <p className="flex items-center gap-2 text-sm font-semibold text-[var(--status-warning-text)]">
                        <ShieldAlert className="h-4 w-4" /> {summary.reconciliationRequired} refund(s) need authorised financial reconciliation
                    </p>
                    <p className="mt-1 text-xs text-[var(--status-warning-text)]">
                        These historical allocations have no reliably identifiable original Treasury wallet. No refund destination was guessed.
                    </p>
                </Card>
            )}

            <div className="mb-3 flex flex-wrap items-end gap-2">
                <Select label="Refund Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-56">
                    <option value="">All statuses</option>
                    {REFUND_STATUSES.map((s) => (
                        <option key={s} value={s}>
                            {s.replace(/_/g, ' ')}
                        </option>
                    ))}
                </Select>
                <Select label="Employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className="w-48">
                    <option value="">All employees</option>
                    {users
                        .filter((u) => u.role === 'employee')
                        .map((u) => (
                            <option key={u.id} value={u.id}>
                                {u.name}
                            </option>
                        ))}
                </Select>
                <Select label="Policy" value={policyId} onChange={(e) => setPolicyId(e.target.value)} className="w-52">
                    <option value="">All policies</option>
                    {policies.map((p) => (
                        <option key={p.id} value={p.id}>
                            {p.name}
                        </option>
                    ))}
                </Select>
                <Select label="Treasury Wallet" value={treasuryWalletId} onChange={(e) => setTreasuryWalletId(e.target.value)} className="w-56">
                    <option value="">All treasury wallets</option>
                    {treasuryWallets.map((w) => (
                        <option key={w.id} value={w.id}>
                            {w.ownerName}
                        </option>
                    ))}
                </Select>
                <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
                <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
                <Button
                    variant="ghost"
                    onClick={() => {
                        setStatus('');
                        setEmployeeId('');
                        setPolicyId('');
                        setTreasuryWalletId('');
                        setFrom('');
                        setTo('');
                    }}
                >
                    Reset
                </Button>
            </div>

            <DataTable
                data={rows}
                columns={columns}
                tableKey="allocation-refunds"
                searchPlaceholder="Search employee, policy, allocation, status…"
                exportFilename="treasury-refunds.csv"
                onRowClick={setDetail}
            />

            <Modal
                open={Boolean(detail)}
                onClose={() => setDetail(null)}
                title={detail ? `Refund ${detail.id}` : 'Refund'}
                subtitle={detail ? `${detail.employeeName || detail.employeeId} • ${detail.policyName || detail.policyId}` : undefined}
                maxWidth="max-w-3xl"
            >
                {detail && (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <RefundStatusBadge status={detail.status} />
                            <span className="text-xs text-ink-muted">Attempts: {detail.attempts}</span>
                            {detail.nextRetryAt && (
                                <span className="text-xs text-ink-muted">Next retry: {formatDateTimeIN(detail.nextRetryAt)}</span>
                            )}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {[
                                ['Employee', `${detail.employeeName || detail.employeeId} (${detail.employeeId})`],
                                ['Department', detail.department || '—'],
                                ['Policy', detail.policyName || detail.policyId],
                                ['Allocation', detail.allocationId],
                                ['Employee Wallet', detail.employeeWalletId],
                                ['Treasury Wallet', detail.treasuryWalletName || detail.treasuryWalletId || 'Unassigned'],
                                ['Allocated', formatINR(detail.allocatedInr || 0)],
                                ['Spent', formatINR(detail.spentInr || 0)],
                                ['Reserved', formatINR(detail.reservedInr || 0)],
                                ['Remaining', formatINR(detail.remainingInr || 0)],
                                ['Refund Amount', formatINR(detail.refundAmountInr || 0)],
                                ['Transaction ID', detail.transactionId || '—'],
                                ['Journal Reference', detail.journalReference || '—'],
                                ['Allocation Expiry', detail.allocationExpiry ? formatDateTimeIN(detail.allocationExpiry) : '—'],
                                ['Policy Expiry', detail.policyExpiry ? formatDateTimeIN(detail.policyExpiry) : '—'],
                                ['Initiated', formatDateTimeIN(detail.initiatedAt)],
                                ['Completed', detail.completedAt ? formatDateTimeIN(detail.completedAt) : '—'],
                                ['Last Attempt', detail.lastProcessingAttempt ? formatDateTimeIN(detail.lastProcessingAttempt) : '—'],
                            ].map(([label, value]) => (
                                <div key={label} className="rounded-control border border-line-subtle bg-surface-subtle p-3">
                                    <p className="text-[11px] uppercase tracking-wide text-ink-muted">{label}</p>
                                    <p className="mt-0.5 break-all text-sm font-medium text-ink-primary">{value}</p>
                                </div>
                            ))}
                        </div>
                        {detail.failureReason && (
                            <div className="rounded-control border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-text)]">
                                <p className="font-semibold">Failure reason</p>
                                <p className="mt-1">{detail.failureReason}</p>
                            </div>
                        )}
                        <div className="flex justify-end gap-2">
                            <Button variant="secondary" onClick={() => setDetail(null)}>
                                Close
                            </Button>
                            {(detail.status === 'FAILED' || detail.status === 'RETRY_REQUIRED') && (
                                <Button loading={retrying} onClick={() => void retry()}>
                                    <RotateCcw className="h-4 w-4" /> Retry Refund
                                </Button>
                            )}
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    );
};
