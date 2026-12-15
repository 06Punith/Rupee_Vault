import { createBrowserRouter, Navigate } from 'react-router-dom';
import { AppShell, RoleGuard } from '@/components/layout/AppShell';
import { getRoleDefaultHome } from '@/routes/routeConfig';
import { useAuthStore, useDbStore } from '@/store';
import { LandingPage } from '@/pages/public/LandingPage';
import {
    CustomersPage,
    ErpSyncPage,
    FaqPage,
    PricingPage,
    RulesPage,
    WorkflowsPage,
} from '@/pages/public/MarketingPages';
import { ForgotPasswordPage, ForbiddenPage, LoginPage, NotFoundPage, SignupPage, SuperAdminLoginPage } from '@/pages/public/AuthPages';
import {
    OrgDashboard,
    PoliciesList,
    PolicyBuilder,
    PolicyDetail,
    UsersManagement,
} from '@/pages/org-admin/OrgAdminPages';
import {
    AllocationDetail,
    AllocationsPage,
    CompanyBillsPage,
    EscrowDetail,
    EscrowsPage,
    ExpenseReportsPage,
    FinanceDashboard,
    TreasuryWallets,
    VendorDetail,
    VendorsList,
} from '@/pages/finance/FinancePages';
import { MccManagementPage } from '@/pages/finance/MccManagementPage';
import { RefundMonitoringPage } from '@/pages/finance/RefundMonitoringPage';
import {
    GstReportsPage,
    LedgerTrialBalance,
    ReconciliationPage,
    ReportsHubPage,
    TransactionsDayBook,
} from '@/pages/finance/FinanceAccountingPages';
import {
    EmployeeDashboard,
    EmployeeProofs,
    EmployeeTransactions,
    EmployeeWallet,
    PayWithRules,
} from '@/pages/employee/EmployeePages';
import {
    DisputeCentre,
    SubmitMilestoneInvoice,
    VendorDashboard,
    VendorEscrows,
    VendorPayments,
    VendorProfileKyc,
} from '@/pages/vendor/VendorPages';
import {
    BillingInvoices,
    OrganisationDetail,
    OrganisationsList,
    PlansManagement,
    PlatformAuditLog,
    PlatformDashboard,
    PlatformTicketTracking,
} from '@/pages/super-admin/SuperAdminPages';
import {
    AuditLogPage,
    HelpPage,
    NotificationsCentre,
    ProfileSecurity,
    ReasonCodesReference,
    SettingsPage,
    SupportPortalPage,
} from '@/pages/shared/SharedPages';
import { SubscriptionBillingPage } from '@/pages/shared/SubscriptionBillingPage';

const DashboardRedirect = () => {
    const { isAuthenticated, token, currentUserId } = useAuthStore();
    const users = useDbStore((s) => s.users);
    const roleDefinitions = useDbStore((s) => s.referenceData.roleDefinitions);
    const currentUser = users.find((u) => u.id === currentUserId);
    if (!isAuthenticated || !token || !currentUser) {
        return <Navigate to="/login" replace />;
    }
    return <Navigate to={getRoleDefaultHome(currentUser.role, roleDefinitions)} replace />;
};

export const router = createBrowserRouter([
    { path: '/', element: <LandingPage /> },
    { path: '/rules', element: <RulesPage /> },
    { path: '/workflows', element: <WorkflowsPage /> },
    { path: '/erps', element: <ErpSyncPage /> },
    { path: '/pricing', element: <PricingPage /> },
    { path: '/faq', element: <FaqPage /> },
    { path: '/customers', element: <CustomersPage /> },
    { path: '/login', element: <LoginPage /> },
    { path: '/super-admin/login', element: <SuperAdminLoginPage /> },
    { path: '/signup', element: <SignupPage /> },
    { path: '/forgot-password', element: <ForgotPasswordPage /> },
    { path: '/dashboard', element: <DashboardRedirect /> },
    { path: '/403', element: <ForbiddenPage /> },
    {
        element: <AppShell />,
        children: [
            // Super Admin
            { path: '/platform/dashboard', element: <RoleGuard allowedRoles={['super_admin']}><PlatformDashboard /></RoleGuard> },
            { path: '/platform/organisations', element: <RoleGuard allowedRoles={['super_admin']}><OrganisationsList /></RoleGuard> },
            { path: '/platform/organisations/:id', element: <RoleGuard allowedRoles={['super_admin']}><OrganisationDetail /></RoleGuard> },
            { path: '/platform/plans', element: <RoleGuard allowedRoles={['super_admin']}><PlansManagement /></RoleGuard> },
            { path: '/platform/billing', element: <RoleGuard allowedRoles={['super_admin']}><BillingInvoices /></RoleGuard> },
            { path: '/platform/tickets', element: <RoleGuard allowedRoles={['super_admin']}><PlatformTicketTracking /></RoleGuard> },
            { path: '/platform/audit-log', element: <RoleGuard allowedRoles={['super_admin']}><PlatformAuditLog /></RoleGuard> },

            // Org Admin & Finance (Integrated)
            { path: '/org/dashboard', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><OrgDashboard /></RoleGuard> },
            { path: '/org/users', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><UsersManagement /></RoleGuard> },
            { path: '/org/policies', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><PoliciesList /></RoleGuard> },
            { path: '/org/policies/new', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><PolicyBuilder /></RoleGuard> },
            { path: '/org/policies/:id', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><PolicyDetail /></RoleGuard> },
            { path: '/org/integrations', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><Navigate to="/org/dashboard" replace /></RoleGuard> },

            // Finance & Treasury
            { path: '/finance/dashboard', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><FinanceDashboard /></RoleGuard> },
            { path: '/finance/mcc', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><MccManagementPage /></RoleGuard> },
            { path: '/finance/refunds', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><RefundMonitoringPage /></RoleGuard> },
            { path: '/finance/treasury', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><TreasuryWallets /></RoleGuard> },
            { path: '/finance/allocations', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><AllocationsPage /></RoleGuard> },
            { path: '/finance/allocations/:id', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><AllocationDetail /></RoleGuard> },
            { path: '/finance/expense-reports', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><ExpenseReportsPage /></RoleGuard> },
            { path: '/finance/bills', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><CompanyBillsPage /></RoleGuard> },
            { path: '/finance/vendors', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><VendorsList /></RoleGuard> },
            { path: '/finance/vendors/:id', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><VendorDetail /></RoleGuard> },
            { path: '/finance/escrows', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><EscrowsPage /></RoleGuard> },
            { path: '/finance/escrows/:id', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><EscrowDetail /></RoleGuard> },
            { path: '/finance/transactions', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><TransactionsDayBook /></RoleGuard> },
            { path: '/finance/ledger', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><LedgerTrialBalance /></RoleGuard> },
            { path: '/finance/reconciliation', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><ReconciliationPage /></RoleGuard> },
            { path: '/finance/gst-reports', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><GstReportsPage /></RoleGuard> },
            { path: '/finance/reports', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><ReportsHubPage /></RoleGuard> },

            // Employee
            { path: '/employee/dashboard', element: <RoleGuard allowedRoles={['employee']}><EmployeeDashboard /></RoleGuard> },
            { path: '/employee/wallet', element: <RoleGuard allowedRoles={['employee']}><EmployeeWallet /></RoleGuard> },
            { path: '/employee/pay', element: <RoleGuard allowedRoles={['employee']}><PayWithRules /></RoleGuard> },
            { path: '/employee/transactions', element: <RoleGuard allowedRoles={['employee']}><EmployeeTransactions /></RoleGuard> },
            { path: '/employee/proofs', element: <RoleGuard allowedRoles={['employee']}><EmployeeProofs /></RoleGuard> },
            { path: '/employee/notifications', element: <RoleGuard allowedRoles={['employee']}><NotificationsCentre /></RoleGuard> },

            // Vendor
            { path: '/vendor/dashboard', element: <RoleGuard allowedRoles={['vendor']}><VendorDashboard /></RoleGuard> },
            { path: '/vendor/escrows', element: <RoleGuard allowedRoles={['vendor']}><VendorEscrows /></RoleGuard> },
            { path: '/vendor/submit', element: <RoleGuard allowedRoles={['vendor']}><SubmitMilestoneInvoice /></RoleGuard> },
            { path: '/vendor/payments', element: <RoleGuard allowedRoles={['vendor']}><VendorPayments /></RoleGuard> },
            { path: '/vendor/disputes', element: <RoleGuard allowedRoles={['vendor']}><DisputeCentre /></RoleGuard> },
            { path: '/vendor/profile', element: <RoleGuard allowedRoles={['vendor']}><VendorProfileKyc /></RoleGuard> },

            // Shared
            { path: '/app/audit-log', element: <RoleGuard allowedRoles={['org_admin', 'finance']}><AuditLogPage /></RoleGuard> },
            { path: '/app/subscription', element: <RoleGuard allowedRoles={['org_admin', 'finance', 'super_admin']}><SubscriptionBillingPage /></RoleGuard> },
            { path: '/app/reason-codes', element: <RoleGuard allowedRoles={['super_admin', 'org_admin', 'finance', 'employee', 'vendor']}><ReasonCodesReference /></RoleGuard> },
            { path: '/app/support', element: <RoleGuard allowedRoles={['org_admin', 'finance', 'employee', 'vendor']}><SupportPortalPage /></RoleGuard> },
            { path: '/app/notifications', element: <RoleGuard allowedRoles={['super_admin', 'org_admin', 'finance', 'employee', 'vendor']}><NotificationsCentre /></RoleGuard> },
            { path: '/app/profile', element: <RoleGuard allowedRoles={['super_admin', 'org_admin', 'finance', 'employee', 'vendor']}><ProfileSecurity /></RoleGuard> },
            { path: '/app/settings', element: <RoleGuard allowedRoles={['super_admin', 'org_admin', 'finance', 'employee', 'vendor']}><SettingsPage /></RoleGuard> },
            { path: '/app/help', element: <RoleGuard allowedRoles={['super_admin', 'org_admin', 'finance', 'employee', 'vendor']}><HelpPage /></RoleGuard> },
        ],
    },
    { path: '*', element: <NotFoundPage /> },
]);