import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Building2, CheckCircle2, Clock, CreditCard, IndianRupee, Layers, Plus, Search, Ticket, Users } from 'lucide-react';
import {
    createPlatformPlan,
    fetchOrgById,
    fetchOrgs,
    fetchPlans,
    fetchPlatformAuditLogs,
    fetchPlatformBilling,
    fetchPlatformSubscriptions,
    fetchPlatformTickets,
    updateOrgPlan,
    updateOrgStatus,
    updatePlatformPlan,
    updatePlatformSettings,
    updatePlatformTicket,
} from '@/api';
import { useDbStore, useToastStore } from '@/store';
import { Plan, SupportTicket, SupportTicketPriority, SupportTicketStatus } from '@/types';
import { formatINR } from '@/utils/currency';
import { formatDateTimeIN } from '@/utils/dates';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Modal, Select, Switch } from '@/components/ui/Primitives';
import { EmptyState, StatCard, StatusBadge } from '@/components/shared/SharedComponents';
import { DistributionPieChart } from '@/components/charts/Charts';

export const PlatformDashboard: React.FC = () => {
    const { orgs, plans, subscriptionOrders, platformInvoices, supportTickets } = useDbStore();
    const pushToast = useToastStore((s) => s.pushToast);
    const [changingOrgId, setChangingOrgId] = React.useState<string | null>(null);

    React.useEffect(() => {
        void fetchOrgs();
        void fetchPlans();
        void fetchPlatformSubscriptions();
        void fetchPlatformTickets();
    }, []);

    const planNameMap = React.useMemo(() => {
        const m = new Map<string, string>();
        for (const p of plans) m.set(p.id, p.name);
        return m;
    }, [plans]);

    const totalMrr = orgs.reduce((s, o) => s + o.mrrInr, 0);
    const totalUsers = orgs.reduce((s, o) => s + o.activeUsers, 0);
    const suspendedCount = orgs.filter((o) => o.status.toLowerCase() === 'suspended').length;
    const churnRate = orgs.length > 0 ? `${((suspendedCount / orgs.length) * 100).toFixed(1)}%` : '0.0%';
    const activeTickets = supportTickets.filter((t) => t.status === 'open' || t.status === 'in_progress');

    return (
        <div>
            <PageHeader
                title="Platform Super Admin"
                subtitle="Multi-tenant subscriptions, plans, and org governance. Super Admins have ZERO visibility into organisation funds."
                breadcrumbs={['Platform', 'Dashboard']}
                action={
                    <div className="flex flex-wrap gap-2">
                        <Link to="/platform/tickets">
                            <Button variant="outline" size="sm">
                                <Ticket className="w-4 h-4" /> Ticket Tracking {activeTickets.length > 0 ? `(${activeTickets.length})` : ''}
                            </Button>
                        </Link>
                        <Link to="/platform/plans">
                            <Button variant="secondary" size="sm">Manage Plans</Button>
                        </Link>
                        <Link to="/platform/billing">
                            <Button size="sm">Subscriptions &amp; Txns</Button>
                        </Link>
                    </div>
                }
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <StatCard title="Active Organisations" value={orgs.filter((o) => o.status.toLowerCase() === 'active').length} icon={<Building2 className="w-5 h-5" />} />
                <StatCard title="Monthly Recurring Revenue" value={formatINR(totalMrr)} icon={<IndianRupee className="w-5 h-5" />} subtitle="SaaS subscription MRR" />
                <StatCard title="Total Licensed Users" value={totalUsers} icon={<Users className="w-5 h-5" />} />
                <StatCard title="Suspended / Churn" value={churnRate} icon={<Layers className="w-5 h-5" />} />
            </div>

            <div className="grid lg:grid-cols-12 gap-6 mb-6">
                <Card className="p-5 lg:col-span-5">
                    <h3 className="text-sm font-bold mb-3">Plan Distribution</h3>
                    <DistributionPieChart data={plans.map((p) => ({ name: p.name, value: orgs.filter((o) => o.planId === p.id).length }))} />
                </Card>

                <Card className="p-5 lg:col-span-7 flex flex-col justify-between">
                    <div>
                        <div className="flex items-center justify-between gap-2 mb-3">
                            <div>
                                <h3 className="text-sm font-bold">Recent Subscription Transactions</h3>
                                <p className="text-xs text-ink-muted">Latest Razorpay signups &amp; SaaS subscription invoices</p>
                            </div>
                            <Link to="/platform/billing" className="text-xs font-semibold text-[var(--text-link)] hover:underline">
                                View all ({subscriptionOrders.length + platformInvoices.length})
                            </Link>
                        </div>
                        {subscriptionOrders.length === 0 ? (
                            <p className="text-xs text-ink-muted py-4">No Razorpay subscription orders recorded yet.</p>
                        ) : (
                            <div className="space-y-2">
                                {subscriptionOrders.slice(0, 5).map((order) => (
                                    <div key={order.id} className="p-3 rounded-control bg-surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                        <div className="min-w-0">
                                            <p className="font-semibold text-ink-primary truncate">
                                                {order.companyName} • {order.planName} ({order.billingCycle})
                                            </p>
                                            <p className="text-ink-muted truncate">
                                                {order.adminName} ({order.adminEmail}) • {order.razorpayPaymentId || order.razorpayOrderId}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className="font-bold tabular-nums">{formatINR(order.amountInr)}</span>
                                            <StatusBadge status={order.status} />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </Card>
            </div>

            <Card className="p-5 mb-6">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                        <h3 className="text-sm font-bold">Incoming Support Tickets ({activeTickets.length} active)</h3>
                        <p className="text-xs text-ink-muted">Issues raised across organisation, finance, employee, and vendor dashboards</p>
                    </div>
                    <Link to="/platform/tickets" className="text-xs font-semibold text-[var(--text-link)] hover:underline">
                        Open Ticket Tracking Queue →
                    </Link>
                </div>
                {supportTickets.length === 0 ? (
                    <p className="text-xs text-ink-muted py-2">No support issues raised yet.</p>
                ) : (
                    <div className="space-y-2">
                        {supportTickets.slice(0, 4).map((t) => (
                            <div key={t.id} className="p-3 rounded-control bg-surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                    <p className="font-semibold text-ink-primary truncate">
                                        <span className="font-mono text-brand-blue mr-1.5">{t.ticketNo}</span>
                                        {t.subject}
                                    </p>
                                    <p className="text-ink-muted truncate">
                                        {t.reporterName} ({t.reporterRole.replace('_', ' ')}) • {t.orgName} • {t.priority.toUpperCase()} Priority
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <StatusBadge
                                        status={t.status === 'resolved' || t.status === 'closed' ? 'approved' : t.status === 'in_progress' ? 'submitted' : 'pending'}
                                        label={t.status === 'resolved' ? 'Solved' : t.status.replace('_', ' ')}
                                    />
                                    <Link to="/platform/tickets">
                                        <Button size="sm" variant="outline">
                                            {t.status === 'resolved' || t.status === 'closed' ? 'View' : 'Track & Solve'}
                                        </Button>
                                    </Link>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </Card>

            <Card className="overflow-hidden">
                <div className="p-4 border-b border-line-subtle flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h3 className="text-sm font-bold">Subscribed Companies ({orgs.length})</h3>
                        <p className="text-xs text-ink-muted">View all tenant companies and change their subscription plan directly.</p>
                    </div>
                    <Link to="/platform/organisations" className="text-xs font-semibold text-[var(--text-link)] hover:underline">
                        Open Organisations Directory
                    </Link>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead className="bg-surface-subtle text-xs uppercase text-ink-muted">
                            <tr>
                                <th className="p-3 text-left">Company</th>
                                <th className="p-3 text-left">Plan</th>
                                <th className="p-3 text-left">Seats</th>
                                <th className="p-3 text-right">MRR</th>
                                <th className="p-3 text-center">Status</th>
                                <th className="p-3 text-right">Change Plan</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                            {orgs.map((o) => (
                                <tr key={o.id} className="hover:bg-hover/40">
                                    <td className="p-3">
                                        <Link to={`/platform/organisations/${o.id}`} className="font-semibold hover:underline block">
                                            {o.name}
                                        </Link>
                                        <span className="text-xs text-ink-muted">GSTIN: {o.gstin}</span>
                                    </td>
                                    <td className="p-3 font-medium">{planNameMap.get(o.planId) || o.planId}</td>
                                    <td className="p-3 tabular-nums text-xs">{o.activeUsers} / {o.seatLimit}</td>
                                    <td className="p-3 text-right tabular-nums font-semibold">{formatINR(o.mrrInr)}</td>
                                    <td className="p-3 text-center"><StatusBadge status={o.status} /></td>
                                    <td className="p-3 text-right">
                                        <select
                                            aria-label={`Change plan for ${o.name}`}
                                            value={o.planId}
                                            disabled={changingOrgId === o.id}
                                            onChange={async (e) => {
                                                const nextPlanId = e.target.value;
                                                if (!nextPlanId || nextPlanId === o.planId) return;
                                                setChangingOrgId(o.id);
                                                try {
                                                    await updateOrgPlan(o.id, nextPlanId);
                                                    pushToast({
                                                        title: 'Subscription Plan Updated',
                                                        description: `${o.name} moved to ${planNameMap.get(nextPlanId) || nextPlanId}.`,
                                                        variant: 'success',
                                                    });
                                                } catch (err: any) {
                                                    pushToast({
                                                        title: 'Plan Change Failed',
                                                        description: err?.message || 'Unable to change plan.',
                                                        variant: 'error',
                                                    });
                                                } finally {
                                                    setChangingOrgId(null);
                                                }
                                            }}
                                            className="h-8 px-2.5 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs font-medium text-ink-primary"
                                        >
                                            {plans.map((p) => (
                                                <option key={p.id} value={p.id}>
                                                    {p.name} ({formatINR(p.monthlyPriceInr)}/mo)
                                                </option>
                                            ))}
                                        </select>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Card>
        </div>
    );
};

export const OrganisationsList: React.FC = () => {
    const { orgs, plans, subscriptionOrders } = useDbStore();
    const pushToast = useToastStore((s) => s.pushToast);
    const [search, setSearch] = React.useState('');
    const [statusFilter, setStatusFilter] = React.useState<'all' | 'active' | 'pending' | 'suspended'>('all');
    const [changingPlanId, setChangingPlanId] = React.useState<string | null>(null);
    const [togglingStatusId, setTogglingStatusId] = React.useState<string | null>(null);

    React.useEffect(() => {
        void fetchOrgs();
        void fetchPlans();
        void fetchPlatformSubscriptions();
    }, []);

    const planMap = React.useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);
    const latestOrderByOrg = React.useMemo(() => {
        const m = new Map<string, (typeof subscriptionOrders)[number]>();
        for (const order of subscriptionOrders) {
            if (!m.has(order.orgId)) m.set(order.orgId, order);
        }
        return m;
    }, [subscriptionOrders]);

    const filteredOrgs = React.useMemo(() => {
        const q = search.trim().toLowerCase();
        return orgs.filter((o) => {
            const st = o.status.toLowerCase();
            if (statusFilter === 'active' && st !== 'active') return false;
            if (statusFilter === 'pending' && st !== 'pending_payment') return false;
            if (statusFilter === 'suspended' && st !== 'suspended') return false;
            if (!q) return true;
            const order = latestOrderByOrg.get(o.id);
            const planName = planMap.get(o.planId)?.name || o.planId;
            return (
                o.name.toLowerCase().includes(q) ||
                o.gstin.toLowerCase().includes(q) ||
                (o.city || '').toLowerCase().includes(q) ||
                o.industry.toLowerCase().includes(q) ||
                planName.toLowerCase().includes(q) ||
                (order?.adminEmail || '').toLowerCase().includes(q) ||
                (order?.adminName || '').toLowerCase().includes(q)
            );
        });
    }, [orgs, search, statusFilter, latestOrderByOrg, planMap]);

    return (
        <div>
            <PageHeader
                title="Organisations Directory"
                subtitle="All subscribed companies, their active plans, seat limits, and lifecycle status (no treasury or ledger visibility)."
                breadcrumbs={['Platform', 'Organisations']}
            />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search company, GSTIN, plan, subscriber..."
                        className="w-full h-9 pl-9 pr-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted"
                    />
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {(
                        [
                            ['all', `All (${orgs.length})`],
                            ['active', `Active (${orgs.filter((o) => o.status.toLowerCase() === 'active').length})`],
                            ['pending', `Pending (${orgs.filter((o) => o.status.toLowerCase() === 'pending_payment').length})`],
                            ['suspended', `Suspended (${orgs.filter((o) => o.status.toLowerCase() === 'suspended').length})`],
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

            <div className="space-y-3">
                {filteredOrgs.length === 0 ? (
                    <EmptyState title="No Matching Organisations" description="No subscribed companies match the current search or filter." />
                ) : (
                    filteredOrgs.map((o) => {
                        const plan = planMap.get(o.planId);
                        const order = latestOrderByOrg.get(o.id);
                        return (
                            <Card key={o.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                <div className="space-y-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Link to={`/platform/organisations/${o.id}`} className="font-bold text-base hover:underline">
                                            {o.name}
                                        </Link>
                                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-brand-blue/10 text-brand-blue border border-brand-blue/20">
                                            {plan?.name || o.planId}
                                        </span>
                                        <StatusBadge status={o.status} />
                                    </div>
                                    <p className="text-xs text-ink-muted">
                                        GSTIN: {o.gstin} • {o.industry}{o.city ? ` • ${o.city}` : ''} • Seats: {o.activeUsers}/{o.seatLimit} • MRR {formatINR(o.mrrInr)}
                                    </p>
                                    {order && (
                                        <p className="text-xs text-ink-secondary">
                                            Subscriber: <strong>{order.adminName}</strong> ({order.adminEmail}) • {order.billingCycle} • {order.deploymentTier} • {order.razorpayPaymentId || order.razorpayOrderId}
                                        </p>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <select
                                        aria-label={`Subscription plan for ${o.name}`}
                                        value={o.planId}
                                        disabled={changingPlanId === o.id}
                                        onChange={async (e) => {
                                            const nextPlanId = e.target.value;
                                            if (!nextPlanId || nextPlanId === o.planId) return;
                                            setChangingPlanId(o.id);
                                            try {
                                                await updateOrgPlan(o.id, nextPlanId);
                                                pushToast({
                                                    title: 'Subscription Plan Updated',
                                                    description: `${o.name} switched to ${planMap.get(nextPlanId)?.name || nextPlanId}.`,
                                                    variant: 'success',
                                                });
                                            } catch (err: any) {
                                                pushToast({
                                                    title: 'Plan Change Failed',
                                                    description: err?.message || 'Unable to update subscription plan.',
                                                    variant: 'error',
                                                });
                                            } finally {
                                                setChangingPlanId(null);
                                            }
                                        }}
                                        className="h-9 px-2.5 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs font-semibold text-ink-primary"
                                    >
                                        {plans.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.name} ({formatINR(p.monthlyPriceInr)}/mo)
                                            </option>
                                        ))}
                                    </select>
                                    <Link to={`/platform/organisations/${o.id}`}>
                                        <Button size="sm" variant="outline">Details</Button>
                                    </Link>
                                    <Button
                                        size="sm"
                                        variant={o.status.toLowerCase() === 'active' ? 'danger' : 'primary'}
                                        loading={togglingStatusId === o.id}
                                        onClick={async () => {
                                            const next = o.status.toLowerCase() === 'active' ? 'suspended' : 'active';
                                            setTogglingStatusId(o.id);
                                            try {
                                                await updateOrgStatus(o.id, next);
                                                pushToast({ title: `${o.name} ${next}`, variant: 'info' });
                                            } catch (e: any) {
                                                pushToast({ title: 'Update Failed', description: e?.message || 'Unable to update status.', variant: 'error' });
                                            } finally {
                                                setTogglingStatusId(null);
                                            }
                                        }}
                                    >
                                        {o.status.toLowerCase() === 'active' ? 'Suspend' : 'Activate'}
                                    </Button>
                                </div>
                            </Card>
                        );
                    })
                )}
            </div>
        </div>
    );
};

export const OrganisationDetail: React.FC = () => {
    const { id } = useParams();
    const { orgs, plans, subscriptionOrders, platformInvoices } = useDbStore();
    const org = orgs.find((o) => o.id === id);
    const pushToast = useToastStore((s) => s.pushToast);
    const [selectedPlanId, setSelectedPlanId] = React.useState('');
    const [savingPlan, setSavingPlan] = React.useState(false);
    const [togglingStatus, setTogglingStatus] = React.useState(false);

    React.useEffect(() => {
        if (id) void fetchOrgById(id);
        void fetchPlans();
        void fetchPlatformSubscriptions();
    }, [id]);

    React.useEffect(() => {
        if (org?.planId) setSelectedPlanId(org.planId);
    }, [org?.planId]);

    if (!org) {
        return <EmptyState title="Organisation Not Found" description="No tenant organisation matches this ID in the database." />;
    }

    const currentPlan = plans.find((p) => p.id === org.planId);
    const orgOrders = subscriptionOrders.filter((o) => o.orgId === org.id);
    const orgInvoices = platformInvoices.filter((i) => i.orgId === org.id);

    return (
        <div className="space-y-6">
            <PageHeader
                title={org.name}
                subtitle={`Industry: ${org.industry}${org.city ? ` • ${org.city}` : ''} • Zero Fund Visibility Enforced`}
                breadcrumbs={['Platform', 'Organisations', org.id]}
                backTo="/platform/organisations"
                backLabel="Back to Organisations"
                action={
                    <div className="flex items-center gap-2">
                        <StatusBadge status={org.status} />
                        <Button
                            size="sm"
                            variant={org.status.toLowerCase() === 'active' ? 'danger' : 'primary'}
                            loading={togglingStatus}
                            onClick={async () => {
                                const next = org.status.toLowerCase() === 'active' ? 'suspended' : 'active';
                                setTogglingStatus(true);
                                try {
                                    await updateOrgStatus(org.id, next);
                                    pushToast({ title: `${org.name} ${next}`, variant: 'info' });
                                } catch (err: any) {
                                    pushToast({ title: 'Update Failed', description: err?.message || 'Unable to update status.', variant: 'error' });
                                } finally {
                                    setTogglingStatus(false);
                                }
                            }}
                        >
                            {org.status.toLowerCase() === 'active' ? 'Suspend Organisation' : 'Activate Organisation'}
                        </Button>
                    </div>
                }
            />

            <div className="grid lg:grid-cols-12 gap-6">
                <Card className="p-5 lg:col-span-6 space-y-3 text-sm">
                    <h3 className="text-sm font-bold">Company &amp; Subscription Summary</h3>
                    <div className="space-y-2 text-xs">
                        <div className="flex justify-between py-1.5 border-b border-line-subtle">
                            <span className="text-ink-muted">GSTIN</span>
                            <span className="font-mono font-semibold">{org.gstin}</span>
                        </div>
                        <div className="flex justify-between py-1.5 border-b border-line-subtle">
                            <span className="text-ink-muted">Current Subscription Plan</span>
                            <span className="font-semibold">{currentPlan?.name || org.planId}</span>
                        </div>
                        <div className="flex justify-between py-1.5 border-b border-line-subtle">
                            <span className="text-ink-muted">Seat Usage</span>
                            <span className="font-semibold tabular-nums">{org.activeUsers} / {org.seatLimit}</span>
                        </div>
                        <div className="flex justify-between py-1.5">
                            <span className="text-ink-muted">Plan MRR</span>
                            <span className="font-bold tabular-nums">{formatINR(org.mrrInr)}/mo</span>
                        </div>
                    </div>
                </Card>

                <Card className="p-5 lg:col-span-6 space-y-4">
                    <div>
                        <h3 className="text-sm font-bold">Change Subscription Plan</h3>
                        <p className="text-xs text-ink-muted mt-0.5">
                            Upgrading or downgrading updates seat limits and MRR immediately in SQLite.
                        </p>
                    </div>
                    <Select
                        label="Select Plan"
                        value={selectedPlanId}
                        onChange={(e) => setSelectedPlanId(e.target.value)}
                    >
                        {plans.map((p) => (
                            <option key={p.id} value={p.id}>
                                {p.name} — {formatINR(p.monthlyPriceInr)}/mo • Up to {p.maxUsers} users • ₹{p.perTxnFeeInr}/txn
                            </option>
                        ))}
                    </Select>
                    <Button
                        loading={savingPlan}
                        disabled={!selectedPlanId || selectedPlanId === org.planId}
                        onClick={async () => {
                            if (!selectedPlanId || selectedPlanId === org.planId) return;
                            setSavingPlan(true);
                            try {
                                await updateOrgPlan(org.id, selectedPlanId);
                                const targetPlan = plans.find((p) => p.id === selectedPlanId);
                                pushToast({
                                    title: 'Subscription Plan Changed',
                                    description: `${org.name} is now on ${targetPlan?.name || selectedPlanId}.`,
                                    variant: 'success',
                                });
                            } catch (err: any) {
                                pushToast({ title: 'Update Failed', description: err?.message || 'Unable to change plan.', variant: 'error' });
                            } finally {
                                setSavingPlan(false);
                            }
                        }}
                    >
                        Apply Plan Change
                    </Button>
                </Card>
            </div>

            <Card className="overflow-hidden">
                <div className="p-4 border-b border-line-subtle">
                    <h3 className="text-sm font-bold">Subscription Transactions &amp; Razorpay Orders ({orgOrders.length})</h3>
                </div>
                {orgOrders.length === 0 ? (
                    <p className="p-4 text-xs text-ink-muted">No Razorpay onboarding orders recorded for this organisation (seeded or manual signup).</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-surface-subtle uppercase text-ink-muted">
                                <tr>
                                    <th className="p-3 text-left">Subscriber</th>
                                    <th className="p-3 text-left">Plan &amp; Cycle</th>
                                    <th className="p-3 text-left">Order / Payment ID</th>
                                    <th className="p-3 text-right">Amount</th>
                                    <th className="p-3 text-center">Status</th>
                                    <th className="p-3 text-right">Date</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line-subtle">
                                {orgOrders.map((ord) => (
                                    <tr key={ord.id}>
                                        <td className="p-3">
                                            <p className="font-semibold">{ord.adminName}</p>
                                            <p className="text-ink-muted">{ord.adminEmail}</p>
                                        </td>
                                        <td className="p-3">
                                            <span className="font-semibold">{ord.planName}</span> ({ord.billingCycle} • {ord.deploymentTier})
                                        </td>
                                        <td className="p-3 font-mono">
                                            <div>{ord.razorpayOrderId}</div>
                                            {ord.razorpayPaymentId && <div className="text-ink-muted">{ord.razorpayPaymentId}</div>}
                                        </td>
                                        <td className="p-3 text-right font-bold tabular-nums">{formatINR(ord.amountInr)}</td>
                                        <td className="p-3 text-center"><StatusBadge status={ord.status} /></td>
                                        <td className="p-3 text-right whitespace-nowrap">{formatDateTimeIN(ord.verifiedAt || ord.createdAt)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <Card className="overflow-hidden">
                <div className="p-4 border-b border-line-subtle">
                    <h3 className="text-sm font-bold">Subscription Invoices ({orgInvoices.length})</h3>
                </div>
                {orgInvoices.length === 0 ? (
                    <p className="p-4 text-xs text-ink-muted">No invoices recorded for this organisation yet.</p>
                ) : (
                    <table className="w-full text-xs">
                        <thead className="bg-surface-subtle uppercase text-ink-muted">
                            <tr>
                                <th className="p-3 text-left">Plan</th>
                                <th className="p-3 text-left">Period</th>
                                <th className="p-3 text-right">Amount + GST</th>
                                <th className="p-3 text-center">Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                            {orgInvoices.map((inv) => (
                                <tr key={inv.id}>
                                    <td className="p-3 font-semibold">{inv.planName}</td>
                                    <td className="p-3">{inv.period}</td>
                                    <td className="p-3 text-right tabular-nums">{formatINR(inv.amountInr + inv.gstInr)}</td>
                                    <td className="p-3 text-center"><StatusBadge status={inv.status} /></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </Card>
        </div>
    );
};

export const PlansManagement: React.FC = () => {
    const plans = useDbStore((s) => s.plans);
    const pushToast = useToastStore((s) => s.pushToast);

    const [editing, setEditing] = React.useState<Plan | null>(null);
    const [creating, setCreating] = React.useState(false);

    const [name, setName] = React.useState('');
    const [monthlyPriceInr, setMonthlyPriceInr] = React.useState(0);
    const [annualPriceInr, setAnnualPriceInr] = React.useState(0);
    const [maxUsers, setMaxUsers] = React.useState(25);
    const [perTxnFeeInr, setPerTxnFeeInr] = React.useState(1.5);
    const [featuresText, setFeaturesText] = React.useState('');
    const [saving, setSaving] = React.useState(false);

    React.useEffect(() => {
        void fetchPlans();
    }, []);

    const openCreate = () => {
        setEditing(null);
        setName('');
        setMonthlyPriceInr(1000);
        setAnnualPriceInr(10000);
        setMaxUsers(50);
        setPerTxnFeeInr(1.5);
        setFeaturesText('Up to 50 users\nWHO/WHERE/WHEN rules\nHash-chained audit log');
        setCreating(true);
    };

    const openEdit = (p: Plan) => {
        setCreating(false);
        setEditing(p);
        setName(p.name);
        setMonthlyPriceInr(p.monthlyPriceInr);
        setAnnualPriceInr(p.annualPriceInr);
        setMaxUsers(p.maxUsers);
        setPerTxnFeeInr(p.perTxnFeeInr);
        setFeaturesText((p.features || []).join('\n'));
    };

    const parseFeatures = (raw: string) =>
        raw
            .split(/\r?\n|,/)
            .map((s) => s.trim())
            .filter(Boolean);

    return (
        <div>
            <PageHeader
                title="SaaS Plans & Pricing"
                subtitle="Add new subscription plans or configure user limits and per-transaction e₹ orchestration fees in SQLite."
                breadcrumbs={['Platform', 'Plans']}
                action={
                    <Button onClick={openCreate}>
                        <Plus className="w-4 h-4" /> Add Subscription Plan
                    </Button>
                }
            />
            <div className="grid md:grid-cols-3 gap-5">
                {plans.map((p) => (
                    <Card key={p.id} className="p-5 flex flex-col justify-between gap-4">
                        <div className="space-y-3">
                            <div>
                                <h3 className="font-bold text-base">{p.name}</h3>
                                <p className="text-2xl font-extrabold mt-1">{formatINR(p.monthlyPriceInr)}/mo</p>
                                <p className="text-xs text-ink-muted">
                                    {formatINR(p.annualPriceInr)}/yr • Up to {p.maxUsers} users • ₹{p.perTxnFeeInr}/txn
                                </p>
                            </div>
                            {p.features?.length > 0 && (
                                <ul className="space-y-1.5 text-xs text-ink-secondary pt-2 border-t border-line-subtle">
                                    {p.features.map((f) => (
                                        <li key={f} className="flex items-start gap-1.5">
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                            <span>{f}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        <Button variant="secondary" size="sm" onClick={() => openEdit(p)}>Edit Plan</Button>
                    </Card>
                ))}
            </div>

            <Modal
                open={Boolean(editing) || creating}
                onClose={() => {
                    if (!saving) {
                        setEditing(null);
                        setCreating(false);
                    }
                }}
                title={creating ? 'Add New Subscription Plan' : `Edit ${editing?.name || ''} Plan`}
            >
                <div className="space-y-3">
                    <Input
                        label="Plan Name *"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Scale, Corporate Plus"
                    />
                    <div className="grid sm:grid-cols-2 gap-3">
                        <Input label="Monthly Price (₹)" type="number" min={0} value={monthlyPriceInr} onChange={(e) => setMonthlyPriceInr(Number(e.target.value))} />
                        <Input label="Annual Price (₹)" type="number" min={0} value={annualPriceInr} onChange={(e) => setAnnualPriceInr(Number(e.target.value))} />
                        <Input label="Max Users" type="number" min={1} value={maxUsers} onChange={(e) => setMaxUsers(Number(e.target.value))} />
                        <Input label="Per-Txn Fee (₹)" type="number" step="0.25" min={0} value={perTxnFeeInr} onChange={(e) => setPerTxnFeeInr(Number(e.target.value))} />
                    </div>
                    <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-ink-secondary">
                            Plan Features (one per line)
                        </label>
                        <textarea
                            rows={4}
                            value={featuresText}
                            onChange={(e) => setFeaturesText(e.target.value)}
                            placeholder="Up to 50 users&#10;WHO/WHERE/WHEN rules"
                            className="w-full p-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted"
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setEditing(null);
                                setCreating(false);
                            }}
                            disabled={saving}
                        >
                            Cancel
                        </Button>
                        <Button
                            loading={saving}
                            onClick={async () => {
                                if (!name.trim()) {
                                    pushToast({ title: 'Plan Name Required', description: 'Enter a subscription plan name.', variant: 'error' });
                                    return;
                                }
                                setSaving(true);
                                try {
                                    const features = parseFeatures(featuresText);
                                    if (creating) {
                                        await createPlatformPlan({
                                            name: name.trim(),
                                            monthlyPriceInr,
                                            annualPriceInr,
                                            maxUsers,
                                            perTxnFeeInr,
                                            features,
                                        });
                                        pushToast({ title: `${name.trim()} Plan Created`, description: 'Added to SQLite plans table.', variant: 'success' });
                                        setCreating(false);
                                    } else if (editing) {
                                        await updatePlatformPlan(editing.id, {
                                            name: name.trim(),
                                            monthlyPriceInr,
                                            annualPriceInr,
                                            maxUsers,
                                            perTxnFeeInr,
                                            features,
                                        });
                                        pushToast({ title: `${name.trim()} Updated`, description: 'Saved to SQLite plans table.', variant: 'success' });
                                        setEditing(null);
                                    }
                                } catch (e: any) {
                                    pushToast({ title: 'Save Failed', description: e?.message || 'Unable to save plan.', variant: 'error' });
                                } finally {
                                    setSaving(false);
                                }
                            }}
                        >
                            {creating ? 'Create Plan' : 'Save Changes'}
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export const BillingInvoices: React.FC = () => {
    const { platformInvoices, subscriptionOrders, settings } = useDbStore();
    const [txnFee, setTxnFee] = React.useState(settings.defaultPerTxnFeeInr);
    const [spendGstPct, setSpendGstPct] = React.useState(Math.round(settings.defaultSpendGstRate * 100));
    const [escrowGstPct, setEscrowGstPct] = React.useState(Math.round(settings.defaultEscrowGstRate * 100));
    const [maxTopupInr, setMaxTopupInr] = React.useState(settings.maxTestTopupInr);
    const [testMode, setTestMode] = React.useState(settings.testMode);
    const [saving, setSaving] = React.useState(false);
    const [orderFilter, setOrderFilter] = React.useState<'all' | 'ACTIVE' | 'PENDING_PAYMENT' | 'FAILED'>('all');
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchPlatformBilling();
        void fetchPlatformSubscriptions();
    }, []);

    React.useEffect(() => {
        setTxnFee(settings.defaultPerTxnFeeInr);
        setSpendGstPct(Math.round(settings.defaultSpendGstRate * 100));
        setEscrowGstPct(Math.round(settings.defaultEscrowGstRate * 100));
        setMaxTopupInr(settings.maxTestTopupInr);
        setTestMode(settings.testMode);
    }, [settings]);

    const filteredOrders = React.useMemo(
        () =>
            orderFilter === 'all'
                ? subscriptionOrders
                : subscriptionOrders.filter((o) => o.status === orderFilter),
        [subscriptionOrders, orderFilter]
    );

    const capturedTotalInr = React.useMemo(
        () => subscriptionOrders.filter((o) => o.status === 'ACTIVE').reduce((s, o) => s + o.amountInr, 0),
        [subscriptionOrders]
    );

    return (
        <div className="space-y-6">
            <PageHeader
                title="Subscription Billing, Transactions & Fee Settings"
                subtitle="All subscriber signups, Razorpay payment transactions, tenant SaaS invoices, and platform fee rules."
                breadcrumbs={['Platform', 'Billing']}
            />

            <Card className="p-5 space-y-4">
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <Input label="Default Per-Txn Fee (₹)" type="number" step="0.25" value={txnFee} onChange={(e) => setTxnFee(Number(e.target.value))} />
                    <Input label="Default Spend GST (%)" type="number" min={0} max={100} value={spendGstPct} onChange={(e) => setSpendGstPct(Number(e.target.value))} />
                    <Input label="Default Escrow GST (%)" type="number" min={0} max={100} value={escrowGstPct} onChange={(e) => setEscrowGstPct(Number(e.target.value))} />
                    <Input label="Max Top-Up Limit (₹)" type="number" min={1} value={maxTopupInr} onChange={(e) => setMaxTopupInr(Number(e.target.value))} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line-subtle">
                    <div className="flex items-center gap-3">
                        <Switch checked={testMode} onChange={setTestMode} label="Toggle Test Mode" />
                        <span className="text-sm font-medium">Test Mode Enabled</span>
                    </div>
                    <Button
                        loading={saving}
                        onClick={async () => {
                            setSaving(true);
                            try {
                                await updatePlatformSettings({
                                    defaultPerTxnFeeInr: txnFee,
                                    defaultSpendGstRate: spendGstPct / 100,
                                    defaultEscrowGstRate: escrowGstPct / 100,
                                    maxTestTopupInr: maxTopupInr,
                                    testMode,
                                });
                                pushToast({ title: 'Platform Settings Saved', description: 'Persisted in SQLite platform_settings.', variant: 'success' });
                            } catch (e: any) {
                                pushToast({ title: 'Save Failed', description: e?.message || 'Unable to save settings.', variant: 'error' });
                            } finally {
                                setSaving(false);
                            }
                        }}
                    >
                        Save Settings
                    </Button>
                </div>
            </Card>

            <Card className="overflow-hidden">
                <div className="p-4 border-b border-line-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <CreditCard className="w-4 h-4 text-brand-blue" />
                        <div>
                            <h3 className="text-sm font-bold">
                                Subscription Signups &amp; Payment Transactions ({filteredOrders.length})
                            </h3>
                            <p className="text-xs text-ink-muted">
                                Total captured onboarding volume: <strong>{formatINR(capturedTotalInr)}</strong>
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {(
                            [
                                ['all', `All (${subscriptionOrders.length})`],
                                ['ACTIVE', `Paid (${subscriptionOrders.filter((o) => o.status === 'ACTIVE').length})`],
                                ['PENDING_PAYMENT', `Pending (${subscriptionOrders.filter((o) => o.status === 'PENDING_PAYMENT').length})`],
                                ['FAILED', `Failed (${subscriptionOrders.filter((o) => o.status === 'FAILED').length})`],
                            ] as const
                        ).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => setOrderFilter(key)}
                                className={`px-2.5 py-1 rounded-control text-xs font-semibold transition ${
                                    orderFilter === key
                                        ? 'bg-brand-gradient text-white'
                                        : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
                {filteredOrders.length === 0 ? (
                    <p className="p-4 text-xs text-ink-muted">No subscription payment orders found.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead className="bg-surface-subtle uppercase text-ink-muted">
                                <tr>
                                    <th className="p-3 text-left">Company</th>
                                    <th className="p-3 text-left">Subscriber</th>
                                    <th className="p-3 text-left">Subscription Plan</th>
                                    <th className="p-3 text-left">Transaction IDs</th>
                                    <th className="p-3 text-right">Amount</th>
                                    <th className="p-3 text-center">Status</th>
                                    <th className="p-3 text-right">Date &amp; Time</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line-subtle">
                                {filteredOrders.map((ord) => (
                                    <tr key={ord.id} className="hover:bg-hover/40">
                                        <td className="p-3">
                                            <Link to={`/platform/organisations/${ord.orgId}`} className="font-semibold hover:underline block">
                                                {ord.companyName}
                                            </Link>
                                            <span className="text-ink-muted">{ord.gstin} • {ord.city}</span>
                                        </td>
                                        <td className="p-3">
                                            <p className="font-semibold">{ord.adminName}</p>
                                            <p className="text-ink-muted">{ord.adminEmail}</p>
                                        </td>
                                        <td className="p-3">
                                            <p className="font-semibold">{ord.planName}</p>
                                            <p className="text-ink-muted capitalize">{ord.billingCycle} • {ord.deploymentTier}</p>
                                        </td>
                                        <td className="p-3 font-mono">
                                            <div>Order: {ord.razorpayOrderId}</div>
                                            <div className="text-ink-muted">
                                                Pay: {ord.razorpayPaymentId || '—'}
                                            </div>
                                        </td>
                                        <td className="p-3 text-right font-bold tabular-nums">{formatINR(ord.amountInr)}</td>
                                        <td className="p-3 text-center"><StatusBadge status={ord.status} /></td>
                                        <td className="p-3 text-right whitespace-nowrap">
                                            {formatDateTimeIN(ord.verifiedAt || ord.createdAt)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <Card className="overflow-hidden">
                <div className="p-4 border-b border-line-subtle">
                    <h3 className="text-sm font-bold">Platform Subscription Invoices ({platformInvoices.length})</h3>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead className="bg-surface-subtle text-xs uppercase text-ink-muted">
                            <tr>
                                <th className="p-3 text-left">Org</th>
                                <th className="p-3 text-left">Plan</th>
                                <th className="p-3 text-left">Period</th>
                                <th className="p-3 text-right">Base</th>
                                <th className="p-3 text-right">GST</th>
                                <th className="p-3 text-right">Total</th>
                                <th className="p-3 text-center">Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                            {platformInvoices.map((inv) => (
                                <tr key={inv.id}>
                                    <td className="p-3 font-semibold">
                                        <Link to={`/platform/organisations/${inv.orgId}`} className="hover:underline">
                                            {inv.orgName}
                                        </Link>
                                    </td>
                                    <td className="p-3">{inv.planName}</td>
                                    <td className="p-3">{inv.period}</td>
                                    <td className="p-3 text-right tabular-nums">{formatINR(inv.amountInr)}</td>
                                    <td className="p-3 text-right tabular-nums">{formatINR(inv.gstInr)}</td>
                                    <td className="p-3 text-right tabular-nums font-bold">{formatINR(inv.amountInr + inv.gstInr)}</td>
                                    <td className="p-3 text-center"><StatusBadge status={inv.status} /></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Card>
        </div>
    );
};

export const PlatformAuditLog: React.FC = () => {
    const logs = useDbStore((s) => s.auditLogs);
    const [scopeFilter, setScopeFilter] = React.useState<'all' | 'platform' | 'org'>('all');
    const [query, setQuery] = React.useState('');

    React.useEffect(() => {
        void fetchPlatformAuditLogs();
    }, []);

    const filteredLogs = React.useMemo(() => {
        const q = query.trim().toLowerCase();
        return logs.filter((l) => {
            if (scopeFilter !== 'all' && l.scope !== scopeFilter) return false;
            if (!q) return true;
            return (
                l.actorName.toLowerCase().includes(q) ||
                l.action.toLowerCase().includes(q) ||
                l.target.toLowerCase().includes(q) ||
                l.hash.toLowerCase().includes(q)
            );
        });
    }, [logs, scopeFilter, query]);

    return (
        <div>
            <PageHeader
                title="Platform Audit Log"
                subtitle="Complete hash-chained audit trail across platform governance and tenant lifecycle events."
                breadcrumbs={['Platform', 'Audit Log']}
            />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search actor, action, target, or hash..."
                        className="w-full h-9 pl-9 pr-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted"
                    />
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {(
                        [
                            ['all', `All Logs (${logs.length})`],
                            ['platform', `Platform (${logs.filter((l) => l.scope === 'platform').length})`],
                            ['org', `Organisation (${logs.filter((l) => l.scope === 'org').length})`],
                        ] as const
                    ).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setScopeFilter(key)}
                            className={`px-3 py-1.5 rounded-control text-xs font-semibold transition ${
                                scopeFilter === key
                                    ? 'bg-brand-gradient text-white'
                                    : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            <Card className="p-4 space-y-2 text-xs">
                {filteredLogs.length === 0 ? (
                    <p className="text-ink-muted">No audit entries match the current filter.</p>
                ) : (
                    filteredLogs.map((l) => (
                        <div key={l.id} className="p-3 rounded-control bg-surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span
                                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                            l.scope === 'platform'
                                                ? 'bg-brand-blue/10 text-brand-blue'
                                                : 'bg-emerald-500/10 text-emerald-600'
                                        }`}
                                    >
                                        {l.scope}
                                    </span>
                                    <strong className="text-ink-primary">{l.actorName}</strong>
                                    <span className="font-mono font-semibold text-ink-secondary">{l.action}</span>
                                </div>
                                <p className="text-ink-secondary break-words">{l.target}</p>
                            </div>
                            <div className="text-left sm:text-right shrink-0 space-y-0.5">
                                <div className="text-ink-muted whitespace-nowrap">{formatDateTimeIN(l.timestamp)}</div>
                                <div className="font-mono text-ink-muted">{l.hash.slice(0, 16)}…</div>
                            </div>
                        </div>
                    ))
                )}
            </Card>
        </div>
    );
};

const TICKET_PRIORITY_RANK: Record<SupportTicketPriority, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
};

const TICKET_PRIORITY_BADGE: Record<SupportTicketPriority, string> = {
    critical: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800',
    high: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800',
    medium: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
    low: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export const PlatformTicketTracking: React.FC = () => {
    const { supportTickets } = useDbStore();
    const pushToast = useToastStore((s) => s.pushToast);

    const [searchQuery, setSearchQuery] = React.useState('');
    const [statusFilter, setStatusFilter] = React.useState<'all' | SupportTicketStatus>('all');
    const [priorityFilter, setPriorityFilter] = React.useState<'all' | SupportTicketPriority>('all');

    const [activeTicket, setActiveTicket] = React.useState<SupportTicket | null>(null);
    const [nextStatus, setNextStatus] = React.useState<SupportTicketStatus>('resolved');
    const [resolutionNote, setResolutionNote] = React.useState('');
    const [saving, setSaving] = React.useState(false);

    React.useEffect(() => {
        void fetchPlatformTickets();
    }, []);

    const openTickets = supportTickets.filter((t) => t.status === 'open');
    const inProgressTickets = supportTickets.filter((t) => t.status === 'in_progress');
    const solvedTickets = supportTickets.filter((t) => t.status === 'resolved' || t.status === 'closed');
    const highCriticalPending = supportTickets.filter(
        (t) => (t.status === 'open' || t.status === 'in_progress') && (t.priority === 'critical' || t.priority === 'high')
    );

    const filtered = React.useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return [...supportTickets]
            .filter((t) => {
                if (statusFilter !== 'all') {
                    if (statusFilter === 'resolved') {
                        if (t.status !== 'resolved' && t.status !== 'closed') return false;
                    } else if (t.status !== statusFilter) {
                        return false;
                    }
                }
                if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
                if (!q) return true;
                return (
                    t.ticketNo.toLowerCase().includes(q) ||
                    t.subject.toLowerCase().includes(q) ||
                    t.description.toLowerCase().includes(q) ||
                    t.orgName.toLowerCase().includes(q) ||
                    t.reporterName.toLowerCase().includes(q) ||
                    t.category.toLowerCase().includes(q)
                );
            })
            .sort((a, b) => {
                const aSolved = a.status === 'resolved' || a.status === 'closed' ? 1 : 0;
                const bSolved = b.status === 'resolved' || b.status === 'closed' ? 1 : 0;
                if (aSolved !== bSolved) return aSolved - bSolved;
                const pDiff = TICKET_PRIORITY_RANK[a.priority] - TICKET_PRIORITY_RANK[b.priority];
                if (pDiff !== 0) return pDiff;
                return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            });
    }, [supportTickets, statusFilter, priorityFilter, searchQuery]);

    const openTicketModal = (ticket: SupportTicket, preferredStatus?: SupportTicketStatus) => {
        setActiveTicket(ticket);
        setNextStatus(preferredStatus || (ticket.status === 'open' ? 'resolved' : ticket.status));
        setResolutionNote(ticket.resolutionNote || '');
    };

    const handleSaveTicket = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!activeTicket) return;
        if ((nextStatus === 'resolved' || nextStatus === 'closed') && !resolutionNote.trim()) {
            pushToast({
                title: 'Resolution Note Required',
                description: 'Add a short resolution note so the reporter knows how the issue was solved.',
                variant: 'error',
            });
            return;
        }
        setSaving(true);
        try {
            const updated = await updatePlatformTicket(activeTicket.id, {
                status: nextStatus,
                resolutionNote: resolutionNote.trim(),
            });
            setActiveTicket(null);
            pushToast({
                title: updated.status === 'resolved' || updated.status === 'closed'
                    ? `Ticket ${updated.ticketNo} Marked Solved`
                    : `Ticket ${updated.ticketNo} Updated`,
                description: `Reporter (${updated.reporterName}) notified.`,
                variant: 'success',
            });
        } catch (err: any) {
            pushToast({ title: 'Update Failed', description: err?.message || 'Unable to update ticket.', variant: 'error' });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-6">
            <PageHeader
                title="Super Admin Ticket Tracking"
                subtitle="Track incoming support tickets across all organisations, prioritize urgent issues, and mark them solved."
                breadcrumbs={['Platform', 'Ticket Tracking']}
            />

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard title="Open Tickets" value={openTickets.length} icon={<Clock className="w-5 h-5" />} subtitle="Awaiting first action" />
                <StatCard title="Critical & High Open" value={highCriticalPending.length} icon={<AlertTriangle className="w-5 h-5" />} subtitle="Priority escalation queue" />
                <StatCard title="In Progress" value={inProgressTickets.length} icon={<Ticket className="w-5 h-5" />} subtitle="Currently being investigated" />
                <StatCard title="Solved / Resolved" value={solvedTickets.length} icon={<CheckCircle2 className="w-5 h-5" />} subtitle="Completed & notified" />
            </div>

            <Card className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                    <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search ticket ID, org, reporter, subject..."
                        className="w-full h-9 pl-9 pr-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted"
                    />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {(
                        [
                            ['all', `All (${supportTickets.length})`],
                            ['open', `Open (${openTickets.length})`],
                            ['in_progress', `In Progress (${inProgressTickets.length})`],
                            ['resolved', `Solved (${solvedTickets.length})`],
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
                    <select
                        aria-label="Filter by priority"
                        value={priorityFilter}
                        onChange={(e) => setPriorityFilter(e.target.value as 'all' | SupportTicketPriority)}
                        className="h-8 px-2.5 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs text-ink-primary"
                    >
                        <option value="all">All Priorities</option>
                        <option value="critical">Critical</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                    </select>
                </div>
            </Card>

            {filtered.length === 0 ? (
                <EmptyState
                    icon={<Ticket className="w-6 h-6" />}
                    title="No Tickets Match Filters"
                    description="Support issues raised by Organisation Admins, Finance Managers, Employees, or Vendors appear here automatically."
                />
            ) : (
                <div className="space-y-3">
                    {filtered.map((t) => {
                        const isSolved = t.status === 'resolved' || t.status === 'closed';
                        return (
                            <Card key={t.id} className="p-5 space-y-3">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div className="space-y-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-mono text-xs font-bold text-brand-blue">{t.ticketNo}</span>
                                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border uppercase ${TICKET_PRIORITY_BADGE[t.priority]}`}>
                                                {t.priority}
                                            </span>
                                            <StatusBadge
                                                status={isSolved ? 'approved' : t.status === 'in_progress' ? 'submitted' : 'pending'}
                                                label={isSolved ? 'Solved' : t.status === 'in_progress' ? 'In Progress' : 'Open'}
                                            />
                                            <span className="text-xs text-ink-muted">{t.category}</span>
                                        </div>
                                        <h3 className="text-base font-bold text-ink-primary">{t.subject}</h3>
                                        <p className="text-xs text-ink-muted">
                                            Raised by <strong className="text-ink-secondary">{t.reporterName}</strong> ({t.reporterRole.replace('_', ' ')}) •{' '}
                                            <strong className="text-ink-secondary">{t.orgName}</strong> • {formatDateTimeIN(t.createdAt)}
                                        </p>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                                        {t.status === 'open' && (
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                onClick={() => openTicketModal(t, 'in_progress')}
                                            >
                                                Start Progress
                                            </Button>
                                        )}
                                        <Button
                                            size="sm"
                                            variant={isSolved ? 'outline' : 'primary'}
                                            onClick={() => openTicketModal(t, isSolved ? t.status : 'resolved')}
                                        >
                                            <CheckCircle2 className="w-3.5 h-3.5" /> {isSolved ? 'Update Resolution' : 'Solve Issue'}
                                        </Button>
                                    </div>
                                </div>

                                <p className="text-sm text-ink-secondary whitespace-pre-wrap bg-surface-subtle/60 p-3 rounded-control border border-line-subtle">
                                    {t.description}
                                </p>

                                {t.resolutionNote && (
                                    <div className={`p-3 rounded-control border text-xs ${
                                        isSolved
                                            ? 'border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/20 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                                            : 'border-blue-200 bg-blue-50/60 dark:bg-blue-950/20 dark:border-blue-900 text-blue-800 dark:text-blue-200'
                                    }`}>
                                        <p className="font-semibold">
                                            {isSolved ? `Solved by ${t.resolvedByName || 'Super Admin'}` : 'Super Admin Progress Note'}
                                            {t.resolvedAt ? ` • ${formatDateTimeIN(t.resolvedAt)}` : ''}
                                        </p>
                                        <p className="mt-1">{t.resolutionNote}</p>
                                    </div>
                                )}
                            </Card>
                        );
                    })}
                </div>
            )}

            <Modal
                open={Boolean(activeTicket)}
                onClose={() => setActiveTicket(null)}
                title={activeTicket ? `Track & Solve ${activeTicket.ticketNo}` : 'Manage Ticket'}
                subtitle={activeTicket ? `${activeTicket.orgName} • Raised by ${activeTicket.reporterName} (${activeTicket.priority.toUpperCase()} Priority)` : undefined}
            >
                {activeTicket && (
                    <form onSubmit={handleSaveTicket} className="space-y-4">
                        <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle space-y-1 text-xs">
                            <p className="font-bold text-ink-primary">{activeTicket.subject}</p>
                            <p className="text-ink-secondary whitespace-pre-wrap">{activeTicket.description}</p>
                        </div>

                        <Select
                            label="Ticket Status"
                            value={nextStatus}
                            onChange={(e) => setNextStatus(e.target.value as SupportTicketStatus)}
                        >
                            <option value="open">Open (Queued)</option>
                            <option value="in_progress">In Progress (Investigating)</option>
                            <option value="resolved">Resolved (Solved by Super Admin)</option>
                            <option value="closed">Closed</option>
                        </Select>

                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-ink-secondary">
                                Resolution / Status Note {(nextStatus === 'resolved' || nextStatus === 'closed') ? '*' : '(Optional)'}
                            </label>
                            <textarea
                                rows={4}
                                value={resolutionNote}
                                onChange={(e) => setResolutionNote(e.target.value)}
                                placeholder="Explain what was fixed or what action was taken (visible to the user in their Support tracker)..."
                                className="w-full p-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted focus:border-[var(--border-focus)]"
                            />
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <Button type="button" variant="secondary" onClick={() => setActiveTicket(null)}>
                                Cancel
                            </Button>
                            <Button type="submit" loading={saving}>
                                <CheckCircle2 className="w-4 h-4" /> Save &amp; Notify Reporter
                            </Button>
                        </div>
                    </form>
                )}
            </Modal>
        </div>
    );
};
