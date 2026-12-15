import React from 'react';
import { Link } from 'react-router-dom';
import { LifeBuoy, Lock, MessageSquareWarning, Vault } from 'lucide-react';
import {
    fetchEscrows,
    fetchTransactions,
    fetchVendors,
    replyToDispute,
    requestEscrowRelease,
    respondEscrowAgreement,
    submitMilestoneInvoice,
} from '@/api';
import { useAuthStore, useDbStore, useToastStore } from '@/store';
import { calculateGst, formatINR } from '@/utils/currency';
import { formatDateIN } from '@/utils/dates';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Modal, Select } from '@/components/ui/Primitives';
import { EmptyState, FileUploader, StatCard, StatusBadge } from '@/components/shared/SharedComponents';

export const VendorDashboard: React.FC = () => {
    const { escrows, vendors, users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);

    React.useEffect(() => {
        void fetchEscrows();
        void fetchVendors();
    }, []);

    const vendor = vendors.find((v) => v.id === me?.vendorId);
    if (!vendor) {
        return <EmptyState title="Vendor Profile Not Linked" description="Your user account is not linked to a vendor record in the database." />;
    }

    const myEscrows = escrows.filter((e) => e.vendorId === vendor.id);

    return (
        <div>
            <PageHeader
                title={`Vendor Portal — ${vendor.name}`}
                subtitle="Submit delivery proofs (GRN) & GST invoices. Finance verifies triggers before e₹ release."
                breadcrumbs={['Vendor', 'Dashboard']}
                action={<Link to="/app/support"><Button variant="outline"><LifeBuoy className="w-4 h-4" /> Support</Button></Link>}
            />
            <div className="grid sm:grid-cols-3 gap-4">
                <StatCard title="Escrow Held (Locked)" value={formatINR(myEscrows.reduce((s, e) => s + e.lockedAmountInr, 0))} isMoney icon={<Lock className="w-5 h-5" />} />
                <StatCard title="Released to Wallet" value={formatINR(vendor.totalReceivedInr)} isMoney icon={<Vault className="w-5 h-5" />} />
                <StatCard title="Active Disputes" value={myEscrows.reduce((s, e) => s + e.disputes.length, 0)} icon={<MessageSquareWarning className="w-5 h-5" />} />
            </div>
        </div>
    );
};

export const VendorEscrows: React.FC = () => {
    const { escrows, users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);
    const me = users.find((u) => u.id === currentUserId);
    const [responseTarget, setResponseTarget] = React.useState<{ id: string; accept: boolean } | null>(null);
    const [responseReason, setResponseReason] = React.useState('');
    const [responding, setResponding] = React.useState(false);

    React.useEffect(() => {
        void fetchEscrows();
    }, []);

    const myEscrows = me?.vendorId ? escrows.filter((e) => e.vendorId === me.vendorId) : [];

    const submitResponse = async () => {
        if (!responseTarget) return;
        setResponding(true);
        try {
            await respondEscrowAgreement(responseTarget.id, responseTarget.accept, responseReason.trim());
            pushToast({
                title: responseTarget.accept ? 'Agreement Accepted' : 'Agreement Rejected',
                variant: responseTarget.accept ? 'success' : 'info',
            });
            setResponseTarget(null);
            setResponseReason('');
        } catch (e: any) {
            pushToast({ title: 'Response Failed', description: e?.message || 'Unable to respond to agreement.', variant: 'error' });
        } finally {
            setResponding(false);
        }
    };

    return (
        <div>
            <PageHeader title="Escrows & Milestones" subtitle="Vendors cannot self-release escrow funds; Finance verifies submitted GRNs." breadcrumbs={['Vendor', 'Escrows']} />
            {myEscrows.length === 0 ? (
                <EmptyState icon={<Lock className="w-6 h-6" />} title="No Escrows Found" description="No milestone-locked escrows are currently assigned to your vendor account." />
            ) : (
                <div className="space-y-4">
                    {myEscrows.map((e) => {
                        const pct = e.totalAmountInr > 0 ? Math.round((e.releasedAmountInr / e.totalAmountInr) * 100) : 0;
                        const pendingAcceptance = e.lifecycleStatus === 'PENDING_VENDOR_ACCEPTANCE';
                        return (
                            <Card key={e.id} className="p-5 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <h3 className="font-bold text-base">{e.title}</h3>
                                        <p className="text-[11px] text-ink-muted">
                                            {e.id} • {e.lifecycleStatus?.replace(/_/g, ' ') || e.status}
                                        </p>
                                    </div>
                                    <StatusBadge status={e.status} />
                                </div>
                                {pendingAcceptance && (
                                    <div className="flex flex-wrap gap-2 rounded-control border border-brand-blue/30 bg-brand-blue/5 p-3">
                                        <Button size="sm" onClick={() => setResponseTarget({ id: e.id, accept: true })}>
                                            Accept Agreement
                                        </Button>
                                        <Button size="sm" variant="danger" onClick={() => setResponseTarget({ id: e.id, accept: false })}>
                                            Reject Agreement
                                        </Button>
                                    </div>
                                )}
                                <div className="w-full h-2.5 bg-surface-subtle rounded-full overflow-hidden">
                                    <div className="h-full bg-brand-gradient" style={{ width: `${pct}%` }} />
                                </div>
                                <div className="space-y-2 pt-2">
                                    {e.milestones.map((m) => (
                                        <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-xs p-2.5 rounded-control bg-surface-subtle">
                                            <span>
                                                {m.title} • {formatINR(m.amountInr)}
                                                {m.releaseStatus && m.releaseStatus !== 'PENDING' && (
                                                    <span className="ml-2 text-[11px] text-ink-muted">({m.releaseStatus.replace(/_/g, ' ')})</span>
                                                )}
                                            </span>
                                            <span className="flex items-center gap-2">
                                                <StatusBadge status={m.status} />
                                                {m.status === 'submitted' && m.releaseStatus !== 'PENDING_APPROVAL' && m.releaseStatus !== 'SUCCESS' && (
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        onClick={async () => {
                                                            try {
                                                                await requestEscrowRelease(m.id);
                                                                pushToast({ title: 'Release Requested', description: 'Awaiting Finance approval.', variant: 'success' });
                                                            } catch (err: any) {
                                                                pushToast({ title: 'Request Failed', description: err?.message || 'Unable to request release.', variant: 'error' });
                                                            }
                                                        }}
                                                    >
                                                        Request Release
                                                    </Button>
                                                )}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}

            <Modal
                open={Boolean(responseTarget)}
                onClose={() => setResponseTarget(null)}
                title={responseTarget?.accept ? 'Accept Escrow Agreement' : 'Reject Escrow Agreement'}
                subtitle={responseTarget?.accept ? 'Confirm the agreement terms to move it to deposit.' : 'Provide a reason so Finance can revise the agreement.'}
            >
                <div className="space-y-4">
                    {!responseTarget?.accept && (
                        <label className="block text-xs font-semibold text-ink-secondary">
                            Rejection reason *
                            <textarea
                                value={responseReason}
                                onChange={(ev) => setResponseReason(ev.target.value)}
                                rows={4}
                                className="mt-1.5 w-full rounded-control border border-line-strong bg-[var(--bg-input)] px-3 py-2 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-blue/40"
                                placeholder="Explain what needs to change in the agreement."
                            />
                        </label>
                    )}
                    <div className="flex justify-end gap-2">
                        <Button variant="secondary" onClick={() => setResponseTarget(null)}>Cancel</Button>
                        <Button
                            loading={responding}
                            disabled={Boolean(responseTarget && !responseTarget.accept && !responseReason.trim())}
                            onClick={() => void submitResponse()}
                        >
                            {responseTarget?.accept ? 'Accept Agreement' : 'Reject Agreement'}
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export const SubmitMilestoneInvoice: React.FC = () => {
    const { escrows, users, settings } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchEscrows();
    }, []);

    const myEscrows = me?.vendorId ? escrows.filter((e) => e.vendorId === me.vendorId) : [];
    const submittableMilestones = myEscrows.flatMap((e) => e.milestones).filter((m) => m.status !== 'released');
    const [msId, setMsId] = React.useState(submittableMilestones[0]?.id || '');
    const [invoiceNo, setInvoiceNo] = React.useState('');
    const [baseAmount, setBaseAmount] = React.useState(submittableMilestones[0]?.amountInr || 0);
    const [grnFile, setGrnFile] = React.useState('');
    const gstPercent = Math.round(settings.defaultEscrowGstRate * 100);
    const selectedMs = submittableMilestones.find((m) => m.id === msId);
    const gstCalc =
        selectedMs && baseAmount === selectedMs.amountInr
            ? { base: selectedMs.amountInr, gst: selectedMs.gstInr, total: selectedMs.amountInr + selectedMs.gstInr }
            : calculateGst(baseAmount, gstPercent);

    React.useEffect(() => {
        if (!submittableMilestones.some((m) => m.id === msId) && submittableMilestones[0]) {
            setMsId(submittableMilestones[0].id);
            setBaseAmount(submittableMilestones[0].amountInr);
        }
    }, [submittableMilestones, msId]);

    const handleMilestoneChange = (nextId: string) => {
        setMsId(nextId);
        const found = submittableMilestones.find((m) => m.id === nextId);
        if (found) setBaseAmount(found.amountInr);
    };

    return (
        <div>
            <PageHeader title="Submit Milestone GRN & GST Invoice" subtitle="Upload signed Goods Receipt Note and generate GST-compliant e₹ claim." breadcrumbs={['Vendor', 'Submit Invoice']} />
            {submittableMilestones.length === 0 ? (
                <EmptyState title="No Pending Milestones" description="All assigned escrow milestones have already been released." />
            ) : (
                <Card className="max-w-xl p-5 space-y-4">
                    <Select label="Select Milestone" value={msId} onChange={(e) => handleMilestoneChange(e.target.value)}>
                        {submittableMilestones.map((m) => (
                            <option key={m.id} value={m.id}>{m.title} ({m.status})</option>
                        ))}
                    </Select>
                    <Input label="Invoice Number" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="e.g. INV-2026-991" />
                    <Input label="Taxable Base Value (₹)" type="number" value={baseAmount || ''} onChange={(e) => setBaseAmount(Number(e.target.value))} />
                    <div className="p-3 rounded-control bg-surface-subtle text-xs flex justify-between">
                        <span>GST ({gstPercent}%): <strong>{formatINR(gstCalc.gst)}</strong></span>
                        <span>Total Claim: <strong>{formatINR(gstCalc.total)}</strong></span>
                    </div>
                    <FileUploader label="Upload Signed GRN / Delivery Proof" fileName={grnFile} onUpload={setGrnFile} />
                    <Button
                        onClick={async () => {
                            if (!msId || !invoiceNo.trim() || !grnFile.trim()) {
                                pushToast({
                                    title: 'Invoice & Proof Required',
                                    description: 'Select a milestone, enter an invoice number, and upload a GRN document.',
                                    variant: 'error',
                                });
                                return;
                            }
                            try {
                                await submitMilestoneInvoice(msId, {
                                    invoiceNumber: invoiceNo.trim(),
                                    grnFileName: grnFile.trim(),
                                });
                                setInvoiceNo('');
                                setGrnFile('');
                                pushToast({ title: 'Milestone Submitted to Finance', description: 'Awaiting trigger verification.', variant: 'success' });
                            } catch (e: any) {
                                pushToast({ title: 'Submission Failed', description: e?.message || 'Unable to submit milestone.', variant: 'error' });
                            }
                        }}
                    >
                        Submit for Finance Verification
                    </Button>
                </Card>
            )}
        </div>
    );
};

export const VendorPayments: React.FC = () => {
    const allTransactions = useDbStore((s) => s.transactions);
    const transactions = React.useMemo(
        () => allTransactions.filter((t) => t.type === 'escrow_release'),
        [allTransactions]
    );

    React.useEffect(() => {
        void fetchTransactions();
    }, []);

    return (
        <div>
            <PageHeader title="Payments Received & Statements" subtitle="Settled e₹ milestone releases." breadcrumbs={['Vendor', 'Payments']} />
            {transactions.length === 0 ? (
                <EmptyState title="No Payments Yet" description="Milestone releases verified by Finance will appear here." />
            ) : (
                <Card className="p-4 space-y-2">
                    {transactions.map((t) => (
                        <div key={t.id} className="flex items-center justify-between p-3 rounded-control bg-surface-subtle text-sm">
                            <div>
                                <p className="font-semibold">{t.voucherNo} • {t.counterpartyName}</p>
                                <p className="text-xs text-ink-muted">{formatDateIN(t.timestamp)}</p>
                            </div>
                            <span className="font-extrabold tabular-nums">{formatINR(t.amountInr)}</span>
                        </div>
                    ))}
                </Card>
            )}
        </div>
    );
};

export const DisputeCentre: React.FC = () => {
    const { escrows, users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchEscrows();
    }, []);

    const myEscrows = me?.vendorId ? escrows.filter((e) => e.vendorId === me.vendorId) : [];
    const disputes = myEscrows.flatMap((e) => e.disputes);
    const [replies, setReplies] = React.useState<Record<string, string>>({});

    return (
        <div>
            <PageHeader title="Escrow Dispute Centre" subtitle="Respond to Finance hold inquiries and attach clarifications." breadcrumbs={['Vendor', 'Disputes']} />
            {disputes.length === 0 ? (
                <EmptyState icon={<MessageSquareWarning className="w-6 h-6" />} title="No Open Disputes" description="All escrow milestones are currently clear." />
            ) : (
                <div className="space-y-4">
                    {disputes.map((d) => {
                        const draftReply = replies[d.id] || '';
                        return (
                            <Card key={d.id} className="p-5 space-y-3">
                                <div className="flex justify-between">
                                    <h3 className="font-bold text-sm">{d.reason}</h3>
                                    <StatusBadge status={d.status} />
                                </div>
                                <div className="space-y-2">
                                    {d.messages.map((m, i) => (
                                        <div key={i} className="p-2.5 rounded-control bg-surface-subtle text-xs">
                                            <strong>{m.sender} ({m.role}):</strong> {m.text}
                                        </div>
                                    ))}
                                </div>
                                <div className="flex gap-2">
                                    <input
                                        value={draftReply}
                                        onChange={(e) => setReplies((prev) => ({ ...prev, [d.id]: e.target.value }))}
                                        placeholder="Write response…"
                                        className="flex-1 h-9 px-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs"
                                    />
                                    <Button
                                        size="sm"
                                        onClick={async () => {
                                            if (!draftReply.trim()) return;
                                            try {
                                                await replyToDispute(d.id, draftReply.trim());
                                                setReplies((prev) => ({ ...prev, [d.id]: '' }));
                                                pushToast({ title: 'Dispute Reply Sent', variant: 'info' });
                                            } catch (e: any) {
                                                pushToast({ title: 'Reply Failed', description: e?.message || 'Unable to send reply.', variant: 'error' });
                                            }
                                        }}
                                    >
                                        Send Reply
                                    </Button>
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export const VendorProfileKyc: React.FC = () => {
    const { vendors, users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);

    React.useEffect(() => {
        void fetchVendors();
    }, []);

    const vendor = vendors.find((v) => v.id === me?.vendorId);
    if (!vendor) {
        return <EmptyState title="Vendor Profile Not Found" description="No vendor record linked to your account in the database." />;
    }

    return (
        <div>
            <PageHeader title="Vendor Profile & KYC" subtitle="Registered tax & CBDC settlement bank credentials." breadcrumbs={['Vendor', 'Profile']} />
            <Card className="max-w-xl p-5 space-y-2 text-sm">
                <p><strong>Legal Name:</strong> {vendor.name}</p>
                <p><strong>GSTIN:</strong> <span className="font-mono">{vendor.gstin}</span></p>
                <p><strong>PAN:</strong> <span className="font-mono">{vendor.pan}</span></p>
                <p><strong>Settlement Bank:</strong> {vendor.bankAccount} ({vendor.ifsc})</p>
                <div className="pt-2"><StatusBadge status={vendor.kycStatus} /></div>
            </Card>
        </div>
    );
};
