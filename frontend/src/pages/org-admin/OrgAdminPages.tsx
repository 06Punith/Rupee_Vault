import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ColumnDef } from '@tanstack/react-table';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, FileCheck2, KeyRound, Plus, Tags, Upload, Users, Vault } from 'lucide-react';
import { Policy, PolicyRules, User } from '@/types';
import {
    bulkImportUsers,
    createPolicy,
    fetchPolicies,
    fetchPolicyById,
    fetchReferenceData,
    fetchTransactions,
    fetchUserDetail,
    fetchUsers,
    fetchVendors,
    fetchWallets,
    inviteUser,
    resetUserPassword,
    suspendPolicy,
    updateUser,
    UserDetailPayload,
} from '@/api';
import { useAuthStore, useDbStore, useToastStore } from '@/store';
import { buildDeclineCategoryData, buildSevenDayTrend } from '@/utils/analytics';
import { formatINR } from '@/utils/currency';
import { parseCsvUsers } from '@/utils/csv';
import { addDaysIso, formatDateIN, formatDateTimeIN } from '@/utils/dates';
import { computeRulesHash } from '@/utils/hash';
import { policyToPlainEnglish } from '@/utils/rulesEngine';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Modal, Select } from '@/components/ui/Primitives';
import { EmptyState, StatCard, StatusBadge, Stepper } from '@/components/shared/SharedComponents';
import { DataTable } from '@/components/shared/DataTable';
import { OrgKybSetupModal } from '@/components/shared/OrgKybSetupModal';
import { CategoryBarChart, DistributionPieChart, SpendAreaChart } from '@/components/charts/Charts';

export const OrgDashboard: React.FC = () => {
    const navigate = useNavigate();
    const { policies, users, wallets, transactions, referenceData, orgs } = useDbStore();
    const activeOrgId = useAuthStore((s) => s.activeOrgId);
    const activeOrg = orgs.find((o) => o.id === activeOrgId);
    const needsKyb =
        !activeOrg ||
        activeOrg.kybStatus !== 'verified' ||
        !wallets.some((w) => w.walletType === 'ORG_POOL' && !w.frozen);
    const [kybOpen, setKybOpen] = React.useState(false);

    React.useEffect(() => {
        void fetchPolicies();
        void fetchUsers();
        void fetchWallets();
        void fetchTransactions();
        void fetchReferenceData();
    }, []);

    const activePoliciesCount = policies.filter((p) => p.status === 'active').length;
    const suspendedPoliciesCount = policies.filter((p) => p.status === 'suspended').length;
    const treasury = wallets.find((w) => w.ownerType === 'treasury')?.balanceInr || 0;

    const sevenDayTrend = React.useMemo(() => buildSevenDayTrend(transactions), [transactions]);
    const declineData = React.useMemo(
        () => buildDeclineCategoryData(transactions, referenceData.reasonCodeDocs),
        [transactions, referenceData.reasonCodeDocs]
    );

    const policyStatusData = [
        { name: 'Active', value: activePoliciesCount },
        { name: 'Suspended', value: suspendedPoliciesCount },
    ];

    const orgRoles = referenceData.roleDefinitions.filter((r) => r.role !== 'super_admin');
    const roleCounts = orgRoles.map((r) => ({
        label: r.label,
        value: users.filter((u) => u.role === r.role).length,
    }));

    return (
        <div>
            <PageHeader
                title="Organisation & Finance Command Hub"
                breadcrumbs={['Org & Finance', 'Dashboard']}
                action={
                    <div className="flex flex-wrap gap-2">
                        {needsKyb && (
                            <Button onClick={() => setKybOpen(true)}>
                                <Vault className="w-4 h-4" /> Complete KYB &amp; Add Bank Account
                            </Button>
                        )}
                        <Link to="/finance/allocations">
                            <Button variant="secondary"><Tags className="w-4 h-4" /> Issue Tagged e₹</Button>
                        </Link>
                        <Link to="/org/policies/new">
                            <Button><Plus className="w-4 h-4" /> Create Policy</Button>
                        </Link>
                    </div>
                }
            />
            {needsKyb && (
                <Card className="mb-5 border-brand-blue/40 bg-brand-blue/5 p-4">
                    <p className="text-sm font-bold text-ink-primary">Organisation setup is incomplete</p>
                    <p className="mt-1 text-xs text-ink-secondary">
                        Complete KYB, link your bank account and create the PIN-protected Master Treasury wallet. Treasury
                        balance stays ₹0 until then.
                    </p>
                    <Button className="mt-3" size="sm" onClick={() => setKybOpen(true)}>
                        Complete KYB &amp; Add Bank Account
                    </Button>
                </Card>
            )}
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                <StatCard title="Active Policies" value={activePoliciesCount} icon={<FileCheck2 className="w-5 h-5" />} subtitle={`${suspendedPoliciesCount} suspended • ${policies.length} total`} onClick={() => navigate('/org/policies')} />
                <StatCard title="Suspended Policies" value={suspendedPoliciesCount} icon={<FileCheck2 className="w-5 h-5" />} subtitle={`${policies.length} total policies`} onClick={() => navigate('/org/policies')} />
                <StatCard title="Total Users" value={users.length} icon={<Users className="w-5 h-5" />} subtitle={`${users.filter((u) => u.status === 'active').length} active accounts`} onClick={() => navigate('/org/users')} />
                <StatCard title="Master Treasury Balance" value={formatINR(treasury)} isMoney icon={<Vault className="w-5 h-5" />} onClick={() => navigate('/finance/treasury')} />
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
                <Card className="p-5">
                    <h3 className="text-sm font-bold mb-3">Policies Created vs Suspended</h3>
                    <DistributionPieChart data={policyStatusData} />
                </Card>
                <Card className="p-5">
                    <h3 className="text-sm font-bold mb-3">Organisation Users by Role</h3>
                    <CategoryBarChart data={roleCounts} />
                </Card>
            </div>
            <OrgKybSetupModal open={kybOpen} onClose={() => setKybOpen(false)} />
        </div>
    );
};

const userSchema = z
    .object({
        name: z.string().min(2, 'Name is required'),
        email: z.string().email('Valid email address required'),
        role: z.enum(['employee', 'vendor']),
        department: z.string().min(2, 'Department is required'),
        employeeId: z.string().optional(),
        username: z.string().optional(),
        mobileNumber: z.string().optional(),
        password: z.string().optional(),
        confirmPassword: z.string().optional(),
    })
    .superRefine((vals, ctx) => {
        if (vals.role !== 'employee') return;
        const empId = (vals.employeeId || '').trim();
        const uname = (vals.username || '').trim();
        const mobile = (vals.mobileNumber || '').trim();
        const pwd = vals.password || '';
        const confirm = vals.confirmPassword || '';

        if (!empId) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['employeeId'], message: 'Employee ID is required' });
        }
        if (!uname) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['username'], message: 'Employee username is required' });
        } else if (!/^[A-Za-z0-9._-]{3,40}$/.test(uname)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['username'],
                message: 'Username must be 3–40 chars (letters, numbers, ., _, -)',
            });
        }
        if (!mobile || mobile.replace(/\D/g, '').length < 10) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['mobileNumber'],
                message: 'Valid mobile number (at least 10 digits) is required',
            });
        }
        if (!pwd || pwd.length < 6) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['password'],
                message: 'Initial password must be at least 6 characters',
            });
        }
        if (confirm !== pwd) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['confirmPassword'],
                message: 'Passwords do not match',
            });
        }
    });

type UserFormValues = z.infer<typeof userSchema>;

const resetPasswordSchema = z
    .object({
        newPassword: z
            .string()
            .min(8, 'Password must contain at least 8 characters')
            .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
            .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
            .regex(/[0-9]/, 'Password must contain at least one number')
            .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
        confirmPassword: z.string().min(1, 'Confirm new password is required'),
    })
    .refine((vals) => vals.newPassword === vals.confirmPassword, {
        path: ['confirmPassword'],
        message: 'New Password and Confirm New Password must match',
    });

type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;

export const UsersManagement: React.FC = () => {
    const { users, referenceData, settings } = useDbStore();
    const { activeOrgId, currentUserId } = useAuthStore();
    const currentActor = users.find((u) => u.id === currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);
    const [inviteOpen, setInviteOpen] = React.useState(false);
    const [csvOpen, setCsvOpen] = React.useState(false);
    const [csvText, setCsvText] = React.useState('');

    // View User Details Modal state
    const [viewUserTarget, setViewUserTarget] = React.useState<User | null>(null);
    const [viewDetail, setViewDetail] = React.useState<UserDetailPayload | null>(null);
    const [viewLoading, setViewLoading] = React.useState(false);
    const [viewError, setViewError] = React.useState<string | null>(null);

    // Reset Password Modal state
    const [resetTarget, setResetTarget] = React.useState<User | null>(null);
    const [resetting, setResetting] = React.useState(false);

    const inviteRoles = referenceData.roleDefinitions.filter(
        (r) => r.allowInvite && (r.role === 'employee' || r.role === 'vendor')
    );
    const defaultInviteRole = (
        inviteRoles.find((r) => r.role === 'employee')?.role || inviteRoles[0]?.role || 'employee'
    ) as 'employee' | 'vendor';

    React.useEffect(() => {
        void fetchUsers();
        void fetchReferenceData();
    }, []);

    const form = useForm<UserFormValues>({
        resolver: zodResolver(userSchema),
        defaultValues: {
            name: '',
            email: '',
            role: defaultInviteRole,
            department: '',
            employeeId: '',
            username: '',
            mobileNumber: '',
            password: '',
            confirmPassword: '',
        },
    });

    const selectedRole = form.watch('role');

    const handleRoleChange = (nextRole: 'employee' | 'vendor') => {
        form.setValue('role', nextRole, { shouldValidate: false });
        // Clear role-specific fields when switching roles so hidden values are discarded
        form.setValue('employeeId', '');
        form.setValue('username', '');
        form.setValue('mobileNumber', '');
        form.setValue('password', '');
        form.setValue('confirmPassword', '');
        form.clearErrors();
    };

    const resetInviteForm = () => {
        form.reset({
            name: '',
            email: '',
            role: defaultInviteRole,
            department: '',
            employeeId: '',
            username: '',
            mobileNumber: '',
            password: '',
            confirmPassword: '',
        });
        form.clearErrors();
    };

    const onInvite = form.handleSubmit(async (vals) => {
        try {
            if (vals.role === 'employee') {
                const res = await inviteUser({
                    orgId: activeOrgId,
                    name: vals.name.trim(),
                    email: vals.email.trim(),
                    role: 'employee',
                    department: vals.department.trim(),
                    employeeId: (vals.employeeId || '').trim(),
                    username: (vals.username || '').trim(),
                    mobileNumber: (vals.mobileNumber || '').trim(),
                    password: vals.password || '',
                    confirmPassword: vals.confirmPassword || '',
                });
                pushToast({
                    title: 'Employee Registered',
                    description: `${vals.name.trim()} (${res.data.id}) added with Pending KYC. Wallet access unlocks after the employee completes KYC at login.`,
                    variant: 'success',
                });
            } else {
                const res = await inviteUser({
                    orgId: activeOrgId,
                    name: vals.name.trim(),
                    email: vals.email.trim(),
                    role: 'vendor',
                    department: vals.department.trim(),
                });
                pushToast({
                    title: 'User Added',
                    description: res.data.temporaryPassword
                        ? `${vals.name} added. Temporary password: ${res.data.temporaryPassword}`
                        : `${vals.name} added as ${vals.role}.`,
                    variant: 'success',
                });
            }
            setInviteOpen(false);
            resetInviteForm();
        } catch (e: any) {
            pushToast({ title: 'Add User Failed', description: e?.message || 'Unable to add user.', variant: 'error' });
        }
    });

    const resetForm = useForm<ResetPasswordFormValues>({
        resolver: zodResolver(resetPasswordSchema),
        defaultValues: {
            newPassword: '',
            confirmPassword: '',
        },
    });

    const newPasswordValue = resetForm.watch('newPassword') || '';
    const passwordChecks = [
        { label: 'At least 8 characters', ok: newPasswordValue.length >= 8 },
        { label: 'One uppercase letter (A-Z)', ok: /[A-Z]/.test(newPasswordValue) },
        { label: 'One lowercase letter (a-z)', ok: /[a-z]/.test(newPasswordValue) },
        { label: 'One number (0-9)', ok: /[0-9]/.test(newPasswordValue) },
        { label: 'One special character (!@#$...)', ok: /[^A-Za-z0-9]/.test(newPasswordValue) },
    ];

    const openViewModal = async (user: User) => {
        setViewUserTarget(user);
        setViewDetail(null);
        setViewError(null);
        setViewLoading(true);
        try {
            const detail = await fetchUserDetail(user.id);
            setViewDetail(detail);
        } catch (err: any) {
            const message = err?.message || 'Unable to load user details.';
            setViewError(message);
            pushToast({ title: 'Failed to Load User Details', description: message, variant: 'error' });
        } finally {
            setViewLoading(false);
        }
    };

    const closeViewModal = () => {
        setViewUserTarget(null);
        setViewDetail(null);
        setViewError(null);
        setViewLoading(false);
    };

    const openResetModal = (user: User) => {
        setResetTarget(user);
        resetForm.reset({ newPassword: '', confirmPassword: '' });
        resetForm.clearErrors();
    };

    const closeResetModal = () => {
        if (resetting) return;
        setResetTarget(null);
        resetForm.reset({ newPassword: '', confirmPassword: '' });
        resetForm.clearErrors();
    };

    const onResetPassword = resetForm.handleSubmit(async (vals) => {
        if (!resetTarget || resetting) return;
        setResetting(true);
        try {
            await resetUserPassword(resetTarget.id, {
                newPassword: vals.newPassword,
                confirmPassword: vals.confirmPassword,
            });
            pushToast({
                title: 'Password Updated Successfully',
                description: `Password reset for ${resetTarget.name} (${resetTarget.id}). Existing sessions invalidated.`,
                variant: 'success',
            });
            setResetTarget(null);
            resetForm.reset({ newPassword: '', confirmPassword: '' });
        } catch (err: any) {
            pushToast({
                title: 'Password Reset Failed',
                description: err?.message || 'Unable to reset password.',
                variant: 'error',
            });
        } finally {
            setResetting(false);
        }
    });

    const columns: ColumnDef<User>[] = [
        { accessorKey: 'id', header: 'ID' },
        {
            accessorKey: 'name',
            header: 'Name',
            cell: ({ row }) => (
                <div>
                    <span className="font-semibold block">{row.original.name}</span>
                    {row.original.username && (
                        <span className="text-[11px] text-ink-muted font-mono">@{row.original.username}</span>
                    )}
                </div>
            ),
        },
        {
            accessorKey: 'email',
            header: 'Email',
            cell: ({ row }) => (
                <div>
                    <span className="block">{row.original.email}</span>
                    {row.original.mobileNumber && (
                        <span className="text-[11px] text-ink-muted">{row.original.mobileNumber}</span>
                    )}
                </div>
            ),
        },
        { accessorKey: 'role', header: 'Role', cell: ({ row }) => <span className="uppercase text-xs font-mono">{row.original.role}</span> },
        {
            id: 'actions',
            header: 'Actions',
            cell: ({ row }) => {
                const target = row.original;
                const canResetTarget =
                    target.role === 'employee' ||
                    target.role === 'vendor' ||
                    (target.role !== 'super_admin' && currentActor?.role === 'org_admin');
                return (
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => {
                                e.stopPropagation();
                                void openViewModal(target);
                            }}
                        >
                            <Eye className="w-3.5 h-3.5" /> View
                        </Button>
                        {canResetTarget && (
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    openResetModal(target);
                                }}
                            >
                                <KeyRound className="w-3.5 h-3.5" /> Reset Password
                            </Button>
                        )}
                    </div>
                );
            },
        },
        {
            accessorKey: 'kycStatus',
            header: 'KYC',
            cell: ({ row }) => (
                <StatusBadge
                    status={row.original.kycStatus}
                    label={
                        row.original.kycStatus === 'verified'
                            ? 'Verified'
                            : row.original.kycStatus === 'rejected'
                              ? 'Rejected'
                              : 'Pending KYC'
                    }
                />
            ),
        },
        {
            accessorKey: 'status',
            header: 'Account',
            cell: ({ row }) => (
                <Button
                    size="sm"
                    variant="ghost"
                    onClick={async (e) => {
                        e.stopPropagation();
                        const prev = row.original.status;
                        const next = prev === 'active' ? 'inactive' : 'active';
                        try {
                            await updateUser(row.original.id, { status: next });
                            pushToast({
                                title: `User ${next === 'active' ? 'Activated' : 'Deactivated'}`,
                                variant: 'info',
                                undoLabel: 'Undo',
                                onUndo: () => void updateUser(row.original.id, { status: prev }),
                            });
                        } catch (err: any) {
                            pushToast({ title: 'Update Failed', description: err?.message || 'Unable to update user status.', variant: 'error' });
                        }
                    }}
                >
                    <StatusBadge status={row.original.status} />
                </Button>
            ),
        },
    ];

    return (
        <div>
            <PageHeader
                title="Users"
                breadcrumbs={['Org Admin', 'Users']}
                action={
                    <div className="flex gap-2">
                        <Button variant="secondary" onClick={() => setCsvOpen(true)}><Upload className="w-4 h-4" /> Bulk CSV</Button>
                        <Button
                            onClick={() => {
                                resetInviteForm();
                                setInviteOpen(true);
                            }}
                        >
                            <Plus className="w-4 h-4" /> Add User
                        </Button>
                    </div>
                }
            />

            <DataTable data={users} columns={columns} exportFilename="users.csv" searchPlaceholder="Search user, email, role…" />

            <Modal
                open={inviteOpen}
                onClose={() => {
                    setInviteOpen(false);
                    resetInviteForm();
                }}
                title="Add Organisation User"
            >
                <form onSubmit={onInvite} className="space-y-3" autoComplete="off">
                    <Select
                        label="Role"
                        value={selectedRole}
                        onChange={(e) => handleRoleChange(e.target.value as 'employee' | 'vendor')}
                    >
                        {inviteRoles.length > 0 ? (
                            inviteRoles.map((r) => (
                                <option key={r.role} value={r.role}>{r.label}</option>
                            ))
                        ) : (
                            <>
                                <option value="employee">Employee</option>
                                <option value="vendor">Vendor</option>
                            </>
                        )}
                    </Select>

                    <Input label="Full Name" {...form.register('name')} error={form.formState.errors.name?.message} />

                    {selectedRole === 'employee' ? (
                        <>
                            <div className="grid sm:grid-cols-2 gap-3">
                                <Input
                                    label="Employee ID"
                                    placeholder="e.g. E-109"
                                    {...form.register('employeeId')}
                                    error={form.formState.errors.employeeId?.message}
                                />
                                <Input
                                    label="Employee Username"
                                    placeholder="e.g. rahul.sharma"
                                    autoComplete="off"
                                    {...form.register('username')}
                                    error={form.formState.errors.username?.message}
                                />
                            </div>
                            <div className="grid sm:grid-cols-2 gap-3">
                                <Input
                                    label="Email Address"
                                    type="email"
                                    placeholder="employee@company.in"
                                    {...form.register('email')}
                                    error={form.formState.errors.email?.message}
                                />
                                <Input
                                    label="Mobile Number"
                                    type="tel"
                                    placeholder="+91 98765 43210"
                                    {...form.register('mobileNumber')}
                                    error={form.formState.errors.mobileNumber?.message}
                                />
                            </div>
                            <Input
                                label="Department"
                                placeholder="e.g. Sales, Operations, Engineering"
                                {...form.register('department')}
                                error={form.formState.errors.department?.message}
                            />
                            <div className="grid sm:grid-cols-2 gap-3">
                                <Input
                                    label="Initial Password"
                                    type="password"
                                    placeholder="Min 6 characters"
                                    autoComplete="new-password"
                                    {...form.register('password')}
                                    error={form.formState.errors.password?.message}
                                />
                                <Input
                                    label="Confirm Password"
                                    type="password"
                                    placeholder="Re-enter initial password"
                                    autoComplete="new-password"
                                    {...form.register('confirmPassword')}
                                    error={form.formState.errors.confirmPassword?.message}
                                />
                            </div>
                            <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle text-xs text-ink-secondary">
                                An individual Employee Wallet (unique Wallet ID, initial balance <strong>₹0</strong>, status <strong>Active</strong>) will be automatically created and linked to this Employee ID.
                            </div>
                        </>
                    ) : (
                        <>
                            <Input
                                label="Corporate Email"
                                type="email"
                                {...form.register('email')}
                                error={form.formState.errors.email?.message}
                            />
                            <Input
                                label="Department"
                                placeholder="e.g. Vendor Partner, Logistics"
                                {...form.register('department')}
                                error={form.formState.errors.department?.message}
                            />
                        </>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                        <Button
                            variant="secondary"
                            type="button"
                            onClick={() => {
                                setInviteOpen(false);
                                resetInviteForm();
                            }}
                        >
                            Cancel
                        </Button>
                        <Button type="submit" loading={form.formState.isSubmitting}>
                            {selectedRole === 'employee' ? 'Register Employee' : 'Add User'}
                        </Button>
                    </div>
                </form>
            </Modal>

            <Modal
                open={Boolean(viewUserTarget)}
                onClose={closeViewModal}
                title={viewUserTarget ? `User Details — ${viewUserTarget.name}` : 'User Details'}
                subtitle={viewUserTarget ? `Record ID: ${viewUserTarget.id}` : undefined}
                maxWidth="max-w-xl"
            >
                {viewLoading ? (
                    <div className="py-8 text-center text-sm text-ink-muted">Loading user details…</div>
                ) : viewError ? (
                    <div className="p-4 rounded-control bg-red-500/10 border border-red-500/30 text-xs text-red-600">
                        {viewError}
                    </div>
                ) : viewDetail ? (
                    <div className="space-y-4 text-xs">
                        {viewDetail.user.role === 'employee' ? (
                            <>
                                <div className="grid sm:grid-cols-2 gap-3">
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Employee ID</p>
                                        <p className="font-mono font-semibold text-sm mt-0.5">{viewDetail.user.id}</p>
                                    </div>
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Full Name</p>
                                        <p className="font-semibold text-sm mt-0.5">{viewDetail.user.name}</p>
                                    </div>
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Corporate Email</p>
                                        <p className="font-medium mt-0.5 break-all">{viewDetail.user.email}</p>
                                    </div>
                                    {viewDetail.user.mobileNumber && (
                                        <div className="p-3 rounded-control bg-surface-subtle">
                                            <p className="text-[11px] text-ink-muted">Mobile Number</p>
                                            <p className="font-medium mt-0.5">{viewDetail.user.mobileNumber}</p>
                                        </div>
                                    )}
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Role</p>
                                        <p className="font-semibold uppercase mt-0.5">{viewDetail.user.role}</p>
                                    </div>
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Department</p>
                                        <p className="font-medium mt-0.5">{viewDetail.user.department}</p>
                                    </div>
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Username</p>
                                        <p className="font-mono font-medium mt-0.5">
                                            {viewDetail.user.username ? `@${viewDetail.user.username}` : 'Not set'}
                                        </p>
                                    </div>
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Account Status</p>
                                        <div className="mt-1">
                                            <StatusBadge status={viewDetail.user.status} />
                                        </div>
                                    </div>
                                    <div className="p-3 rounded-control bg-surface-subtle sm:col-span-2">
                                        <p className="text-[11px] text-ink-muted">Account Creation Date</p>
                                        <p className="font-medium mt-0.5">
                                            {formatDateTimeIN(viewDetail.user.createdAt || viewDetail.user.lastActiveAt)}
                                        </p>
                                    </div>
                                </div>

                                <div className="p-4 rounded-control border border-line-subtle bg-surface-subtle space-y-3">
                                    <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                                        Employee Wallet Details
                                    </p>
                                    {viewDetail.wallet ? (
                                        <div className="grid sm:grid-cols-3 gap-3">
                                            <div>
                                                <p className="text-[11px] text-ink-muted">Wallet ID</p>
                                                <p className="font-mono font-semibold mt-0.5 break-all">{viewDetail.wallet.id}</p>
                                            </div>
                                            <div>
                                                <p className="text-[11px] text-ink-muted">Wallet Balance</p>
                                                <p className="text-sm font-bold tabular-nums mt-0.5">
                                                    {formatINR(
                                                        viewDetail.wallet.balancePaise !== undefined
                                                            ? viewDetail.wallet.balancePaise / 100
                                                            : viewDetail.wallet.balanceInr
                                                    )}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-[11px] text-ink-muted">Wallet Status</p>
                                                <div className="mt-1">
                                                    <StatusBadge
                                                        status={viewDetail.wallet.frozen ? 'suspended' : 'active'}
                                                        label={viewDetail.wallet.frozen ? 'Frozen' : 'Active'}
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="text-ink-muted">No employee wallet linked to this account.</p>
                                    )}
                                </div>
                            </>
                        ) : viewDetail.user.role === 'vendor' ? (
                            <div className="grid sm:grid-cols-2 gap-3">
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Vendor ID</p>
                                    <p className="font-mono font-semibold text-sm mt-0.5">
                                        {viewDetail.vendor?.id || viewDetail.user.vendorId || viewDetail.user.id}
                                    </p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Full Name / Vendor Name</p>
                                    <p className="font-semibold text-sm mt-0.5">
                                        {viewDetail.vendor?.name && viewDetail.vendor.name !== viewDetail.user.name
                                            ? `${viewDetail.user.name} (${viewDetail.vendor.name})`
                                            : viewDetail.user.name}
                                    </p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Email</p>
                                    <p className="font-medium mt-0.5 break-all">{viewDetail.user.email}</p>
                                </div>
                                {viewDetail.user.mobileNumber && (
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Contact Number</p>
                                        <p className="font-medium mt-0.5">{viewDetail.user.mobileNumber}</p>
                                    </div>
                                )}
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Role</p>
                                    <p className="font-semibold uppercase mt-0.5">{viewDetail.user.role}</p>
                                </div>
                                {viewDetail.user.department && (
                                    <div className="p-3 rounded-control bg-surface-subtle">
                                        <p className="text-[11px] text-ink-muted">Department / Vendor Category</p>
                                        <p className="font-medium mt-0.5">{viewDetail.user.department}</p>
                                    </div>
                                )}
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Account Status</p>
                                    <div className="mt-1">
                                        <StatusBadge status={viewDetail.user.status} />
                                    </div>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Account Creation Date</p>
                                    <p className="font-medium mt-0.5">
                                        {formatDateTimeIN(viewDetail.user.createdAt || viewDetail.user.lastActiveAt)}
                                    </p>
                                </div>
                            </div>
                        ) : (
                            <div className="grid sm:grid-cols-2 gap-3">
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">User ID</p>
                                    <p className="font-mono font-semibold text-sm mt-0.5">{viewDetail.user.id}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Full Name</p>
                                    <p className="font-semibold text-sm mt-0.5">{viewDetail.user.name}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Corporate Email</p>
                                    <p className="font-medium mt-0.5 break-all">{viewDetail.user.email}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Role</p>
                                    <p className="font-semibold uppercase mt-0.5">{viewDetail.user.role}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Department</p>
                                    <p className="font-medium mt-0.5">{viewDetail.user.department}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Account Status</p>
                                    <div className="mt-1">
                                        <StatusBadge status={viewDetail.user.status} />
                                    </div>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle sm:col-span-2">
                                    <p className="text-[11px] text-ink-muted">Account Creation Date</p>
                                    <p className="font-medium mt-0.5">
                                        {formatDateTimeIN(viewDetail.user.createdAt || viewDetail.user.lastActiveAt)}
                                    </p>
                                </div>
                            </div>
                        )}
                        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                            {viewDetail.user.role === 'vendor' && (viewDetail.vendor?.id || viewDetail.user.vendorId) && (
                                <Link
                                    to={`/finance/vendors/${viewDetail.vendor?.id || viewDetail.user.vendorId}`}
                                    onClick={closeViewModal}
                                >
                                    <Button variant="outline">Open in Vendors Master</Button>
                                </Link>
                            )}
                            <Button variant="secondary" onClick={closeViewModal}>Close</Button>
                        </div>
                    </div>
                ) : null}
            </Modal>

            <Modal
                open={Boolean(resetTarget)}
                onClose={closeResetModal}
                title="Reset User Password"
                subtitle="Replace credentials securely and invalidate active sessions."
                maxWidth="max-w-lg"
            >
                {resetTarget && (
                    <form onSubmit={onResetPassword} className="space-y-4" autoComplete="off">
                        <div className="grid sm:grid-cols-3 gap-2.5 p-3 rounded-control bg-surface-subtle border border-line-subtle text-xs">
                            <div>
                                <p className="text-[11px] text-ink-muted">User Name</p>
                                <p className="font-semibold mt-0.5 truncate">{resetTarget.name}</p>
                            </div>
                            <div>
                                <p className="text-[11px] text-ink-muted">User ID</p>
                                <p className="font-mono font-semibold mt-0.5">{resetTarget.id}</p>
                            </div>
                            <div>
                                <p className="text-[11px] text-ink-muted">Role</p>
                                <p className="font-semibold uppercase mt-0.5">{resetTarget.role}</p>
                            </div>
                        </div>

                        <Input
                            label="New Password"
                            type="password"
                            placeholder="Enter new password"
                            autoComplete="new-password"
                            {...resetForm.register('newPassword')}
                            error={resetForm.formState.errors.newPassword?.message}
                        />
                        <Input
                            label="Confirm New Password"
                            type="password"
                            placeholder="Re-enter new password"
                            autoComplete="new-password"
                            {...resetForm.register('confirmPassword')}
                            error={resetForm.formState.errors.confirmPassword?.message}
                        />

                        <div className="p-3 rounded-control bg-surface-subtle border border-line-subtle space-y-1 text-xs">
                            <p className="font-semibold text-ink-secondary mb-1">Password Requirements:</p>
                            {passwordChecks.map((rule) => (
                                <p
                                    key={rule.label}
                                    className={rule.ok ? 'text-emerald-600 font-medium' : 'text-ink-muted'}
                                >
                                    {rule.ok ? '✓' : '•'} {rule.label}
                                </p>
                            ))}
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={closeResetModal}
                                disabled={resetting}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" loading={resetting} disabled={resetting}>
                                Update Password
                            </Button>
                        </div>
                    </form>
                )}
            </Modal>

            <Modal open={csvOpen} onClose={() => setCsvOpen(false)} title="Bulk CSV User Import">
                <div className="space-y-3">
                    <p className="text-xs text-ink-muted">Paste CSV rows with columns: <code>name,email,role,department</code> (roles: <code>employee</code> or <code>vendor</code>)</p>
                    <textarea
                        rows={5}
                        value={csvText}
                        onChange={(e) => setCsvText(e.target.value)}
                        placeholder={'name,email,role,department\nFull Name,user@company.in,employee,Sales'}
                        className="w-full p-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs font-mono"
                    />
                    <div className="flex justify-end gap-2">
                        <Button variant="secondary" onClick={() => setCsvOpen(false)}>Cancel</Button>
                        <Button
                            onClick={async () => {
                                const parsed = parseCsvUsers(
                                    csvText,
                                    inviteRoles.map((r) => r.role),
                                    settings.defaultDepartment
                                );
                                try {
                                    const res = await bulkImportUsers({ orgId: activeOrgId, users: parsed });
                                    pushToast({ title: `Imported ${res.data.length} users`, variant: 'success' });
                                    setCsvText('');
                                    setCsvOpen(false);
                                } catch (e: any) {
                                    pushToast({ title: 'Import Failed', description: e?.message || 'Unable to import users.', variant: 'error' });
                                }
                            }}
                        >
                            Import Users
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export const PoliciesList: React.FC = () => {
    const navigate = useNavigate();
    const policies = useDbStore((s) => s.policies);
    const pushToast = useToastStore((s) => s.pushToast);
    const [togglingId, setTogglingId] = React.useState<string | null>(null);

    React.useEffect(() => {
        void fetchPolicies();
    }, []);

    const activeCount = React.useMemo(() => policies.filter((p) => p.status === 'active').length, [policies]);
    const suspendedCount = React.useMemo(() => policies.filter((p) => p.status === 'suspended').length, [policies]);

    const columns: ColumnDef<Policy>[] = [
        { accessorKey: 'name', header: 'Policy Name', cell: ({ row }) => <span className="font-semibold">{row.original.name}</span> },
        { accessorKey: 'budgetInr', header: 'Budget', cell: ({ row }) => <span className="tabular-nums font-semibold">{formatINR(row.original.budgetInr)}</span> },
        { accessorKey: 'spentInr', header: 'Spent', cell: ({ row }) => <span className="tabular-nums">{formatINR(row.original.spentInr)}</span> },
        { accessorKey: 'createdAt', header: 'Created Date & Time', cell: ({ row }) => <span className="text-xs whitespace-nowrap">{formatDateTimeIN(row.original.createdAt)}</span> },
        { accessorKey: 'createdByName', header: 'Created By' },
        {
            accessorKey: 'status',
            header: 'Status',
            cell: ({ row }) => <StatusBadge status={row.original.status} />,
        },
        {
            id: 'actions',
            header: 'Action',
            cell: ({ row }) => {
                const canSuspend = row.original.status === 'active' || row.original.status === 'suspended';
                if (!canSuspend) {
                    return (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/org/policies/${row.original.id}`);
                            }}
                        >
                            <Eye className="w-3.5 h-3.5" /> Review
                        </Button>
                    );
                }
                return (
                    <Button
                        size="sm"
                        variant={row.original.suspended ? 'secondary' : 'outline'}
                        loading={togglingId === row.original.id}
                        onClick={async (e) => {
                            e.stopPropagation();
                            setTogglingId(row.original.id);
                            const nextSuspended = !row.original.suspended;
                            try {
                                await suspendPolicy(row.original.id, nextSuspended);
                                pushToast({
                                    title: nextSuspended ? 'Policy Suspended' : 'Policy Restored',
                                    description: row.original.name,
                                    variant: 'info',
                                });
                            } catch (err: any) {
                                pushToast({
                                    title: 'Update Failed',
                                    description: err?.message || 'Unable to update policy.',
                                    variant: 'error',
                                });
                            } finally {
                                setTogglingId(null);
                            }
                        }}
                    >
                        {row.original.suspended ? 'Restore' : 'Suspend'}
                    </Button>
                );
            },
        },
    ];
    return (
        <div>
            <PageHeader
                title="Budget & Spend Policies"
                breadcrumbs={['Org Admin', 'Policies']}
                action={<Link to="/org/policies/new"><Button><Plus className="w-4 h-4" /> New Policy</Button></Link>}
            />
            <DataTable
                data={policies}
                columns={columns}
                filterTabs={[
                    { label: `All (${policies.length})`, predicate: () => true },
                    { label: `Active (${activeCount})`, predicate: (p) => p.status === 'active' },
                    { label: `Suspended (${suspendedCount})`, predicate: (p) => p.status === 'suspended' },
                ]}
                onRowClick={(p) => navigate(`/org/policies/${p.id}`)}
                exportFilename="policies.csv"
            />
        </div>
    );
};

export const PolicyBuilder: React.FC = () => {
    const navigate = useNavigate();
    const { users, referenceData, settings } = useDbStore();
    const { mccCatalog, locationOptions, policyValidityPresets, policyTriggerTypes } = referenceData;
    const { currentUserId, activeOrgId } = useAuthStore();
    const currentUser = users.find((u) => u.id === currentUserId);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        void fetchUsers();
        void fetchReferenceData();
    }, []);

    const [step, setStep] = React.useState(0);
    const [name, setName] = React.useState('');
    const [description, setDescription] = React.useState('');
    const [budgetInr, setBudgetInr] = React.useState(0);
    const [selectedUsers, setSelectedUsers] = React.useState<string[]>([]);
    const [selectedMccs, setSelectedMccs] = React.useState<string[]>([]);
    const [blockedMccs, setBlockedMccs] = React.useState<string[]>([]);
    const [mccMode, setMccMode] = React.useState<'allowlist' | 'blocklist'>('allowlist');
    const [mccSearch, setMccSearch] = React.useState('');
    const [perTransactionLimit, setPerTransactionLimit] = React.useState(0);
    const [dailyLimit, setDailyLimit] = React.useState(0);
    const [monthlyLimit, setMonthlyLimit] = React.useState(0);
    const [merchantAllowlist, setMerchantAllowlist] = React.useState('');
    const [selectedLocations, setSelectedLocations] = React.useState<string[]>([]);
    const [preset, setPreset] = React.useState<'7d' | '30d' | '90d' | 'custom'>(
        () => policyValidityPresets[1]?.id || policyValidityPresets[0]?.id || '30d'
    );
    const [customStart, setCustomStart] = React.useState(() => new Date().toISOString().slice(0, 10));
    const [customEnd, setCustomEnd] = React.useState(
        () => addDaysIso(settings.defaultAllocationValidityDays || 30).slice(0, 10)
    );
    const [triggerType, setTriggerType] = React.useState<'none' | 'milestone' | 'invoice' | 'goods_receipt'>(
        () => policyTriggerTypes[0]?.id || 'none'
    );
    const [requiresProof, setRequiresProof] = React.useState(true);
    const [saving, setSaving] = React.useState(false);
    const [errors, setErrors] = React.useState<{
        name?: string;
        description?: string;
        budgetInr?: string;
        selectedUsers?: string;
        selectedMccs?: string;
        selectedLocations?: string;
        preset?: string;
        customStart?: string;
        customEnd?: string;
        triggerType?: string;
    }>({});

    const employeeUsers = React.useMemo(() => users.filter((u) => u.role === 'employee'), [users]);
    const filteredMccs = React.useMemo(() => {
        const q = mccSearch.trim().toLowerCase();
        return mccCatalog
            .filter((m) => m.status === 'active')
            .filter((m) => !q || m.code.includes(q) || m.label.toLowerCase().includes(q) || m.category.toLowerCase().includes(q));
    }, [mccCatalog, mccSearch]);
    const clearFieldError = (field: keyof typeof errors) => {
        setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    };

    const getStepErrors = (stepIdx: number): typeof errors => {
        const nextErrors: typeof errors = {};
        if (stepIdx === 0) {
            if (!name.trim()) nextErrors.name = 'Policy name is required.';
            if (!description.trim()) nextErrors.description = 'Description is required.';
            if (!Number.isFinite(budgetInr) || budgetInr <= 0) {
                nextErrors.budgetInr = 'Budget cap must be greater than ₹0.';
            }
            if (selectedUsers.length === 0) {
                nextErrors.selectedUsers =
                    employeeUsers.length === 0
                        ? 'Add at least one employee before creating a policy.'
                        : 'Select at least one authorised employee.';
            }
        } else if (stepIdx === 1) {
            if (mccMode === 'allowlist' && selectedMccs.length === 0) {
                nextErrors.selectedMccs = 'Select at least one allowed merchant category (MCC).';
            }
            if (selectedLocations.length === 0) {
                nextErrors.selectedLocations = 'Select at least one allowed location.';
            }
        } else if (stepIdx === 2) {
            if (!preset) nextErrors.preset = 'Select a validity window preset.';
            if (preset === 'custom') {
                const startMs = customStart ? new Date(customStart).getTime() : Number.NaN;
                const endMs = customEnd ? new Date(customEnd).getTime() : Number.NaN;
                if (!customStart || Number.isNaN(startMs)) {
                    nextErrors.customStart = 'Valid start date is required.';
                }
                if (!customEnd || Number.isNaN(endMs)) {
                    nextErrors.customEnd = 'Valid end date is required.';
                } else if (!Number.isNaN(startMs) && endMs <= startMs) {
                    nextErrors.customEnd = 'End date must be after start date.';
                }
            }
        } else if (stepIdx === 3) {
            if (!triggerType) nextErrors.triggerType = 'Select a release trigger condition.';
        }
        return nextErrors;
    };

    const validateUpToStep = (targetStep: number): boolean => {
        for (let s = 0; s < targetStep; s++) {
            const stepErrs = getStepErrors(s);
            const firstMsg = Object.values(stepErrs).find(Boolean);
            if (firstMsg) {
                setErrors(stepErrs);
                setStep(s);
                pushToast({ title: `Complete Step ${s + 1} First`, description: firstMsg, variant: 'error' });
                return false;
            }
        }
        return true;
    };

    const handleStepClick = (targetStep: number) => {
        if (targetStep <= step) {
            setErrors({});
            setStep(targetStep);
            return;
        }
        if (validateUpToStep(targetStep)) {
            setErrors({});
            setStep(targetStep);
        }
    };

    const handleNextStep = () => {
        const stepErrs = getStepErrors(step);
        const firstMsg = Object.values(stepErrs).find(Boolean);
        if (firstMsg) {
            setErrors(stepErrs);
            pushToast({ title: `Complete Step ${step + 1}`, description: firstMsg, variant: 'error' });
            return;
        }
        setErrors({});
        setStep(step + 1);
    };

    const selectedPresetObj = policyValidityPresets.find((p) => p.id === preset);
    const presetDays = selectedPresetObj?.days ?? settings.defaultAllocationValidityDays ?? 30;
    const parseLocalDate = (value: string, endOfDay: boolean): Date | null => {
        const [year, month, day] = value.split('-').map(Number);
        if (!year || !month || !day) return null;
        return endOfDay
            ? new Date(year, month - 1, day, 23, 59, 59, 999)
            : new Date(year, month - 1, day, 0, 0, 0, 0);
    };
    const parsedCustomStart = customStart ? parseLocalDate(customStart, false) : null;
    const parsedCustomEnd = customEnd ? parseLocalDate(customEnd, true) : null;
    const startDateIso =
        preset === 'custom'
            ? parsedCustomStart && !Number.isNaN(parsedCustomStart.getTime())
                ? parsedCustomStart.toISOString()
                : new Date().toISOString()
            : new Date().toISOString();
    const endDateIso =
        preset === 'custom'
            ? parsedCustomEnd && !Number.isNaN(parsedCustomEnd.getTime())
                ? parsedCustomEnd.toISOString()
                : addDaysIso(presetDays)
            : addDaysIso(presetDays);
    const rules: PolicyRules = {
        who: { userIds: selectedUsers, vendorIds: [], requireKyc: true },
        where: {
            allowedMccs: selectedMccs,
            blockedMccs,
            mccMode,
            merchantAllowlist: merchantAllowlist.split(',').map((s) => s.trim()).filter(Boolean),
            allowedLocations: selectedLocations,
        },
        when: {
            startDate: startDateIso,
            endDate: endDateIso,
            preset,
        },
        trigger: { type: triggerType, requiresProof },
        limits: {
            ...(perTransactionLimit > 0 ? { perTransactionInr: perTransactionLimit } : {}),
            ...(dailyLimit > 0 ? { dailyInr: dailyLimit } : {}),
            ...(monthlyLimit > 0 ? { monthlyInr: monthlyLimit } : {}),
        },
        onExpiry: 'refund_to_treasury',
    };
    const liveHash = computeRulesHash(rules, budgetInr);
    const previewPolicy: Policy = {
        id: 'preview',
        orgId: activeOrgId,
        name: name || 'Untitled Policy',
        description,
        budgetInr,
        spentInr: 0,
        status: 'active',
        suspended: false,
        suspendedAt: null,
        rules,
        rulesHash: liveHash,
        version: 1,
        versions: [],
        createdBy: currentUser?.id || '',
        createdByName: currentUser?.name || '',
        approvalHistory: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };

    const handleSubmit = async () => {
        if (!validateUpToStep(4)) return;
        setSaving(true);
        try {
            const res = await createPolicy({
                orgId: activeOrgId,
                name: name.trim(),
                description: description.trim(),
                budgetInr,
                rules,
            });
            pushToast({
                title: 'Policy Created',
                description: `It is active and can fund allocations immediately (hash ${res.data.rulesHash.slice(0, 14)}…).`,
                variant: 'success',
            });
            navigate(`/org/policies/${res.data.id}`);
        } catch (e: any) {
            pushToast({ title: 'Failed to Save Policy', description: e?.message || 'Unexpected error', variant: 'error' });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div>
            <PageHeader
                title="Rule Engine"
                breadcrumbs={['Org Admin', 'Policies', 'New']}
                backTo="/org/policies"
                backLabel="Back to Policies"
            />

            <div className="mb-6">
                <Stepper steps={['WHO & Basics', 'WHERE (MCC/Geo)', 'WHEN & Expiry', 'TRIGGER & Review']} currentStep={step} onStepClick={handleStepClick} fullWidth />
            </div>

            <Card className="w-full p-6 space-y-5">
                    {step === 0 && (
                        <>
                            <div className="grid md:grid-cols-2 gap-4">
                                <Input
                                    label="Policy Name *"
                                    value={name}
                                    onChange={(e) => {
                                        setName(e.target.value);
                                        clearFieldError('name');
                                    }}
                                    error={errors.name}
                                    placeholder="e.g. Q1 Field Sales Travel Policy"
                                />
                                <Input
                                    label="Budget Cap (₹ Test Money) *"
                                    type="number"
                                    value={budgetInr || ''}
                                    onChange={(e) => {
                                        setBudgetInr(Number(e.target.value));
                                        clearFieldError('budgetInr');
                                    }}
                                    error={errors.budgetInr}
                                    placeholder="e.g. 20000"
                                />
                            </div>
                            <Input
                                label="Description *"
                                value={description}
                                onChange={(e) => {
                                    setDescription(e.target.value);
                                    clearFieldError('description');
                                }}
                                error={errors.description}
                                placeholder="Describe permitted usage and controls"
                            />
                            <div>
                                <p className="text-xs font-medium text-ink-secondary mb-2">WHO: Authorised Employees *</p>
                                <div className="flex flex-wrap gap-2">
                                    {employeeUsers.map((u) => {
                                        const checked = selectedUsers.includes(u.id);
                                        return (
                                            <button
                                                key={u.id}
                                                type="button"
                                                onClick={() => {
                                                    setSelectedUsers(checked ? selectedUsers.filter((x) => x !== u.id) : [...selectedUsers, u.id]);
                                                    clearFieldError('selectedUsers');
                                                }}
                                                className={`px-3 py-1.5 rounded-control text-xs font-semibold border ${checked ? 'bg-brand-gradient text-white border-transparent' : errors.selectedUsers ? 'border-red-500' : 'border-line-strong'
                                                    }`}
                                            >
                                                {u.name}
                                            </button>
                                        );
                                    })}
                                </div>
                                {errors.selectedUsers && <p className="text-xs text-red-500 mt-1.5">{errors.selectedUsers}</p>}
                            </div>
                        </>
                    )}

                    {step === 1 && (
                        <>
                            <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <p className="text-xs font-medium text-ink-secondary">WHERE: Merchant Category (MCC) rules</p>
                                        <p className="text-[11px] text-ink-muted mt-0.5">
                                            {mccMode === 'allowlist'
                                                ? 'Only the selected MCCs are permitted.'
                                                : 'Selected MCCs are restricted; other verified MCCs may pass.'}
                                        </p>
                                    </div>
                                    <div className="inline-flex rounded-control border border-line-strong overflow-hidden text-xs font-semibold">
                                        {(['allowlist', 'blocklist'] as const).map((mode) => (
                                            <button
                                                key={mode}
                                                type="button"
                                                onClick={() => setMccMode(mode)}
                                                className={`px-3 py-1.5 ${mccMode === mode ? 'bg-brand-gradient text-white' : 'bg-surface text-ink-secondary hover:bg-hover'}`}
                                            >
                                                {mode === 'allowlist' ? 'Allow-list' : 'Block-list'}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <Input
                                    value={mccSearch}
                                    onChange={(e) => setMccSearch(e.target.value)}
                                    placeholder="Search MCC by code, category or description…"
                                />
                                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
                                    {filteredMccs.slice(0, 120).map((m) => {
                                        const active =
                                            mccMode === 'allowlist' ? selectedMccs.includes(m.code) : blockedMccs.includes(m.code);
                                        const inOtherList =
                                            mccMode === 'allowlist' ? blockedMccs.includes(m.code) : selectedMccs.includes(m.code);
                                        return (
                                            <button
                                                key={m.code}
                                                type="button"
                                                onClick={() => {
                                                    if (mccMode === 'allowlist') {
                                                        setSelectedMccs(active ? selectedMccs.filter((c) => c !== m.code) : [...selectedMccs, m.code]);
                                                        clearFieldError('selectedMccs');
                                                    } else {
                                                        setBlockedMccs(active ? blockedMccs.filter((c) => c !== m.code) : [...blockedMccs, m.code]);
                                                    }
                                                }}
                                                className={`p-3 text-left rounded-control border text-xs ${
                                                    active
                                                        ? mccMode === 'allowlist'
                                                            ? 'border-brand-blue bg-brand-blue/10 font-semibold'
                                                            : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] font-semibold'
                                                        : errors.selectedMccs
                                                          ? 'border-red-500'
                                                          : 'border-line-subtle'
                                                }`}
                                            >
                                                <span className="font-mono">{m.code}</span> — {m.label}
                                                <span className="mt-1 block text-[10px] text-ink-muted">{m.category}</span>
                                                {inOtherList && (
                                                    <span className="mt-1 block text-[10px] font-semibold text-[var(--status-warning-text)]">
                                                        Also in {mccMode === 'allowlist' ? 'block-list' : 'allow-list'}
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                                <div className="flex flex-wrap gap-3 text-[11px] text-ink-muted">
                                    <span>Allowed: <strong className="text-ink-primary">{selectedMccs.length}</strong></span>
                                    <span>Restricted: <strong className="text-ink-primary">{blockedMccs.length}</strong></span>
                                    <span>
                                        Showing {Math.min(120, filteredMccs.length)} of {filteredMccs.length} active MCCs
                                    </span>
                                </div>
                                {errors.selectedMccs && <p className="text-xs text-red-500 mt-1.5">{errors.selectedMccs}</p>}
                            </div>
                            <div className="grid md:grid-cols-2 gap-5 items-start">
                                <div>
                                    <p className="text-xs font-medium text-ink-secondary mb-2">Allowed Locations *</p>
                                    <div className="flex flex-wrap gap-2">
                                        {locationOptions.map((loc) => {
                                            const active = selectedLocations.includes(loc);
                                            return (
                                                <button
                                                    key={loc}
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedLocations(active ? selectedLocations.filter((l) => l !== loc) : [...selectedLocations, loc]);
                                                        clearFieldError('selectedLocations');
                                                    }}
                                                    className={`px-3 py-1 rounded-full text-xs border ${active ? 'bg-brand-gradient text-white border-transparent' : errors.selectedLocations ? 'border-red-500' : 'border-line-strong'
                                                        }`}
                                                >
                                                    {loc}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    {errors.selectedLocations && <p className="text-xs text-red-500 mt-1.5">{errors.selectedLocations}</p>}
                                </div>
                                <Input
                                    label="Merchant Allowlist (optional, comma-separated)"
                                    value={merchantAllowlist}
                                    onChange={(e) => setMerchantAllowlist(e.target.value)}
                                    placeholder="e.g. IndiGo, Taj, Uber"
                                />
                            </div>
                        </>
                    )}

                    {step === 2 && (
                        <>
                            <Select
                                label="WHEN: Validity Window Preset *"
                                value={preset}
                                onChange={(e) => {
                                    setPreset(e.target.value as any);
                                    clearFieldError('preset');
                                    clearFieldError('customStart');
                                    clearFieldError('customEnd');
                                }}
                                error={errors.preset}
                            >
                                {policyValidityPresets.map((p) => (
                                    <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                            </Select>
                            {preset === 'custom' && (
                                <div className="grid sm:grid-cols-2 gap-3">
                                    <Input
                                        label="Start Date *"
                                        type="date"
                                        value={customStart}
                                        onChange={(e) => {
                                            setCustomStart(e.target.value);
                                            clearFieldError('customStart');
                                            clearFieldError('customEnd');
                                        }}
                                        error={errors.customStart}
                                    />
                                    <Input
                                        label="End Date *"
                                        type="date"
                                        value={customEnd}
                                        onChange={(e) => {
                                            setCustomEnd(e.target.value);
                                            clearFieldError('customEnd');
                                        }}
                                        error={errors.customEnd}
                                    />
                                </div>
                            )}
                            <div className="p-3.5 rounded-control bg-surface-subtle text-xs">
                                <strong>onExpiry Rule:</strong> <code>refund_to_treasury</code> — Unspent e₹ automatically sweeps back to Master Treasury at window end.
                            </div>
                            <div>
                                <p className="mb-2 text-xs font-medium text-ink-secondary">Spending Limits (optional, ₹)</p>
                                <div className="grid sm:grid-cols-3 gap-3">
                                    <Input
                                        label="Per Transaction"
                                        type="number"
                                        value={perTransactionLimit || ''}
                                        onChange={(e) => setPerTransactionLimit(Number(e.target.value))}
                                        placeholder="No limit"
                                    />
                                    <Input
                                        label="Daily"
                                        type="number"
                                        value={dailyLimit || ''}
                                        onChange={(e) => setDailyLimit(Number(e.target.value))}
                                        placeholder="No limit"
                                    />
                                    <Input
                                        label="Monthly"
                                        type="number"
                                        value={monthlyLimit || ''}
                                        onChange={(e) => setMonthlyLimit(Number(e.target.value))}
                                        placeholder="No limit"
                                    />
                                </div>
                            </div>
                        </>
                    )}

                    {step === 3 && (
                        <>
                            <Select
                                label="TRIGGER: Release Condition *"
                                value={triggerType}
                                onChange={(e) => {
                                    setTriggerType(e.target.value as any);
                                    clearFieldError('triggerType');
                                }}
                                error={errors.triggerType}
                            >
                                {policyTriggerTypes.map((t) => (
                                    <option key={t.id} value={t.id}>{t.label}</option>
                                ))}
                            </Select>
                            <label className="flex items-center gap-2 text-sm">
                                <input type="checkbox" checked={requiresProof} onChange={(e) => setRequiresProof(e.target.checked)} />
                                Require receipt / proof upload post-settlement
                            </label>
                            <div className="p-3.5 rounded-control bg-[var(--status-info-bg)] text-[var(--status-info-text)] text-xs">
                                <strong>Plain-English Summary:</strong> {policyToPlainEnglish(previewPolicy)}
                            </div>
                        </>
                    )}

                    <div className="flex justify-between pt-4 border-t border-line-subtle">
                        <Button
                            variant="secondary"
                            disabled={step === 0}
                            onClick={() => {
                                setErrors({});
                                setStep(step - 1);
                            }}
                        >
                            Previous
                        </Button>
                        {step < 3 ? (
                            <Button onClick={handleNextStep}>Next Step</Button>
                        ) : (
                            <Button loading={saving} onClick={() => handleSubmit()}>Create Policy</Button>
                        )}
                    </div>
            </Card>
        </div>
    );
};

export const PolicyDetail: React.FC = () => {
    const { id } = useParams();
    const { policies, users, vendors, referenceData } = useDbStore();
    const policy = policies.find((p) => p.id === id);
    const [toggling, setToggling] = React.useState(false);
    const pushToast = useToastStore((s) => s.pushToast);

    React.useEffect(() => {
        if (id) void fetchPolicyById(id);
        void fetchUsers();
        void fetchReferenceData();
        void fetchVendors();
    }, [id]);

    if (!policy) {
        return <EmptyState title="Policy Not Found" description="No policy matches this ID in the database." />;
    }

    const { mccCatalog, policyValidityPresets, policyTriggerTypes } = referenceData;
    const authorisedEmployees = policy.rules.who.userIds.map((uid) => ({
        id: uid,
        user: users.find((u) => u.id === uid),
    }));
    const authorisedVendors = (policy.rules.who.vendorIds || []).map((vid) => ({
        id: vid,
        vendor: vendors.find((v) => v.id === vid),
    }));
    const allowedMccs = policy.rules.where.allowedMccs.map((code) => ({
        code,
        label: mccCatalog.find((m) => m.code === code)?.label,
    }));
    const blockedMccs = (policy.rules.where.blockedMccs || []).map((code) => ({
        code,
        label: mccCatalog.find((m) => m.code === code)?.label,
    }));
    const policyLimits = policy.rules.limits || {};
    const validityPresetLabel =
        policyValidityPresets.find((p) => p.id === policy.rules.when.preset)?.label || policy.rules.when.preset;
    const triggerTypeLabel =
        policyTriggerTypes.find((t) => t.id === policy.rules.trigger.type)?.label || policy.rules.trigger.type;
    const remainingBudgetInr = Math.max(0, policy.budgetInr - policy.spentInr);

    const handleToggleSuspend = async () => {
        setToggling(true);
        const nextSuspended = !policy.suspended;
        try {
            await suspendPolicy(policy.id, nextSuspended);
            pushToast({
                title: nextSuspended ? 'Policy Suspended' : 'Policy Restored',
                description: policy.name,
                variant: 'info',
            });
        } catch (e: any) {
            pushToast({ title: 'Update Failed', description: e?.message || 'Unable to update policy.', variant: 'error' });
        } finally {
            setToggling(false);
        }
    };

    return (
        <div>
            <PageHeader
                title={policy.name}
                subtitle={`Created by ${policy.createdByName} on ${formatDateTimeIN(policy.createdAt)} • Budget ${formatINR(policy.budgetInr)}`}
                breadcrumbs={['Policies', policy.id]}
                backTo="/org/policies"
                action={
                    <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={policy.status} />
                        {(policy.status === 'active' || policy.status === 'suspended') && (
                            <Button
                                size="sm"
                                variant={policy.suspended ? 'primary' : 'outline'}
                                loading={toggling}
                                onClick={handleToggleSuspend}
                            >
                                {policy.suspended ? 'Restore Policy' : 'Suspend Policy'}
                            </Button>
                        )}
                    </div>
                }
            />
            <div className="grid lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-5">
                    <Card className="p-5 space-y-5">
                        <div>
                            <h3 className="text-sm font-bold">Full Policy Details</h3>
                            <p className="text-xs text-ink-muted mt-0.5">
                                Complete terms, assignees, and controls configured in the Rule Engine.
                            </p>
                        </div>

                        {/* 1. Basics & WHO */}
                        <div className="space-y-3 pt-3 border-t border-line-subtle">
                            <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">1. WHO &amp; Basics</p>
                            <div className="grid sm:grid-cols-3 gap-3">
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Budget Cap</p>
                                    <p className="text-sm font-bold tabular-nums mt-0.5">{formatINR(policy.budgetInr)}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Spent</p>
                                    <p className="text-sm font-bold tabular-nums mt-0.5">{formatINR(policy.spentInr)}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Remaining</p>
                                    <p className="text-sm font-bold tabular-nums mt-0.5">{formatINR(remainingBudgetInr)}</p>
                                </div>
                            </div>
                            <div className="text-xs space-y-1">
                                <p className="font-semibold text-ink-secondary">Description</p>
                                <p className="p-3 rounded-control bg-surface-subtle text-ink-primary leading-relaxed">
                                    {policy.description || '—'}
                                </p>
                            </div>
                            <div className="text-xs space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="font-semibold text-ink-secondary">
                                        Created For (Authorised Employees — {authorisedEmployees.length})
                                    </p>
                                    <span className="text-[11px] text-ink-muted">
                                        KYC Requirement:{' '}
                                        <strong className="text-ink-primary">
                                            {policy.rules.who.requireKyc ? 'Mandatory (KYC Verified)' : 'Optional'}
                                        </strong>
                                    </span>
                                </div>
                                {authorisedEmployees.length === 0 ? (
                                    <p className="text-ink-muted">No employees assigned.</p>
                                ) : (
                                    <div className="grid sm:grid-cols-2 gap-2">
                                        {authorisedEmployees.map(({ id: uid, user }) => (
                                            <div key={uid} className="p-2.5 rounded-control border border-line-subtle bg-surface-subtle flex items-center justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="font-semibold text-ink-primary truncate">
                                                        {user ? user.name : uid}
                                                    </p>
                                                    <p className="text-[11px] text-ink-muted truncate">
                                                        {user ? `${user.id} • ${user.department} • ${user.email}` : `ID: ${uid}`}
                                                    </p>
                                                </div>
                                                {user && (
                                                    <StatusBadge
                                                        status={user.kycStatus}
                                                        label={
                                                            user.kycStatus === 'verified'
                                                                ? 'KYC Verified'
                                                                : user.kycStatus === 'rejected'
                                                                  ? 'KYC Rejected'
                                                                  : 'KYC Pending'
                                                        }
                                                    />
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                            {authorisedVendors.length > 0 && (
                                <div className="text-xs space-y-2">
                                    <p className="font-semibold text-ink-secondary">
                                        Authorised Vendors ({authorisedVendors.length})
                                    </p>
                                    <div className="flex flex-wrap gap-2">
                                        {authorisedVendors.map(({ id: vid, vendor }) => (
                                            <span key={vid} className="px-2.5 py-1 rounded-control bg-surface-subtle border border-line-subtle font-medium">
                                                {vendor ? `${vendor.name} (${vendor.id})` : vid}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* 2. WHERE */}
                        <div className="space-y-3 pt-3 border-t border-line-subtle text-xs">
                            <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">2. WHERE (MCC &amp; Geofence)</p>
                            <div className="space-y-1.5">
                                <p className="font-semibold text-ink-secondary">
                                    Allowed Merchant Categories (MCC) • mode: {policy.rules.where.mccMode || 'allowlist'}
                                </p>
                                {allowedMccs.length === 0 ? (
                                    <p className="text-ink-muted">No MCC allow-list configured.</p>
                                ) : (
                                    <div className="grid sm:grid-cols-2 gap-2">
                                        {allowedMccs.map(({ code, label }) => (
                                            <div key={code} className="p-2.5 rounded-control bg-surface-subtle border border-line-subtle">
                                                <span className="font-mono font-semibold text-ink-primary">{code}</span>
                                                {label && <span className="text-ink-secondary"> — {label}</span>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <div className="space-y-1.5">
                                <p className="font-semibold text-ink-secondary">Restricted Merchant Categories (MCC)</p>
                                {blockedMccs.length === 0 ? (
                                    <p className="text-ink-muted">No MCC block-list configured.</p>
                                ) : (
                                    <div className="grid sm:grid-cols-2 gap-2">
                                        {blockedMccs.map(({ code, label }) => (
                                            <div key={code} className="p-2.5 rounded-control border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]">
                                                <span className="font-mono font-semibold text-ink-primary">{code}</span>
                                                {label && <span className="text-ink-secondary"> — {label}</span>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                            {(policyLimits.perTransactionInr || policyLimits.dailyInr || policyLimits.monthlyInr) && (
                                <div className="flex flex-wrap gap-2">
                                    {policyLimits.perTransactionInr ? (
                                        <span className="rounded-full border border-line-subtle bg-surface-subtle px-2.5 py-1 font-medium">
                                            Per txn: {formatINR(policyLimits.perTransactionInr)}
                                        </span>
                                    ) : null}
                                    {policyLimits.dailyInr ? (
                                        <span className="rounded-full border border-line-subtle bg-surface-subtle px-2.5 py-1 font-medium">
                                            Daily: {formatINR(policyLimits.dailyInr)}
                                        </span>
                                    ) : null}
                                    {policyLimits.monthlyInr ? (
                                        <span className="rounded-full border border-line-subtle bg-surface-subtle px-2.5 py-1 font-medium">
                                            Monthly: {formatINR(policyLimits.monthlyInr)}
                                        </span>
                                    ) : null}
                                </div>
                            )}
                            <div className="grid sm:grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                    <p className="font-semibold text-ink-secondary">Allowed Locations</p>
                                    {policy.rules.where.allowedLocations.length === 0 ? (
                                        <p className="text-ink-muted">None specified</p>
                                    ) : (
                                        <div className="flex flex-wrap gap-1.5">
                                            {policy.rules.where.allowedLocations.map((loc) => (
                                                <span key={loc} className="px-2.5 py-1 rounded-full bg-surface-subtle border border-line-subtle font-medium">
                                                    {loc}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <div className="space-y-1.5">
                                    <p className="font-semibold text-ink-secondary">Merchant Allowlist</p>
                                    {policy.rules.where.merchantAllowlist.length === 0 ? (
                                        <p className="text-ink-muted">Any merchant matching allowed MCCs &amp; locations</p>
                                    ) : (
                                        <div className="flex flex-wrap gap-1.5">
                                            {policy.rules.where.merchantAllowlist.map((m) => (
                                                <span key={m} className="px-2.5 py-1 rounded-control bg-surface-subtle border border-line-subtle font-medium">
                                                    {m}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* 3. WHEN & Expiry */}
                        <div className="space-y-3 pt-3 border-t border-line-subtle text-xs">
                            <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">3. WHEN &amp; Expiry</p>
                            <div className="grid sm:grid-cols-3 gap-3">
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Validity Preset</p>
                                    <p className="font-semibold mt-0.5">{validityPresetLabel}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Start Date</p>
                                    <p className="font-semibold mt-0.5">{formatDateIN(policy.rules.when.startDate)}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">End Date</p>
                                    <p className="font-semibold mt-0.5">{formatDateIN(policy.rules.when.endDate)}</p>
                                </div>
                            </div>
                            <div className="p-3 rounded-control bg-surface-subtle">
                                <strong>onExpiry Rule:</strong> <code>{policy.rules.onExpiry}</code> — Unspent e₹ automatically sweeps back to Master Treasury at window end.
                            </div>
                        </div>

                        {/* 4. TRIGGER & Controls */}
                        <div className="space-y-3 pt-3 border-t border-line-subtle text-xs">
                            <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">4. TRIGGER &amp; Agreed Controls</p>
                            <div className="grid sm:grid-cols-2 gap-3">
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Release Condition (TRIGGER)</p>
                                    <p className="font-semibold mt-0.5">{triggerTypeLabel}</p>
                                </div>
                                <div className="p-3 rounded-control bg-surface-subtle">
                                    <p className="text-[11px] text-ink-muted">Receipt / Proof Upload Post-Settlement</p>
                                    <p className="font-semibold mt-0.5">
                                        {policy.rules.trigger.requiresProof ? 'Required' : 'Not required'}
                                    </p>
                                </div>
                            </div>
                        </div>
                    </Card>

                    <Card className="p-5">
                        <h3 className="text-sm font-bold mb-4">Version History &amp; Diff</h3>
                        {policy.versions.map((v) => (
                            <div key={v.version} className="p-3 rounded-control bg-surface-subtle text-xs space-y-1">
                                <div className="flex justify-between font-semibold">
                                    <span>Version v{v.version} • {formatINR(v.budgetInr)}</span>
                                    <span className="font-mono text-ink-muted">{v.rulesHash.slice(0, 14)}…</span>
                                </div>
                                <p className="text-ink-secondary">{v.summary}</p>
                                <p className="text-ink-muted">By {v.changedBy} on {formatDateTimeIN(v.changedAt)}</p>
                            </div>
                        ))}
                    </Card>
                </div>

                <div className="lg:col-span-5 space-y-5">
                    <Card className="p-5 space-y-3 text-sm">
                        <h3 className="text-sm font-bold">Policy Tracking</h3>
                        <div className="space-y-2.5 text-xs">
                            <div className="flex justify-between gap-3 py-1.5 border-b border-line-subtle">
                                <span className="text-ink-muted">Created Date &amp; Time</span>
                                <span className="font-semibold text-right">{formatDateTimeIN(policy.createdAt)}</span>
                            </div>
                            <div className="flex justify-between gap-3 py-1.5 border-b border-line-subtle">
                                <span className="text-ink-muted">Created By</span>
                                <span className="font-semibold text-right">{policy.createdByName}</span>
                            </div>
                            <div className="flex justify-between gap-3 py-1.5 border-b border-line-subtle">
                                <span className="text-ink-muted">Approval Status</span>
                                <StatusBadge status={policy.status} />
                            </div>
                            <div className="flex justify-between gap-3 py-1.5 border-b border-line-subtle">
                                <span className="text-ink-muted">Suspended</span>
                                <span>
                                    {policy.suspended ? (
                                        <StatusBadge status="suspended" label="Yes • Suspended" />
                                    ) : (
                                        <StatusBadge status="draft" label="No" />
                                    )}
                                </span>
                            </div>
                            {policy.suspended && policy.suspendedAt && (
                                <div className="flex justify-between gap-3 py-1.5 border-b border-line-subtle">
                                    <span className="text-ink-muted">Suspended At</span>
                                    <span className="font-semibold text-right">{formatDateTimeIN(policy.suspendedAt)}</span>
                                </div>
                            )}
                            <div className="flex justify-between gap-3 py-1.5">
                                <span className="text-ink-muted">Last Updated</span>
                                <span className="font-semibold text-right">{formatDateTimeIN(policy.updatedAt)}</span>
                            </div>
                        </div>
                    </Card>

                </div>
            </div>
        </div>
    );
};
