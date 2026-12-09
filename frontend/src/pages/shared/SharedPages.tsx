import React from 'react';
import { CheckCircle2, Clock, LifeBuoy, RefreshCw, Send, ShieldAlert, ShieldCheck } from 'lucide-react';
import { SupportTicketPriority, SupportTicketStatus } from '@/types';
import {
    createSupportTicket,
    fetchAuditLogs,
    fetchErpEvents,
    fetchNotifications,
    fetchReferenceData,
    fetchSupportTickets,
    fetchUserPreferences,
    markAllNotificationsRead,
    markNotificationRead,
    syncErp,
    updateUser,
    updateUserPreferences,
    verifyAuditChainApi,
} from '@/api';
import { useAuthStore, useDbStore, useThemeStore, useToastStore } from '@/store';
import { formatDateTimeIN } from '@/utils/dates';
import { verifyAuditChain } from '@/utils/hash';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Select, Switch } from '@/components/ui/Primitives';
import { EmptyState, StatCard, StatusBadge } from '@/components/shared/SharedComponents';

export const AuditLogPage: React.FC = () => {
    const { auditLogs, resetDemoData } = useDbStore();
    const [verification, setVerification] = React.useState<{ valid: boolean; checkedCount: number; brokenAtId?: string } | null>(null);

    React.useEffect(() => {
        void fetchAuditLogs();
    }, []);

    return (
        <div>
            <PageHeader
                title="Hash-Chained Audit Log"
                breadcrumbs={['Governance', 'Audit Log']}
                action={
                    <div className="flex gap-2">
                        <Button variant="secondary" size="sm" onClick={() => void resetDemoData()}>Reset Demo</Button>
                        <Button
                            onClick={async () => {
                                try {
                                    const res = await verifyAuditChainApi();
                                    setVerification(res.data);
                                } catch {
                                    setVerification(verifyAuditChain(auditLogs));
                                }
                            }}
                        >
                            <ShieldCheck className="w-4 h-4" /> Verify Chain
                        </Button>
                    </div>
                }
            />
            {verification && (
                <Card className={`p-4 mb-4 border ${verification.valid ? 'border-emerald-500 bg-[var(--status-success-bg)]' : 'border-red-500 bg-[var(--status-danger-bg)]'}`}>
                    <p className="text-sm font-bold">
                        {verification.valid
                            ? `Chain Verified: All ${verification.checkedCount} audit hashes match seamlessly.`
                            : `Tamper Detected at entry ${verification.brokenAtId}!`}
                    </p>
                </Card>
            )}
            <Card className="overflow-x-auto">
                <table className="w-full text-xs">
                    <thead className="bg-surface-subtle uppercase text-ink-muted">
                        <tr><th className="p-3 text-left">Actor</th><th className="p-3 text-left">Action</th><th className="p-3 text-left">Target</th><th className="p-3 text-left">Prev Hash</th><th className="p-3 text-left">Entry Hash</th><th className="p-3 text-left">Time</th></tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                        {auditLogs.map((a) => (
                            <tr key={a.id}>
                                <td className="p-3 font-semibold">{a.actorName}</td>
                                <td className="p-3 font-mono">{a.action}</td>
                                <td className="p-3">{a.target}</td>
                                <td className="p-3 font-mono text-ink-muted">{a.prevHash.slice(0, 12)}…</td>
                                <td className="p-3 font-mono">{a.hash.slice(0, 12)}…</td>
                                <td className="p-3">{formatDateTimeIN(a.timestamp)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Card>
        </div>
    );
};

export const IntegrationMonitor: React.FC = () => {
    const { erpEvents } = useDbStore();
    const { activeOrgId } = useAuthStore();
    const pushToast = useToastStore((s) => s.pushToast);
    const [retryingId, setRetryingId] = React.useState<string | null>(null);

    React.useEffect(() => {
        void fetchErpEvents();
    }, []);

    return (
        <div>
            <PageHeader title="SAP-Style Integration Monitor" breadcrumbs={['Governance', 'Integration Monitor']} />
            <div className="space-y-3">
                {erpEvents.map((ev) => (
                    <Card key={ev.id} className="p-4 flex items-center justify-between gap-3">
                        <div>
                            <p className="text-sm font-bold">{ev.system} • <span className="font-mono">{ev.voucherNo}</span></p>
                            <p className="text-xs text-ink-muted">{ev.eventType} • Attempts: {ev.attempts}</p>
                            {ev.errorMessage && <p className="text-xs text-red-500 mt-1">{ev.errorMessage}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                            <StatusBadge status={ev.status === 'success' ? 'synced' : ev.status} />
                            {ev.status === 'failed' && (
                                <Button
                                    size="sm"
                                    loading={retryingId === ev.id}
                                    onClick={async () => {
                                        setRetryingId(ev.id);
                                        try {
                                            await syncErp({ orgId: activeOrgId, system: ev.system, voucherNo: ev.voucherNo });
                                            pushToast({ title: 'Retry Succeeded', description: `${ev.voucherNo} pushed to ${ev.system}.`, variant: 'success' });
                                        } catch (e: any) {
                                            pushToast({ title: 'Retry Failed', description: e?.message || 'Unable to sync ERP event.', variant: 'error' });
                                        } finally {
                                            setRetryingId(null);
                                        }
                                    }}
                                >
                                    <RefreshCw className="w-3.5 h-3.5" /> Retry
                                </Button>
                            )}
                        </div>
                    </Card>
                ))}
            </div>
        </div>
    );
};

export const ReasonCodesReference: React.FC = () => {
    const reasonCodeDocs = useDbStore((s) => s.referenceData.reasonCodeDocs);

    React.useEffect(() => {
        void fetchReferenceData();
    }, []);

    return (
        <div>
            <PageHeader title="Programmable Rule Reason Codes" breadcrumbs={['System', 'Reason Codes']} />
            <div className="grid md:grid-cols-2 gap-4">
                {Object.entries(reasonCodeDocs).map(([code, doc]) => (
                    <Card key={code} className="p-4 space-y-1.5">
                        <div className="flex items-center justify-between">
                            <code className="text-xs font-mono font-bold text-red-600 dark:text-red-400">{code}</code>
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-surface-subtle">{doc.rule} RULE</span>
                        </div>
                        <h3 className="text-sm font-bold">{doc.title}</h3>
                        <p className="text-xs text-ink-secondary">{doc.description}</p>
                        <p className="text-xs text-ink-muted"><strong>Fix:</strong> {doc.remediation}</p>
                    </Card>
                ))}
            </div>
        </div>
    );
};

export const NotificationsCentre: React.FC = () => {
    const { notifications, users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);
    const mine = me ? notifications.filter((n) => n.targetRoles.includes(me.role)) : [];

    React.useEffect(() => {
        if (me?.role) void fetchNotifications(me.role);
    }, [me?.role]);

    return (
        <div>
            <PageHeader
                title="Notifications Centre"
                breadcrumbs={['System', 'Notifications']}
                action={
                    me && mine.some((n) => !n.read) ? (
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void markAllNotificationsRead(me.role)}
                        >
                            Mark All Read
                        </Button>
                    ) : undefined
                }
            />
            {mine.length === 0 ? (
                <EmptyState title="All Caught Up" description="There are no notifications for your current role." />
            ) : (
                <div className="space-y-3">
                    {mine.map((n) => (
                        <Card key={n.id} className={`p-4 flex items-center justify-between gap-3 ${n.read ? 'opacity-80' : 'border-brand-blue/30'}`}>
                            <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                    <p className="text-sm font-bold">{n.title}</p>
                                    <StatusBadge status={n.read ? 'draft' : 'active'} label={n.read ? 'Read' : 'Unread'} />
                                </div>
                                <p className="text-xs text-ink-secondary">{n.message}</p>
                                <p className="text-[11px] text-ink-muted">{formatDateTimeIN(n.timestamp)}</p>
                            </div>
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => void markNotificationRead(n.id, !n.read)}
                            >
                                {n.read ? 'Mark Unread' : 'Mark Read'}
                            </Button>
                        </Card>
                    ))}
                </div>
            )}
        </div>
    );
};

export const ProfileSecurity: React.FC = () => {
    const { users } = useDbStore();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const me = users.find((u) => u.id === currentUserId);

    if (!me) {
        return <EmptyState title="Profile Unavailable" description="Sign in to view profile and security settings." />;
    }

    return (
        <div>
            <PageHeader title="Profile & Security" breadcrumbs={['System', 'Profile']} />
            <Card className="max-w-xl p-5 space-y-4">
                <div className="text-sm space-y-1">
                    <p><strong>Name:</strong> {me.name}</p>
                    <p><strong>Email:</strong> {me.email}</p>
                    <p><strong>Role:</strong> {me.role}</p>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-line-subtle">
                    <span className="text-sm font-medium">Two-Factor Authentication (OTP)</span>
                    <Switch
                        checked={me.twoFactorEnabled}
                        onChange={(val) => void updateUser(me.id, { twoFactorEnabled: val })}
                    />
                </div>
            </Card>
        </div>
    );
};

export const SettingsPage: React.FC = () => {
    const { theme, setTheme } = useThemeStore();
    const userPreferences = useDbStore((s) => s.userPreferences);
    const pushToast = useToastStore((s) => s.pushToast);
    const [orgTagline, setOrgTagline] = React.useState(userPreferences.orgTagline);
    const [saving, setSaving] = React.useState(false);

    React.useEffect(() => {
        void fetchUserPreferences();
    }, []);

    React.useEffect(() => {
        setOrgTagline(userPreferences.orgTagline);
        if (userPreferences.theme) {
            setTheme(userPreferences.theme);
        }
    }, [userPreferences, setTheme]);

    const savePatch = async (patch: Parameters<typeof updateUserPreferences>[0], message: string) => {
        setSaving(true);
        try {
            await updateUserPreferences(patch);
            pushToast({ title: 'Preferences Saved', description: message, variant: 'success' });
        } catch (err: any) {
            pushToast({ title: 'Save Failed', description: err?.message || 'Unable to save preferences.', variant: 'error' });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div>
            <PageHeader title="Workspace Settings" breadcrumbs={['System', 'Settings']} />
            <Card className="max-w-xl p-5 space-y-5">
                <div className="flex items-center justify-between">
                    <div>
                        <p className="text-sm font-bold">Dark Mode</p>
                        <p className="text-xs text-ink-muted">Persisted in SQLite database across sessions.</p>
                    </div>
                    <Switch
                        checked={theme === 'dark'}
                        onChange={(checked) => {
                            const nextTheme = checked ? 'dark' : 'light';
                            setTheme(nextTheme);
                            void savePatch({ theme: nextTheme }, `Theme set to ${nextTheme}.`);
                        }}
                    />
                </div>

                <div className="pt-4 border-t border-line-subtle space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">Notification Preferences</p>
                    <div className="flex items-center justify-between">
                        <span className="text-sm">Policy Alerts</span>
                        <Switch
                            checked={userPreferences.notifyPolicyApprovals}
                            onChange={(val) => void savePatch({ notifyPolicyApprovals: val }, 'Updated policy alert preference.')}
                        />
                    </div>
                    <div className="flex items-center justify-between">
                        <span className="text-sm">Escrow Milestone Updates</span>
                        <Switch
                            checked={userPreferences.notifyEscrowUpdates}
                            onChange={(val) => void savePatch({ notifyEscrowUpdates: val }, 'Updated escrow alert preference.')}
                        />
                    </div>
                    <div className="flex items-center justify-between">
                        <span className="text-sm">Allocation Expiry Sweep Alerts</span>
                        <Switch
                            checked={userPreferences.notifyExpiryAlerts}
                            onChange={(val) => void savePatch({ notifyExpiryAlerts: val }, 'Updated expiry alert preference.')}
                        />
                    </div>
                </div>

                <div className="pt-4 border-t border-line-subtle flex items-end gap-3">
                    <div className="flex-1">
                        <Input
                            label="Workspace Tagline"
                            value={orgTagline}
                            onChange={(e) => setOrgTagline(e.target.value)}
                            placeholder="Custom internal workspace tagline"
                        />
                    </div>
                    <Button
                        loading={saving}
                        onClick={() => void savePatch({ orgTagline }, 'Workspace tagline saved in SQLite.')}
                    >
                        Save
                    </Button>
                </div>
            </Card>
        </div>
    );
};

export const HelpPage: React.FC = () => {
    const keyboardShortcuts = useDbStore((s) => s.referenceData.keyboardShortcuts);
    const settings = useDbStore((s) => s.settings);

    React.useEffect(() => {
        void fetchReferenceData();
    }, []);

    return (
        <div>
            <PageHeader
                title="Help & Keyboard Shortcuts"
                subtitle={settings.testMode ? 'Navigation shortcuts and Test Mode e₹ disclaimer.' : 'Navigation shortcuts and workspace reference.'}
                breadcrumbs={['System', 'Help']}
            />
            <Card className="max-w-2xl p-5 space-y-3 text-sm">
                {keyboardShortcuts.map((sc) => (
                    <p key={sc.id}>
                        <strong>{sc.keysLabel}</strong> — {sc.description}
                    </p>
                ))}
                {settings.testMode && (
                    <div className="p-3 rounded-control bg-surface-subtle text-xs text-ink-secondary mt-3">
                        Note: All balances and vouchers in {settings.brandName || 'Rupee Vault'} run in <strong>Test Mode</strong> on a simulated ledger. Production CBDC e₹ control requires an RBI-regulated bank partner.
                    </div>
                )}
            </Card>
        </div>
    );
};

const SUPPORT_CATEGORIES = [
    'Payment / Settlement',
    'Policy & Rule Engine',
    'Wallet & Treasury',
    'Escrow / Invoice',
    'Account & KYC',
    'Technical Bug',
    'Other',
];

const PRIORITY_META: Record<
    SupportTicketPriority,
    { label: string; hint: string; badgeClass: string; borderActive: string }
> = {
    low: {
        label: 'Low',
        hint: 'General query',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
        borderActive: 'border-slate-500 bg-slate-50 dark:bg-slate-900/40',
    },
    medium: {
        label: 'Medium',
        hint: 'Standard issue',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
        borderActive: 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30',
    },
    high: {
        label: 'High',
        hint: 'Blocked workflow',
        badgeClass: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800',
        borderActive: 'border-orange-500 bg-orange-50/70 dark:bg-orange-950/30',
    },
    critical: {
        label: 'Critical',
        hint: 'Urgent outage',
        badgeClass: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800',
        borderActive: 'border-red-500 bg-red-50/70 dark:bg-red-950/30',
    },
};

export const SupportPortalPage: React.FC = () => {
    const { supportTickets } = useDbStore();
    const pushToast = useToastStore((s) => s.pushToast);

    const [category, setCategory] = React.useState(SUPPORT_CATEGORIES[0]);
    const [priority, setPriority] = React.useState<SupportTicketPriority>('medium');
    const [subject, setSubject] = React.useState('');
    const [description, setDescription] = React.useState('');
    const [submitting, setSubmitting] = React.useState(false);

    const [statusFilter, setStatusFilter] = React.useState<'all' | SupportTicketStatus>('all');
    const [priorityFilter, setPriorityFilter] = React.useState<'all' | SupportTicketPriority>('all');

    React.useEffect(() => {
        void fetchSupportTickets();
    }, []);

    const openCount = supportTickets.filter((t) => t.status === 'open').length;
    const inProgressCount = supportTickets.filter((t) => t.status === 'in_progress').length;
    const solvedCount = supportTickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length;

    const filteredTickets = supportTickets.filter((t) => {
        if (statusFilter !== 'all') {
            if (statusFilter === 'resolved') {
                if (t.status !== 'resolved' && t.status !== 'closed') return false;
            } else if (t.status !== statusFilter) {
                return false;
            }
        }
        if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
        return true;
    });

    const handleRaiseTicket = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!subject.trim()) {
            pushToast({ title: 'Subject Required', description: 'Enter a short summary of your issue.', variant: 'error' });
            return;
        }
        if (!description.trim()) {
            pushToast({ title: 'Description Required', description: 'Describe what happened so Super Admin can help.', variant: 'error' });
            return;
        }
        setSubmitting(true);
        try {
            const created = await createSupportTicket({
                category,
                priority,
                subject: subject.trim(),
                description: description.trim(),
            });
            setSubject('');
            setDescription('');
            setPriority('medium');
            pushToast({
                title: `Support Ticket ${created.ticketNo} Raised`,
                description: `Priority: ${PRIORITY_META[created.priority].label} • Routed to Super Admin Queue.`,
                variant: 'success',
            });
        } catch (err: any) {
            pushToast({ title: 'Submission Failed', description: err?.message || 'Unable to raise support ticket.', variant: 'error' });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-6">
            <PageHeader
                title="Support & Issue Tracker"
                subtitle="Raise support issues by priority and track live whether Super Admin has reviewed or solved them."
                breadcrumbs={['Workspace', 'Support']}
            />

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard title="Total Raised" value={supportTickets.length} icon={<LifeBuoy className="w-5 h-5" />} subtitle="All logged tickets" />
                <StatCard title="Open / Pending" value={openCount} icon={<Clock className="w-5 h-5" />} subtitle="Queued for Super Admin" />
                <StatCard title="In Progress" value={inProgressCount} icon={<ShieldAlert className="w-5 h-5" />} subtitle="Under Super Admin review" />
                <StatCard title="Solved by Super Admin" value={solvedCount} icon={<CheckCircle2 className="w-5 h-5" />} subtitle="Resolved & closed" />
            </div>

            <div className="grid lg:grid-cols-12 gap-6 items-start">
                <Card className="lg:col-span-5 p-5">
                    <div className="mb-4">
                        <h2 className="text-base font-bold text-ink-primary">Raise a Support Issue</h2>
                        <p className="text-xs text-ink-muted">Tickets go directly to the Super Admin Ticket Tracking queue.</p>
                    </div>
                    <form onSubmit={handleRaiseTicket} className="space-y-4">
                        <Select label="Issue Category" value={category} onChange={(e) => setCategory(e.target.value)}>
                            {SUPPORT_CATEGORIES.map((c) => (
                                <option key={c} value={c}>{c}</option>
                            ))}
                        </Select>

                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-ink-secondary">Select Priority</label>
                            <div className="grid grid-cols-2 gap-2">
                                {(['low', 'medium', 'high', 'critical'] as SupportTicketPriority[]).map((p) => {
                                    const meta = PRIORITY_META[p];
                                    const active = priority === p;
                                    return (
                                        <button
                                            key={p}
                                            type="button"
                                            onClick={() => setPriority(p)}
                                            className={`text-left p-2.5 rounded-control border transition ${
                                                active
                                                    ? meta.borderActive
                                                    : 'border-line-subtle bg-surface-subtle/50 hover:bg-hover'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-xs font-bold text-ink-primary">{meta.label}</span>
                                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${meta.badgeClass}`}>
                                                    {p.toUpperCase()}
                                                </span>
                                            </div>
                                            <p className="text-[11px] text-ink-muted mt-0.5">{meta.hint}</p>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <Input
                            label="Issue Subject"
                            value={subject}
                            onChange={(e) => setSubject(e.target.value)}
                            placeholder="e.g. e₹ QR payment blocked unexpectedly on MCC 4511"
                        />

                        <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-ink-secondary">Detailed Description</label>
                            <textarea
                                rows={4}
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="Include voucher number, allocation/policy name, or steps to reproduce..."
                                className="w-full p-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted focus:border-[var(--border-focus)]"
                            />
                        </div>

                        <Button type="submit" loading={submitting} className="w-full">
                            <Send className="w-4 h-4" /> Submit Issue to Super Admin
                        </Button>
                    </form>
                </Card>

                <Card className="lg:col-span-7 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-3">
                        <div>
                            <h2 className="text-base font-bold text-ink-primary">Raised Issues &amp; Resolution Tracker</h2>
                            <p className="text-xs text-ink-muted">Track ticket status and view Super Admin responses</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <select
                                aria-label="Filter by status"
                                value={statusFilter}
                                onChange={(e) => setStatusFilter(e.target.value as 'all' | SupportTicketStatus)}
                                className="h-8 px-2.5 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs text-ink-primary"
                            >
                                <option value="all">All Statuses</option>
                                <option value="open">Open</option>
                                <option value="in_progress">In Progress</option>
                                <option value="resolved">Solved / Resolved</option>
                            </select>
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
                    </div>

                    {filteredTickets.length === 0 ? (
                        <EmptyState
                            icon={<LifeBuoy className="w-6 h-6" />}
                            title="No Support Issues Found"
                            description="Raise an issue on the left to submit it directly to the Super Admin Ticket Tracking queue."
                        />
                    ) : (
                        <div className="space-y-3">
                            {filteredTickets.map((t) => {
                                const pMeta = PRIORITY_META[t.priority];
                                const isSolved = t.status === 'resolved' || t.status === 'closed';
                                return (
                                    <div key={t.id} className="p-4 rounded-control border border-line-subtle bg-surface-subtle/40 space-y-2.5">
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                            <div className="space-y-0.5 min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-mono text-xs font-bold text-brand-blue">{t.ticketNo}</span>
                                                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${pMeta.badgeClass}`}>
                                                        {pMeta.label} Priority
                                                    </span>
                                                    <StatusBadge
                                                        status={isSolved ? 'approved' : t.status === 'in_progress' ? 'submitted' : 'pending'}
                                                        label={
                                                            isSolved
                                                                ? 'Solved by Super Admin'
                                                                : t.status === 'in_progress'
                                                                    ? 'In Progress'
                                                                    : 'Open'
                                                        }
                                                    />
                                                </div>
                                                <p className="text-sm font-bold text-ink-primary">{t.subject}</p>
                                            </div>
                                            <div className="text-right text-[11px] text-ink-muted shrink-0">
                                                <p>{t.category}</p>
                                                <p>{formatDateTimeIN(t.createdAt)}</p>
                                            </div>
                                        </div>

                                        <p className="text-xs text-ink-secondary whitespace-pre-wrap">{t.description}</p>

                                        {isSolved ? (
                                            <div className="rounded-control border border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/20 dark:border-emerald-900 p-3 text-xs space-y-1">
                                                <div className="flex items-center justify-between gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                                                    <span className="inline-flex items-center gap-1.5">
                                                        <CheckCircle2 className="w-4 h-4" />
                                                        Solved by Super Admin ({t.resolvedByName || 'Platform Support'})
                                                    </span>
                                                    {t.resolvedAt && <span className="text-[11px] font-normal">{formatDateTimeIN(t.resolvedAt)}</span>}
                                                </div>
                                                {t.resolutionNote && (
                                                    <p className="text-ink-primary">{t.resolutionNote}</p>
                                                )}
                                            </div>
                                        ) : t.status === 'in_progress' ? (
                                            <div className="rounded-control border border-blue-200 bg-blue-50/60 dark:bg-blue-950/20 dark:border-blue-900 p-2.5 text-xs text-blue-700 dark:text-blue-300 flex flex-col gap-1">
                                                <span className="font-semibold">Super Admin is currently working on this issue.</span>
                                                {t.resolutionNote && <span className="text-ink-secondary">{t.resolutionNote}</span>}
                                            </div>
                                        ) : (
                                            <div className="rounded-control border border-line-subtle bg-surface px-3 py-2 text-[11px] text-ink-muted">
                                                Awaiting Super Admin review • Not solved yet
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </Card>
            </div>
        </div>
    );
};
