import React from 'react';
import { ColumnDef } from '@tanstack/react-table';
import { CheckCircle2, Download, Filter, Landmark, Printer, RotateCcw, Search, ShieldAlert, TrendingUp } from 'lucide-react';
import { ReconciliationItem, Transaction } from '@/types';
import {
    fetchAccounts,
    fetchAllocations,
    fetchBills,
    fetchEscrows,
    fetchGstReports,
    fetchReconciliation,
    fetchReferenceData,
    fetchReportsSummary,
    fetchTransactions,
    fetchWallets,
    toggleReconciliationItem,
} from '@/api';
import { useDbStore, useToastStore } from '@/store';
import { buildDeclineCategoryData } from '@/utils/analytics';
import { formatINR } from '@/utils/currency';
import { exportToCsv } from '@/utils/csv';
import { daysUntil, formatDateIN, formatDateTimeIN } from '@/utils/dates';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Modal } from '@/components/ui/Primitives';
import { EmptyState, ReasonCodeChip, RuleCheckAnimation, StatCard, StatusBadge } from '@/components/shared/SharedComponents';
import { DataTable } from '@/components/shared/DataTable';
import { CashflowTrendChart, CategoryBarChart, DistributionPieChart, PolicyComparisonBarChart } from '@/components/charts/Charts';

export const TransactionsDayBook: React.FC = () => {
    const transactions = useDbStore((s) => s.transactions);
    const [selectedTxn, setSelectedTxn] = React.useState<Transaction | null>(null);

    React.useEffect(() => {
        void fetchTransactions();
    }, []);

    const columns: ColumnDef<Transaction>[] = [
        { accessorKey: 'voucherNo', header: 'Voucher', cell: ({ row }) => <span className="font-mono text-xs font-semibold">{row.original.voucherNo}</span> },
        { accessorKey: 'counterpartyName', header: 'Counterparty / Merchant' },
        { accessorKey: 'mccLabel', header: 'Category (MCC)' },
        { accessorKey: 'amountInr', header: 'Amount', cell: ({ row }) => <span className="tabular-nums font-semibold">{formatINR(row.original.amountInr)}</span> },
        { accessorKey: 'decision', header: 'Decision', cell: ({ row }) => <StatusBadge status={row.original.decision} /> },
        { accessorKey: 'reasonCode', header: 'Rule / Reason', cell: ({ row }) => <ReasonCodeChip code={row.original.reasonCode} /> },
        { accessorKey: 'erpSyncStatus', header: 'ERP', cell: ({ row }) => <StatusBadge status={row.original.erpSyncStatus} /> },
    ];

    return (
        <div>
            <PageHeader
                title="Transactions Day Book"
                breadcrumbs={['Finance', 'Day Book']}
            />
            <DataTable
                data={transactions}
                columns={columns}
                filterTabs={[
                    { label: `All (${transactions.length})`, predicate: () => true },
                    { label: 'Passed', predicate: (t) => t.decision === 'passed' },
                    { label: 'Declined', predicate: (t) => t.decision === 'declined' },
                    { label: 'Auto-Refunded', predicate: (t) => t.decision === 'refunded' },
                ]}
                onRowClick={(t) => setSelectedTxn(t)}
                exportFilename="day-book.csv"
            />

            <Modal
                open={Boolean(selectedTxn)}
                onClose={() => setSelectedTxn(null)}
                title={`Voucher ${selectedTxn?.voucherNo}`}
                subtitle={`${selectedTxn?.counterpartyName} • ${selectedTxn ? formatDateTimeIN(selectedTxn.timestamp) : ''}`}
            >
                {selectedTxn && (
                    <div className="space-y-4 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-control bg-surface-subtle">
                            <div>
                                <p className="text-xs text-ink-muted">Idempotency Key</p>
                                <p className="font-mono text-xs">{selectedTxn.idempotencyKey}</p>
                            </div>
                            <ReasonCodeChip code={selectedTxn.reasonCode} />
                        </div>

                        <div>
                            <p className="text-xs font-bold uppercase text-ink-muted mb-2">4-Rule Evaluation Snapshot</p>
                            <RuleCheckAnimation results={selectedTxn.ruleResults} />
                        </div>

                        {selectedTxn.ledgerLines.length > 0 && (
                            <div>
                                <p className="text-xs font-bold uppercase text-ink-muted mb-2">Double-Entry Journal Lines</p>
                                <table className="w-full text-xs border border-line-subtle rounded-control overflow-hidden">
                                    <thead className="bg-surface-subtle">
                                        <tr>
                                            <th className="p-2 text-left">Account</th>
                                            <th className="p-2 text-right">Debit</th>
                                            <th className="p-2 text-right">Credit</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {selectedTxn.ledgerLines.map((l) => (
                                            <tr key={l.id} className="border-t border-line-subtle">
                                                <td className="p-2">{l.accountCode} • {l.accountName}</td>
                                                <td className="p-2 text-right tabular-nums">{l.debitInr ? formatINR(l.debitInr) : '—'}</td>
                                                <td className="p-2 text-right tabular-nums">{l.creditInr ? formatINR(l.creditInr) : '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}
            </Modal>
        </div>
    );
};

export const LedgerTrialBalance: React.FC = () => {
    const accounts = useDbStore((s) => s.accounts);

    React.useEffect(() => {
        void fetchAccounts();
    }, []);

    const totalDr = accounts.reduce((s, a) => s + a.debitTotalInr, 0);
    const totalCr = accounts.reduce((s, a) => s + a.creditTotalInr, 0);

    return (
        <div>
            <PageHeader
                title="Ledger & Trial Balance"
                breadcrumbs={['Finance', 'Trial Balance']}
                action={
                    <Button variant="secondary" onClick={() => exportToCsv('trial-balance.csv', accounts as any)}>
                        <Download className="w-4 h-4" /> Export Trial Balance
                    </Button>
                }
            />
            <Card className="overflow-hidden">
                <table className="w-full text-sm">
                    <thead className="bg-surface-subtle border-b border-line-subtle text-xs uppercase text-ink-muted">
                        <tr>
                            <th className="p-3.5 text-left">Code</th>
                            <th className="p-3.5 text-left">Account Name</th>
                            <th className="p-3.5 text-left">Group</th>
                            <th className="p-3.5 text-right">Debit (Dr)</th>
                            <th className="p-3.5 text-right">Credit (Cr)</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                        {accounts.map((a) => (
                            <tr key={a.code} className="hover:bg-hover">
                                <td className="p-3.5 font-mono text-xs">{a.code}</td>
                                <td className="p-3.5 font-semibold">{a.name}</td>
                                <td className="p-3.5 text-xs text-ink-muted">{a.type}</td>
                                <td className="p-3.5 text-right tabular-nums">{formatINR(a.debitTotalInr)}</td>
                                <td className="p-3.5 text-right tabular-nums">{formatINR(a.creditTotalInr)}</td>
                            </tr>
                        ))}
                    </tbody>
                    <tfoot className="bg-surface-subtle font-bold border-t-2 border-line-strong">
                        <tr>
                            <td colSpan={3} className="p-3.5">Total Trial Balance</td>
                            <td className="p-3.5 text-right tabular-nums">{formatINR(totalDr)}</td>
                            <td className="p-3.5 text-right tabular-nums">{formatINR(totalCr)}</td>
                        </tr>
                    </tfoot>
                </table>
            </Card>
        </div>
    );
};

export const ReconciliationPage: React.FC = () => {
    const reconciliation = useDbStore((s) => s.reconciliation);
    const pushToast = useToastStore((s) => s.pushToast);
    const [summary, setSummary] = React.useState<{ netDifferenceInr: number; matchedCount: number; unmatchedCount: number } | null>(null);

    const loadRecon = React.useCallback(() => {
        fetchReconciliation()
            .then((res) => setSummary(res.summary))
            .catch(() => {
                // handled by UI
            });
    }, []);

    React.useEffect(() => {
        loadRecon();
    }, [loadRecon]);

    return (
        <div>
            <PageHeader
                title="Ledger vs ERP / Bank Reconciliation"
                breadcrumbs={['Finance', 'Reconciliation']}
            />
            <div className="grid sm:grid-cols-3 gap-4 mb-6">
                <StatCard title="Matched Entries" value={summary?.matchedCount ?? 0} icon={<StatusBadge status="matched" />} />
                <StatCard title="Unmatched / Variance" value={summary?.unmatchedCount ?? 0} icon={<StatusBadge status="unmatched" />} />
                <StatCard title="Net Variance (Test e₹)" value={formatINR(summary?.netDifferenceInr ?? 0)} isMoney icon={<StatusBadge status="variance" />} />
            </div>

            <Card className="overflow-hidden">
                <table className="w-full text-sm">
                    <thead className="bg-surface-subtle text-xs uppercase text-ink-muted">
                        <tr>
                            <th className="p-3.5 text-left">Voucher</th>
                            <th className="p-3.5 text-left">Description</th>
                            <th className="p-3.5 text-left">Source</th>
                            <th className="p-3.5 text-right">Ledger</th>
                            <th className="p-3.5 text-right">ERP / Bank</th>
                            <th className="p-3.5 text-center">Status</th>
                            <th className="p-3.5 text-right">Action</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                        {reconciliation.map((r: ReconciliationItem) => (
                            <tr key={r.id}>
                                <td className="p-3.5 font-mono text-xs">{r.voucherNo}</td>
                                <td className="p-3.5 font-medium">{r.description}</td>
                                <td className="p-3.5 text-xs">{r.source}</td>
                                <td className="p-3.5 text-right tabular-nums">{formatINR(r.ledgerAmountInr)}</td>
                                <td className="p-3.5 text-right tabular-nums">{r.erpBankAmountInr !== null ? formatINR(r.erpBankAmountInr) : 'Missing'}</td>
                                <td className="p-3.5 text-center"><StatusBadge status={r.status} /></td>
                                <td className="p-3.5 text-right">
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={async () => {
                                            try {
                                                const res = await toggleReconciliationItem(r.id);
                                                loadRecon();
                                                pushToast({ title: `Marked ${res.data.status}`, variant: 'info' });
                                            } catch (e: any) {
                                                pushToast({ title: 'Update Failed', description: e?.message || 'Unable to update reconciliation.', variant: 'error' });
                                            }
                                        }}
                                    >
                                        {r.status === 'matched' ? 'Unmatch' : 'Match Now'}
                                    </Button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Card>
        </div>
    );
};

export const GstReportsPage: React.FC = () => {
    const { transactions, bills } = useDbStore();
    const [gstSummary, setGstSummary] = React.useState<{
        eligibleTransactions: Transaction[];
        totalInputGstInr: number;
        totalOutputGstInr: number;
        outputGstSubtitle: string;
        eligibleVoucherCount: number;
    } | null>(null);

    React.useEffect(() => {
        fetchGstReports()
            .then((data) => setGstSummary(data))
            .catch(() => {
                // handled by store
            });
    }, []);

    const inputGstTxns = gstSummary?.eligibleTransactions ?? transactions.filter((t) => t.decision === 'passed' && t.gstInr > 0);
    const totalInputGst = gstSummary?.totalInputGstInr ?? (inputGstTxns.reduce((s, t) => s + t.gstInr, 0) + bills.reduce((s, b) => s + b.gstInr, 0));
    const totalOutputGst = gstSummary?.totalOutputGstInr ?? 0;
    const outputGstSubtitle = gstSummary?.outputGstSubtitle || '';
    const eligibleCount = gstSummary?.eligibleVoucherCount ?? (inputGstTxns.length + bills.filter((b) => b.gstInr > 0).length);

    return (
        <div>
            <PageHeader
                title="GST Ledgers & Input Tax Credit Summary"
                breadcrumbs={['Finance', 'GST Reports']}
                action={
                    <Button variant="secondary" onClick={() => exportToCsv('gst-input-summary.csv', inputGstTxns as any)}>
                        <Download className="w-4 h-4" /> Export GST CSV
                    </Button>
                }
            />
            <div className="grid sm:grid-cols-3 gap-4 mb-6">
                <StatCard title="Input GST Credit (CGST + SGST)" value={formatINR(totalInputGst)} isMoney icon={<StatusBadge status="synced" />} />
                <StatCard title="Eligible Tax Vouchers" value={eligibleCount} icon={<StatusBadge status="passed" />} />
                <StatCard title="Output GST Liability" value={formatINR(totalOutputGst)} isMoney icon={<StatusBadge status="active" />} subtitle={outputGstSubtitle} />
            </div>
            <Card className="overflow-hidden">
                <table className="w-full text-sm">
                    <thead className="bg-surface-subtle text-xs uppercase text-ink-muted">
                        <tr>
                            <th className="p-3.5 text-left">Voucher / Invoice</th>
                            <th className="p-3.5 text-left">Counterparty</th>
                            <th className="p-3.5 text-right">Total Amount</th>
                            <th className="p-3.5 text-right">Input GST Credit</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                        {inputGstTxns.map((t) => (
                            <tr key={t.id}>
                                <td className="p-3.5 font-mono text-xs">{t.voucherNo}</td>
                                <td className="p-3.5 font-medium">{t.counterpartyName}</td>
                                <td className="p-3.5 text-right tabular-nums">{formatINR(t.amountInr)}</td>
                                <td className="p-3.5 text-right tabular-nums font-semibold">{formatINR(t.gstInr)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Card>
        </div>
    );
};

export const ReportsHubPage: React.FC = () => {
    const {
        transactions,
        policies,
        vendors,
        allocations,
        escrows,
        wallets,
        bills,
        referenceData,
    } = useDbStore();

    const [range, setRange] = React.useState<'7d' | '30d' | '90d' | 'all'>('all');
    const [txnType, setTxnType] = React.useState<'all' | Transaction['type']>('all');
    const [selectedCategory, setSelectedCategory] = React.useState<string | null>(null);
    const [activeTab, setActiveTab] = React.useState<'transactions' | 'policies' | 'vendors' | 'allocations'>('transactions');
    const [search, setSearch] = React.useState('');
    const [selectedTxn, setSelectedTxn] = React.useState<Transaction | null>(null);

    React.useEffect(() => {
        void fetchReportsSummary();
        void fetchAllocations();
        void fetchEscrows();
        void fetchWallets();
        void fetchBills();
        void fetchReferenceData();
    }, []);

    const filteredTxns = React.useMemo(() => {
        const nowMs = Date.now();
        const rangeDays = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : null;
        const cutoffMs = rangeDays ? nowMs - rangeDays * 86400000 : null;
        const q = search.trim().toLowerCase();

        return transactions.filter((t) => {
            if (cutoffMs !== null) {
                const ts = new Date(t.timestamp).getTime();
                if (!Number.isNaN(ts) && ts < cutoffMs) return false;
            }
            if (txnType !== 'all' && t.type !== txnType) return false;
            if (selectedCategory && (t.mccLabel || 'Other') !== selectedCategory) return false;
            if (!q) return true;
            return (
                t.voucherNo.toLowerCase().includes(q) ||
                t.counterpartyName.toLowerCase().includes(q) ||
                t.actorName.toLowerCase().includes(q) ||
                t.mccLabel.toLowerCase().includes(q) ||
                t.reasonCode.toLowerCase().includes(q)
            );
        });
    }, [transactions, range, txnType, selectedCategory, search]);

    const passed = React.useMemo(() => filteredTxns.filter((t) => t.decision === 'passed'), [filteredTxns]);
    const declined = React.useMemo(() => filteredTxns.filter((t) => t.decision === 'declined'), [filteredTxns]);
    const settledTotal = passed.reduce((s, t) => s + t.amountInr, 0);
    const blockedTotal = declined.reduce((s, t) => s + t.amountInr, 0);
    const totalAttempts = passed.length + declined.length;
    const complianceRate = totalAttempts > 0 ? Math.round((passed.length / totalAttempts) * 100) : 100;

    const treasuryWallet = wallets.find((w) => w.walletType === 'ORG_POOL' || w.ownerType === 'treasury');
    const escrowWallet = wallets.find((w) => w.walletType === 'ESCROW_POOL' || w.ownerType === 'escrow');
    const getBal = (w?: typeof treasuryWallet) =>
        !w ? 0 : w.balancePaise !== undefined ? w.balancePaise / 100 : w.balanceInr;
    const treasuryReserves = getBal(treasuryWallet) + getBal(escrowWallet);

    const vendorPayoutTotal = vendors.reduce((s, v) => s + v.totalReceivedInr, 0);
    const totalInputGst =
        passed.reduce((s, t) => s + t.gstInr, 0) +
        bills.filter((b) => b.status === 'paid').reduce((s, b) => s + b.gstInr, 0);

    // Cashflow trend series
    const trendSeries = React.useMemo(() => {
        const dayCount = range === '7d' ? 7 : range === '30d' ? 14 : 10;
        const buckets = new Map<string, { label: string; settled: number; blocked: number; sortKey: string }>();

        if (range === '7d' || range === '30d') {
            const now = new Date();
            for (let i = dayCount - 1; i >= 0; i--) {
                const d = new Date(now);
                d.setDate(now.getDate() - i);
                const key = d.toISOString().slice(0, 10);
                buckets.set(key, {
                    label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
                    settled: 0,
                    blocked: 0,
                    sortKey: key,
                });
            }
        }

        for (const t of filteredTxns) {
            const key = t.timestamp.slice(0, 10);
            if (!buckets.has(key)) {
                if (range === '7d' || range === '30d') continue;
                const d = new Date(t.timestamp);
                buckets.set(key, {
                    label: Number.isNaN(d.getTime())
                        ? key
                        : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
                    settled: 0,
                    blocked: 0,
                    sortKey: key,
                });
            }
            const b = buckets.get(key)!;
            if (t.decision === 'passed') b.settled += t.amountInr;
            else if (t.decision === 'declined') b.blocked += t.amountInr;
        }

        return Array.from(buckets.values())
            .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
            .map(({ label, settled, blocked }) => ({ label, settled, blocked }));
    }, [filteredTxns, range]);

    // Spend by category (MCC label)
    const categoryBreakdown = React.useMemo(() => {
        const map = new Map<string, { name: string; value: number; count: number }>();
        for (const t of passed) {
            const cat = t.mccLabel || 'Other';
            const prev = map.get(cat) || { name: cat, value: 0, count: 0 };
            prev.value += t.amountInr;
            prev.count += 1;
            map.set(cat, prev);
        }
        return Array.from(map.values()).sort((a, b) => b.value - a.value);
    }, [passed]);

    // Policy comparison chart data
    const policyChartData = React.useMemo(
        () =>
            policies.map((p) => ({
                fullName: p.name,
                shortName: p.name.length > 14 ? `${p.name.slice(0, 13)}…` : p.name,
                budget: p.budgetInr,
                spent: p.spentInr,
            })),
        [policies]
    );

    // Decline guardrail breakdown
    const declineData = React.useMemo(
        () => buildDeclineCategoryData(filteredTxns, referenceData.reasonCodeDocs).filter((d) => d.value > 0),
        [filteredTxns, referenceData.reasonCodeDocs]
    );

    const hasActiveFilters = range !== 'all' || txnType !== 'all' || Boolean(selectedCategory) || Boolean(search.trim());

    const handleExportCurrent = () => {
        if (activeTab === 'transactions') {
            exportToCsv('rupee-vault-transactions-report.csv', filteredTxns as any);
        } else if (activeTab === 'policies') {
            exportToCsv(
                'rupee-vault-policies-report.csv',
                policies.map((p) => ({
                    id: p.id,
                    name: p.name,
                    budgetInr: p.budgetInr,
                    spentInr: p.spentInr,
                    remainingInr: Math.max(0, p.budgetInr - p.spentInr),
                    utilisationPct: p.budgetInr > 0 ? Math.round((p.spentInr / p.budgetInr) * 100) : 0,
                    status: p.status,
                }))
            );
        } else if (activeTab === 'vendors') {
            exportToCsv('rupee-vault-vendors-report.csv', vendors as any);
        } else {
            exportToCsv('rupee-vault-allocations-report.csv', allocations as any);
        }
    };

    return (
        <div className="space-y-6">
            <PageHeader
                title="Financial Analytics & Reports Hub"
                subtitle="Interactive cashflow intelligence, rule-engine savings, and real-time audit exports."
                breadcrumbs={['Finance', 'Reports Hub']}
                action={
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" onClick={handleExportCurrent}>
                            <Download className="w-4 h-4" /> Export CSV
                        </Button>
                        <Button onClick={() => window.print()}>
                            <Printer className="w-4 h-4" /> Print / PDF
                        </Button>
                    </div>
                }
            />

            {/* Interactive Filter Toolbar */}
            <Card className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted mr-1">
                        <Filter className="w-3.5 h-3.5" /> Period:
                    </span>
                    {(
                        [
                            ['7d', 'Last 7 Days'],
                            ['30d', 'Last 30 Days'],
                            ['90d', 'Last 90 Days'],
                            ['all', 'All Time'],
                        ] as const
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setRange(key)}
                            className={`px-3 py-1.5 rounded-control text-xs font-semibold transition ${
                                range === key
                                    ? 'bg-brand-gradient text-white'
                                    : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <select
                        aria-label="Filter by transaction type"
                        value={txnType}
                        onChange={(e) => setTxnType(e.target.value as any)}
                        className="h-9 px-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs font-semibold text-ink-primary"
                    >
                        <option value="all">All Transaction Flows</option>
                        <option value="spend">Employee Spend</option>
                        <option value="allocation">Tagged Allocations</option>
                        <option value="escrow_release">Escrow Releases</option>
                        <option value="bill_payment">Company Bills</option>
                        <option value="TREASURY_TOPUP">Treasury Top-Ups</option>
                        <option value="clawback">Clawbacks / Sweeps</option>
                    </select>

                    {selectedCategory && (
                        <button
                            type="button"
                            onClick={() => setSelectedCategory(null)}
                            className="px-2.5 py-1.5 rounded-control text-xs font-semibold bg-brand-blue/10 text-brand-blue border border-brand-blue/30"
                        >
                            Category: {selectedCategory} ×
                        </button>
                    )}

                    {hasActiveFilters && (
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                setRange('all');
                                setTxnType('all');
                                setSelectedCategory(null);
                                setSearch('');
                            }}
                        >
                            <RotateCcw className="w-3.5 h-3.5" /> Reset
                        </Button>
                    )}
                </div>
            </Card>

            {/* Executive KPI Strip */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                    title="Settled Volume"
                    value={formatINR(settledTotal)}
                    isMoney
                    icon={<TrendingUp className="w-5 h-5" />}
                    subtitle={`${passed.length} settled vouchers • ${complianceRate}% pass rate`}
                />
                <StatCard
                    title="Out-of-Policy Blocked"
                    value={formatINR(blockedTotal)}
                    isMoney
                    icon={<ShieldAlert className="w-5 h-5" />}
                    subtitle={`${declined.length} rule-blocked attempt(s) saved`}
                />
                <StatCard
                    title="Treasury & Escrow Reserves"
                    value={formatINR(treasuryReserves)}
                    isMoney
                    icon={<Landmark className="w-5 h-5" />}
                    subtitle={`Treasury ${formatINR(getBal(treasuryWallet))} • Escrow ${formatINR(getBal(escrowWallet))}`}
                />
                <StatCard
                    title="Vendor Payouts & ITC"
                    value={formatINR(vendorPayoutTotal)}
                    isMoney
                    icon={<CheckCircle2 className="w-5 h-5" />}
                    subtitle={`Input GST Credit: ${formatINR(totalInputGst)}`}
                />
            </div>

            {/* Primary Analytics Charts */}
            <div className="grid lg:grid-cols-12 gap-6">
                <Card className="p-5 lg:col-span-7 space-y-3">
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className="text-sm font-bold">Cashflow &amp; Guardrail Trend</h3>
                            <p className="text-xs text-ink-muted">Settled volume vs rule-blocked spend over time</p>
                        </div>
                        <span className="text-xs font-semibold text-ink-muted">{filteredTxns.length} records</span>
                    </div>
                    {trendSeries.length === 0 ? (
                        <EmptyState title="No Trend Data" description="No transactions match the selected filters." />
                    ) : (
                        <CashflowTrendChart data={trendSeries} />
                    )}
                </Card>

                <Card className="p-5 lg:col-span-5 space-y-3">
                    <div>
                        <h3 className="text-sm font-bold">Settled Volume by Category</h3>
                        <p className="text-xs text-ink-muted">Click a category below to filter the entire report</p>
                    </div>
                    {categoryBreakdown.length === 0 ? (
                        <EmptyState title="No Category Spend" description="No settled transactions in this filter window." />
                    ) : (
                        <>
                            <DistributionPieChart data={categoryBreakdown} height={190} valueType="currency" />
                            <div className="space-y-1.5 max-h-36 overflow-y-auto pt-1">
                                {categoryBreakdown.map((c) => {
                                    const pct = settledTotal > 0 ? Math.round((c.value / settledTotal) * 100) : 0;
                                    const active = selectedCategory === c.name;
                                    return (
                                        <button
                                            key={c.name}
                                            type="button"
                                            onClick={() => setSelectedCategory(active ? null : c.name)}
                                            className={`w-full flex items-center justify-between text-xs p-2 rounded-control transition ${
                                                active ? 'bg-brand-blue/10 border border-brand-blue/30 font-semibold' : 'bg-surface-subtle hover:bg-hover'
                                            }`}
                                        >
                                            <span className="truncate text-left">{c.name} ({c.count})</span>
                                            <span className="tabular-nums font-semibold shrink-0 ml-2">
                                                {formatINR(c.value)} ({pct}%)
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </Card>
            </div>

            {/* Policy Utilisation & Rule Guardrails */}
            <div className="grid lg:grid-cols-12 gap-6">
                <Card className="p-5 lg:col-span-7 space-y-3">
                    <div>
                        <h3 className="text-sm font-bold">Budget Cap vs Utilisation by Policy</h3>
                        <p className="text-xs text-ink-muted">Hover over bars for full policy names and exact INR figures</p>
                    </div>
                    {policyChartData.length === 0 ? (
                        <EmptyState title="No Policies" description="Create a policy in Rule Engine to view utilisation." />
                    ) : (
                        <PolicyComparisonBarChart data={policyChartData} />
                    )}
                </Card>

                <Card className="p-5 lg:col-span-5 space-y-3">
                    <div>
                        <h3 className="text-sm font-bold">Rule Engine Declines by Reason</h3>
                        <p className="text-xs text-ink-muted">Out-of-policy attempts stopped before settlement</p>
                    </div>
                    {declineData.length === 0 ? (
                        <div className="py-12 text-center text-xs text-ink-muted">
                            No declined transactions in the current filter window.
                        </div>
                    ) : (
                        <CategoryBarChart data={declineData} height={240} />
                    )}
                </Card>
            </div>

            {/* Interactive Drill-Down Report Tables */}
            <Card className="overflow-hidden">
                <div className="p-4 border-b border-line-subtle flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-1.5">
                        {(
                            [
                                ['transactions', `Transactions (${filteredTxns.length})`],
                                ['policies', `Policy Budgets (${policies.length})`],
                                ['vendors', `Vendor Escrows (${vendors.length})`],
                                ['allocations', `Employee Allocations (${allocations.length})`],
                            ] as const
                        ).map(([tab, label]) => (
                            <button
                                key={tab}
                                type="button"
                                onClick={() => setActiveTab(tab)}
                                className={`px-3 py-1.5 rounded-control text-xs font-semibold transition ${
                                    activeTab === tab
                                        ? 'bg-brand-gradient text-white'
                                        : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {activeTab === 'transactions' && (
                        <div className="relative w-full md:w-72">
                            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Search voucher, merchant, actor..."
                                className="w-full h-9 pl-9 pr-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs text-ink-primary placeholder:text-ink-muted"
                            />
                        </div>
                    )}
                </div>

                {activeTab === 'transactions' && (
                    <div className="overflow-x-auto">
                        {filteredTxns.length === 0 ? (
                            <p className="p-6 text-center text-xs text-ink-muted">No transactions match your current filters.</p>
                        ) : (
                            <table className="w-full text-xs">
                                <thead className="bg-surface-subtle uppercase text-ink-muted">
                                    <tr>
                                        <th className="p-3 text-left">Voucher</th>
                                        <th className="p-3 text-left">Actor</th>
                                        <th className="p-3 text-left">Counterparty / Category</th>
                                        <th className="p-3 text-left">Flow Type</th>
                                        <th className="p-3 text-right">Amount</th>
                                        <th className="p-3 text-center">Decision</th>
                                        <th className="p-3 text-left">Rule Code</th>
                                        <th className="p-3 text-right">Timestamp</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-line-subtle">
                                    {filteredTxns.map((t) => (
                                        <tr
                                            key={t.id}
                                            onClick={() => setSelectedTxn(t)}
                                            className="hover:bg-hover/50 cursor-pointer transition"
                                        >
                                            <td className="p-3 font-mono font-semibold">{t.voucherNo}</td>
                                            <td className="p-3">{t.actorName}</td>
                                            <td className="p-3">
                                                <div className="font-semibold text-ink-primary">{t.counterpartyName}</div>
                                                <div className="text-[11px] text-ink-muted">{t.mccLabel}</div>
                                            </td>
                                            <td className="p-3 uppercase font-mono text-[11px]">{t.type}</td>
                                            <td className="p-3 text-right font-bold tabular-nums">{formatINR(t.amountInr)}</td>
                                            <td className="p-3 text-center"><StatusBadge status={t.decision} /></td>
                                            <td className="p-3"><ReasonCodeChip code={t.reasonCode} /></td>
                                            <td className="p-3 text-right whitespace-nowrap text-ink-muted">{formatDateTimeIN(t.timestamp)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                )}

                {activeTab === 'policies' && (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-surface-subtle uppercase text-ink-muted">
                                <tr>
                                    <th className="p-3 text-left">Policy Name</th>
                                    <th className="p-3 text-center">Employees</th>
                                    <th className="p-3 text-right">Budget Cap</th>
                                    <th className="p-3 text-right">Spent</th>
                                    <th className="p-3 text-right">Remaining</th>
                                    <th className="p-3 text-left w-44">Utilisation</th>
                                    <th className="p-3 text-center">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line-subtle">
                                {policies.map((p) => {
                                    const pct = p.budgetInr > 0 ? Math.min(100, Math.round((p.spentInr / p.budgetInr) * 100)) : 0;
                                    const remaining = Math.max(0, p.budgetInr - p.spentInr);
                                    return (
                                        <tr key={p.id}>
                                            <td className="p-3 font-semibold">{p.name}</td>
                                            <td className="p-3 text-center">{p.rules.who.userIds.length}</td>
                                            <td className="p-3 text-right tabular-nums">{formatINR(p.budgetInr)}</td>
                                            <td className="p-3 text-right tabular-nums font-semibold">{formatINR(p.spentInr)}</td>
                                            <td className="p-3 text-right tabular-nums">{formatINR(remaining)}</td>
                                            <td className="p-3">
                                                <div className="flex items-center gap-2">
                                                    <div className="flex-1 h-2 bg-surface-subtle rounded-full overflow-hidden">
                                                        <div className="h-full bg-brand-gradient" style={{ width: `${pct}%` }} />
                                                    </div>
                                                    <span className="font-semibold w-9 text-right">{pct}%</span>
                                                </div>
                                            </td>
                                            <td className="p-3 text-center">
                                                <StatusBadge status={p.status} />
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                {activeTab === 'vendors' && (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-surface-subtle uppercase text-ink-muted">
                                <tr>
                                    <th className="p-3 text-left">Vendor</th>
                                    <th className="p-3 text-left">GSTIN</th>
                                    <th className="p-3 text-center">KYC</th>
                                    <th className="p-3 text-center">Escrows</th>
                                    <th className="p-3 text-right">Locked in Escrow</th>
                                    <th className="p-3 text-right">Total Released</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line-subtle">
                                {vendors.map((v) => {
                                    const vEscrows = escrows.filter((e) => e.vendorId === v.id);
                                    const locked = vEscrows.reduce((s, e) => s + e.lockedAmountInr, 0);
                                    return (
                                        <tr key={v.id}>
                                            <td className="p-3 font-semibold">{v.name}</td>
                                            <td className="p-3 font-mono">{v.gstin || '—'}</td>
                                            <td className="p-3 text-center"><StatusBadge status={v.kycStatus} /></td>
                                            <td className="p-3 text-center">{vEscrows.length}</td>
                                            <td className="p-3 text-right tabular-nums">{formatINR(locked)}</td>
                                            <td className="p-3 text-right tabular-nums font-bold text-emerald-600">{formatINR(v.totalReceivedInr)}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                {activeTab === 'allocations' && (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-surface-subtle uppercase text-ink-muted">
                                <tr>
                                    <th className="p-3 text-left">Holder</th>
                                    <th className="p-3 text-left">Policy</th>
                                    <th className="p-3 text-right">Issued</th>
                                    <th className="p-3 text-right">Spent</th>
                                    <th className="p-3 text-right">Remaining</th>
                                    <th className="p-3 text-left w-40">Utilisation</th>
                                    <th className="p-3 text-left">Expiry</th>
                                    <th className="p-3 text-center">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line-subtle">
                                {allocations.map((a) => {
                                    const spent = Math.max(0, a.amountInr - a.remainingInr);
                                    const pct = a.amountInr > 0 ? Math.min(100, Math.round((spent / a.amountInr) * 100)) : 0;
                                    return (
                                        <tr key={a.id}>
                                            <td className="p-3 font-semibold">{a.assigneeName} ({a.assigneeId})</td>
                                            <td className="p-3">{a.policyName}</td>
                                            <td className="p-3 text-right tabular-nums">{formatINR(a.amountInr)}</td>
                                            <td className="p-3 text-right tabular-nums">{formatINR(spent)}</td>
                                            <td className="p-3 text-right tabular-nums font-bold">{formatINR(a.remainingInr)}</td>
                                            <td className="p-3">
                                                <div className="flex items-center gap-2">
                                                    <div className="flex-1 h-2 bg-surface-subtle rounded-full overflow-hidden">
                                                        <div className="h-full bg-brand-gradient" style={{ width: `${pct}%` }} />
                                                    </div>
                                                    <span className="font-semibold w-9 text-right">{pct}%</span>
                                                </div>
                                            </td>
                                            <td className="p-3 whitespace-nowrap">{formatDateIN(a.expiresAt)} ({daysUntil(a.expiresAt)}d)</td>
                                            <td className="p-3 text-center"><StatusBadge status={a.status} /></td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <Modal
                open={Boolean(selectedTxn)}
                onClose={() => setSelectedTxn(null)}
                title={selectedTxn ? `Voucher ${selectedTxn.voucherNo}` : 'Transaction Audit'}
            >
                {selectedTxn && (
                    <div className="space-y-4">
                        <div className="flex justify-between items-center p-3 rounded-control bg-surface-subtle">
                            <div>
                                <p className="font-bold">{selectedTxn.counterpartyName}</p>
                                <p className="text-xs text-ink-muted">{selectedTxn.mccLabel} • {formatDateTimeIN(selectedTxn.timestamp)}</p>
                            </div>
                            <p className="text-lg font-extrabold tabular-nums">{formatINR(selectedTxn.amountInr)}</p>
                        </div>
                        <RuleCheckAnimation results={selectedTxn.ruleResults} />
                        <p className="text-xs text-ink-secondary">{selectedTxn.reasonExplanation}</p>
                    </div>
                )}
            </Modal>
        </div>
    );
};
