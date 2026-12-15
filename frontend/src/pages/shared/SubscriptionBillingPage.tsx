import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { ColumnDef } from '@tanstack/react-table';
import { Download, Eye, Mail, RefreshCw } from 'lucide-react';
import { SubscriptionReceipt } from '@/types';
import {
    downloadSubscriptionReceipt,
    fetchSubscriptionBillingHistory,
    resendSubscriptionReceipt,
} from '@/api';
import { useAuthStore, useDbStore, useToastStore } from '@/store';
import { formatINR } from '@/utils/currency';
import { formatDateTimeIN } from '@/utils/dates';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Modal } from '@/components/ui/Primitives';
import { EmptyState } from '@/components/shared/SharedComponents';
import { DataTable } from '@/components/shared/DataTable';

const PaymentStatusBadge: React.FC<{ status: SubscriptionReceipt['paymentStatus'] }> = ({ status }) => (
    <span
        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
            status === 'SUCCESS'
                ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]'
                : status === 'PENDING'
                  ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]'
                  : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
        }`}
    >
        {status}
    </span>
);

export const SubscriptionBillingPage: React.FC = () => {
    const { users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const currentUser = users.find((u) => u.id === currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);
    const [searchParams] = useSearchParams();
    const [receipts, setReceipts] = React.useState<SubscriptionReceipt[]>([]);
    const [loading, setLoading] = React.useState(false);
    const [detail, setDetail] = React.useState<SubscriptionReceipt | null>(null);
    const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
    const [resendingId, setResendingId] = React.useState<string | null>(null);

    const canResend = currentUser?.role === 'org_admin' || currentUser?.role === 'super_admin';

    const load = React.useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetchSubscriptionBillingHistory();
            setReceipts(res.data);
        } catch (e: any) {
            pushToast({ title: 'Billing History Failed', description: e?.message || 'Unable to load receipts.', variant: 'error' });
        } finally {
            setLoading(false);
        }
    }, [pushToast]);

    React.useEffect(() => {
        void load();
    }, [load]);

    React.useEffect(() => {
        const receiptId = searchParams.get('receipt');
        if (!receiptId || receipts.length === 0) return;
        const found = receipts.find((r) => r.id === receiptId);
        if (found) setDetail(found);
    }, [searchParams, receipts]);

    const download = async (receipt: SubscriptionReceipt) => {
        setDownloadingId(receipt.id);
        try {
            const { blob, fileName } = await downloadSubscriptionReceipt(receipt.id);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            pushToast({ title: 'Receipt Downloaded', description: receipt.receiptNumber, variant: 'success' });
        } catch (e: any) {
            pushToast({ title: 'Download Failed', description: e?.message || 'Unable to download receipt.', variant: 'error' });
        } finally {
            setDownloadingId(null);
        }
    };

    const resend = async (receipt: SubscriptionReceipt) => {
        setResendingId(receipt.id);
        try {
            const res = await resendSubscriptionReceipt(receipt.id);
            pushToast({
                title: res.data.sent ? 'Receipt Email Sent' : 'Receipt Email Failed',
                description: res.data.error || `Sent to ${receipt.recipientEmail}`,
                variant: res.data.sent ? 'success' : 'error',
            });
            await load();
        } catch (e: any) {
            pushToast({ title: 'Resend Failed', description: e?.message || 'Unable to resend receipt.', variant: 'error' });
        } finally {
            setResendingId(null);
        }
    };

    const columns: ColumnDef<SubscriptionReceipt>[] = [
        {
            accessorKey: 'receiptNumber',
            header: 'Receipt Number',
            cell: ({ row }) => <span className="font-mono text-xs font-semibold">{row.original.receiptNumber}</span>,
        },
        {
            accessorKey: 'razorpayPaymentId',
            header: 'Transaction ID',
            cell: ({ row }) => <span className="font-mono text-[11px]">{row.original.razorpayPaymentId}</span>,
        },
        { accessorKey: 'planName', header: 'Subscription Plan' },
        {
            accessorKey: 'createdAt',
            header: 'Payment Date',
            cell: ({ row }) => <span className="text-xs whitespace-nowrap">{formatDateTimeIN(row.original.createdAt)}</span>,
        },
        {
            accessorKey: 'totalAmountInr',
            header: 'Amount',
            cell: ({ row }) => <span className="tabular-nums font-semibold">{formatINR(row.original.totalAmountInr)}</span>,
        },
        {
            accessorKey: 'paymentStatus',
            header: 'Payment',
            cell: ({ row }) => <PaymentStatusBadge status={row.original.paymentStatus} />,
        },
        {
            accessorKey: 'emailStatus',
            header: 'Email',
            cell: ({ row }) => (
                <span className="text-[11px] font-medium text-ink-muted">
                    {row.original.emailStatus}
                    {row.original.emailSentAt ? ` • ${formatDateTimeIN(row.original.emailSentAt)}` : ''}
                </span>
            ),
        },
        {
            id: 'actions',
            header: 'Receipt',
            cell: ({ row }) => (
                <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setDetail(row.original); }}>
                        <Eye className="h-3.5 w-3.5" /> View
                    </Button>
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={downloadingId === row.original.id}
                        onClick={(e) => { e.stopPropagation(); void download(row.original); }}
                    >
                        <Download className="h-3.5 w-3.5" /> PDF
                    </Button>
                    {canResend && (
                        <Button
                            size="sm"
                            variant="ghost"
                            loading={resendingId === row.original.id}
                            onClick={(e) => { e.stopPropagation(); void resend(row.original); }}
                        >
                            <Mail className="h-3.5 w-3.5" /> Resend
                        </Button>
                    )}
                </div>
            ),
        },
    ];

    return (
        <div>
            <PageHeader
                title="Subscription & Billing History"
                breadcrumbs={['Account', 'Subscription & Billing']}
                action={<Button variant="secondary" loading={loading} onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Refresh</Button>}
            />
            {receipts.length === 0 && !loading ? (
                <EmptyState
                    icon={<Mail className="h-6 w-6" />}
                    title="No Subscription Receipts"
                    description="Receipts appear here after a Razorpay subscription payment is verified."
                />
            ) : (
                <DataTable
                    data={receipts}
                    columns={columns}
                    tableKey="subscription-receipts"
                    searchPlaceholder="Search receipt number, payment ID, plan…"
                    exportFilename="subscription-receipts.csv"
                    onRowClick={setDetail}
                />
            )}

            <Modal
                open={Boolean(detail)}
                onClose={() => setDetail(null)}
                title={detail ? `Receipt ${detail.receiptNumber}` : 'Receipt'}
                subtitle={detail ? `${detail.planName} • ${detail.billingCycle === 'annual' ? 'Annual' : 'Monthly'}` : undefined}
                maxWidth="max-w-2xl"
            >
                {detail && (
                    <div className="space-y-4">
                        <div className="grid sm:grid-cols-2 gap-3">
                            {[
                                ['Organisation', detail.orgName || detail.orgId],
                                ['Registered email', detail.recipientEmail],
                                ['Razorpay payment ID', detail.razorpayPaymentId],
                                ['Razorpay order ID', detail.razorpayOrderId],
                                ['Razorpay subscription ID', detail.razorpaySubscriptionId || '—'],
                                ['Payment method', detail.paymentMethod || '—'],
                                ['Plan', detail.planName],
                                ['Billing cycle', detail.billingCycle],
                                ['Subscription start', detail.subscriptionStartDate ? formatDateTimeIN(detail.subscriptionStartDate) : '—'],
                                ['Renewal / expiry', detail.subscriptionRenewalDate ? formatDateTimeIN(detail.subscriptionRenewalDate) : '—'],
                                ['Payment date', formatDateTimeIN(detail.createdAt)],
                                ['Payment status', detail.paymentStatus],
                                ['Subscription amount', formatINR(detail.amountInr)],
                                ['GST / tax', formatINR(detail.taxAmountInr)],
                                ['Total paid', formatINR(detail.totalAmountInr)],
                                ['Currency', detail.currency],
                                ['Email delivery', `${detail.emailStatus}${detail.emailSentAt ? ` • ${formatDateTimeIN(detail.emailSentAt)}` : ''}`],
                            ].map(([label, value]) => (
                                <div key={label} className="rounded-control border border-line-subtle bg-surface-subtle p-3">
                                    <p className="text-[11px] uppercase tracking-wide text-ink-muted">{label}</p>
                                    <p className="mt-0.5 break-all text-sm font-medium text-ink-primary">{value}</p>
                                </div>
                            ))}
                        </div>
                        {detail.emailError && (
                            <p className="rounded-control border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-text)]">
                                Email error: {detail.emailError}
                            </p>
                        )}
                        <div className="flex flex-wrap justify-end gap-2">
                            <Button variant="secondary" onClick={() => setDetail(null)}>Close</Button>
                            {canResend && (
                                <Button variant="secondary" loading={resendingId === detail.id} onClick={() => void resend(detail)}>
                                    <Mail className="h-4 w-4" /> Resend Receipt
                                </Button>
                            )}
                            <Button loading={downloadingId === detail.id} onClick={() => void download(detail)}>
                                <Download className="h-4 w-4" /> Download PDF
                            </Button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    );
};
