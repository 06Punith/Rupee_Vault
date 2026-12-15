import React from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import * as Icons from 'lucide-react';
import {
    ArrowLeft,
    Bell,
    ChevronRight,
    Command,
    Keyboard,
    LifeBuoy,
    LogOut,
    Menu,
    Moon,
    PanelLeftClose,
    PanelLeftOpen,
    Search,
    Sun,
    Ticket,
} from 'lucide-react';
import { Role } from '@/types';
import { fetchNotifications, fetchReferenceData, markAllNotificationsRead, markNotificationRead, updateUserPreferences } from '@/api';
import { getRoleDefaultHome } from '@/routes/routeConfig';
import { useAuthStore, useDbStore, useThemeStore, useUiStore } from '@/store';
import { formatINR } from '@/utils/currency';
import { formatDateTimeIN } from '@/utils/dates';
import { Modal } from '@/components/ui/Primitives';
import { BrandVaultIcon } from '@/components/shared/SharedComponents';
import { OrgKybSetupModal } from '@/components/shared/OrgKybSetupModal';

export const RoleGuard: React.FC<{ allowedRoles: Role[]; children: React.ReactNode }> = ({
    allowedRoles,
    children,
}) => {
    const { isAuthenticated, token, currentUserId } = useAuthStore();
    const users = useDbStore((s) => s.users);
    const currentUser = users.find((u) => u.id === currentUserId);

    if (!isAuthenticated || !token || !currentUser) return <Navigate to="/login" replace />;
    if (!allowedRoles.includes(currentUser.role)) return <Navigate to="/403" replace />;
    return <>{children}</>;
};

export const PageHeader: React.FC<{
    title: string;
    subtitle?: string;
    breadcrumbs?: string[];
    action?: React.ReactNode;
    backTo?: string;
    backLabel?: string;
}> = ({ title, subtitle, breadcrumbs = [], action, backTo, backLabel = 'Back' }) => {
    const navigate = useNavigate();
    return (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
            <div>
                {backTo && (
                    <button
                        type="button"
                        onClick={() => (window.history.length > 1 ? navigate(-1) : navigate(backTo))}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink-primary mb-2 transition"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" /> {backLabel}
                    </button>
                )}
                {breadcrumbs.length > 0 && (
                    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-ink-muted mb-1">
                        {breadcrumbs.map((b, i) => (
                            <React.Fragment key={b}>
                                <span>{b}</span>
                                {i < breadcrumbs.length - 1 && <ChevronRight className="w-3 h-3" />}
                            </React.Fragment>
                        ))}
                    </nav>
                )}
                <h1 className="text-xl sm:text-2xl font-extrabold text-ink-primary">{title}</h1>
                {subtitle && <p className="text-sm text-ink-secondary mt-0.5">{subtitle}</p>}
            </div>
            {action && <div className="shrink-0">{action}</div>}
        </div>
    );
};

export const AppShell: React.FC = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { theme, toggleTheme } = useThemeStore();
    const { currentUserId, activeOrgId, logout } = useAuthStore();
    const { users, orgs, wallets, transactions, vendors, notifications, supportTickets, referenceData, settings } = useDbStore();
    const {
        sidebarCollapsed,
        mobileMenuOpen,
        commandPaletteOpen,
        shortcutsModalOpen,
        toggleSidebar,
        setMobileMenuOpen,
        setCommandPaletteOpen,
        setShortcutsModalOpen,
    } = useUiStore();

    const currentUser = users.find((u) => u.id === currentUserId);
    const activeOrg = orgs.find((o) => o.id === activeOrgId);
    const requiresOrgSetup =
        Boolean(currentUser) &&
        (currentUser!.role === 'org_admin' || currentUser!.role === 'finance') &&
        (!activeOrg ||
            activeOrg.kybStatus !== 'verified' ||
            !wallets.some((w) => w.walletType === 'ORG_POOL' && !w.frozen));
    const [cmdQuery, setCmdQuery] = React.useState('');
    const [notifOpen, setNotifOpen] = React.useState(false);
    const notifRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
        if (currentUser?.role) {
            void fetchNotifications(currentUser.role);
        }
        void fetchReferenceData();
    }, [currentUser?.role]);

    const roleLabelMap = React.useMemo(() => {
        const map = new Map<Role, string>();
        for (const r of referenceData.roleDefinitions) {
            map.set(r.role, r.label);
        }
        return map;
    }, [referenceData.roleDefinitions]);

    const getRoleLabel = (role: Role) => roleLabelMap.get(role) || role.replace('_', ' ');

    React.useEffect(() => {
        if (!notifOpen) return;
        const onClickOutside = (e: MouseEvent) => {
            if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
                setNotifOpen(false);
            }
        };
        const onEsc = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setNotifOpen(false);
        };
        document.addEventListener('mousedown', onClickOutside);
        window.addEventListener('keydown', onEsc);
        return () => {
            document.removeEventListener('mousedown', onClickOutside);
            window.removeEventListener('keydown', onEsc);
        };
    }, [notifOpen]);

    const visibleNav = React.useMemo(
        () =>
            currentUser
                ? referenceData.navItems.filter(
                      (n) =>
                          n.roles.includes(currentUser.role) &&
                          !(
                              (currentUser.role === 'employee' || currentUser.role === 'org_admin') &&
                              n.path === '/app/reason-codes'
                          ) &&
                          !(currentUser.role === 'org_admin' && n.path === '/app/help')
                  )
                : [],
        [currentUser, referenceData.navItems]
    );

    const groupedNav = React.useMemo(() => {
        const map = new Map<string, typeof visibleNav>();
        visibleNav.forEach((item) => {
            const arr = map.get(item.section) || [];
            arr.push(item);
            map.set(item.section, arr);
        });
        return Array.from(map.entries());
    }, [visibleNav]);

    const roleNotifications = currentUser ? notifications.filter((n) => n.targetRoles.includes(currentUser.role)) : [];
    const unreadCount = roleNotifications.filter((n) => !n.read).length;

    // Global keyboard shortcuts: Ctrl+K, G then D, N, /
    React.useEffect(() => {
        if (!currentUser) return;
        let gPressed = false;
        let timer: number | undefined;
        const handler = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName);

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setCommandPaletteOpen(!commandPaletteOpen);
                return;
            }
            if (inInput) return;

            if (e.key === '/') {
                e.preventDefault();
                setCommandPaletteOpen(true);
            } else if (e.key.toLowerCase() === 'g') {
                gPressed = true;
                clearTimeout(timer);
                timer = window.setTimeout(() => (gPressed = false), 800);
            } else if (gPressed && e.key.toLowerCase() === 'd') {
                gPressed = false;
                navigate(getRoleDefaultHome(currentUser.role, referenceData.roleDefinitions));
            } else if (e.key.toLowerCase() === 'n') {
                if (currentUser.role === 'org_admin') navigate('/org/policies/new');
                else if (currentUser.role === 'employee') navigate('/employee/pay');
                else if (currentUser.role === 'finance') navigate('/finance/allocations');
            } else if (e.key === '?') {
                setShortcutsModalOpen(true);
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [commandPaletteOpen, currentUser, navigate, referenceData.roleDefinitions, setCommandPaletteOpen, setShortcutsModalOpen]);

    // TallyPrime-style "Go To" results
    const commandResults = React.useMemo(() => {
        if (!currentUser) return [];
        const q = cmdQuery.trim().toLowerCase();
        const pages = visibleNav
            .filter((n) => !q || n.label.toLowerCase().includes(q) || n.section.toLowerCase().includes(q))
            .slice(0, 6)
            .map((n) => ({ id: n.path, type: 'Page', title: n.label, sub: n.section, path: n.path }));

        const isOrgOrFinance = currentUser.role === 'org_admin' || currentUser.role === 'finance';
        const voucherPath = isOrgOrFinance
            ? '/finance/transactions'
            : currentUser.role === 'employee'
                ? '/employee/transactions'
                : currentUser.role === 'vendor'
                    ? '/vendor/payments'
                    : null;

        const vouchers = !voucherPath
            ? []
            : transactions
                .filter((t) => !q || t.voucherNo.toLowerCase().includes(q) || t.counterpartyName.toLowerCase().includes(q))
                .slice(0, 4)
                .map((t) => ({
                    id: t.id,
                    type: 'Voucher',
                    title: `${t.voucherNo} • ${t.counterpartyName}`,
                    sub: `${formatINR(t.amountInr)} • ${t.decision}`,
                    path: voucherPath,
                }));

        const vendorMatches = isOrgOrFinance
            ? vendors
                    .filter((v) => !q || v.name.toLowerCase().includes(q))
                    .slice(0, 3)
                    .map((v) => ({
                        id: v.id,
                        type: 'Vendor',
                        title: v.name,
                        sub: `GSTIN: ${v.gstin}`,
                        path: `/finance/vendors/${v.id}`,
                    }))
                : [];

        return [...pages, ...vouchers, ...vendorMatches];
    }, [cmdQuery, visibleNav, transactions, vendors, currentUser]);

    if (!currentUser) {
        return <Navigate to="/login" replace />;
    }

    const renderNavContent = (collapsed: boolean) => (
        <div className="flex flex-col h-full">
            <div className="h-16 px-4 flex items-center justify-between border-b border-line-subtle shrink-0">
                <Link to="/" className="flex items-center gap-2.5 overflow-hidden">
                    <BrandVaultIcon onTriggered={() => setMobileMenuOpen(false)} />
                    {!collapsed && (
                        <div className="leading-tight">
                            <span className="font-heading font-extrabold text-sm text-ink-primary block">
                                {settings.brandName || 'Rupee Vault'}
                            </span>
                            <span className="text-[10px] text-ink-muted">
                                {settings.brandTagline || 'Programmable e₹'}
                            </span>
                        </div>
                    )}
                </Link>
                <button
                    type="button"
                    onClick={toggleSidebar}
                    aria-label="Toggle sidebar"
                    className="hidden lg:inline-flex p-1.5 rounded-control text-ink-muted hover:bg-hover"
                >
                    {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
                </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
                {groupedNav.map(([section, items]) => (
                    <div key={section}>
                        {!collapsed && (
                            <p className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                                {section}
                            </p>
                        )}
                        <div className="space-y-1">
                            {items.map((item) => {
                                const IconComp = (Icons as any)[item.iconName] || Icons.Circle;
                                const active = location.pathname === item.path;
                                return (
                                    <Link
                                        key={item.path}
                                        to={item.path}
                                        onClick={() => setMobileMenuOpen(false)}
                                        title={collapsed ? item.label : undefined}
                                        className={`flex items-center gap-3 px-3 py-2 rounded-full text-xs font-semibold transition ${active
                                            ? 'bg-sidebar-active text-white shadow-sm'
                                            : 'text-ink-secondary hover:bg-hover hover:text-ink-primary'
                                            } ${collapsed ? 'justify-center px-0' : ''}`}
                                    >
                                        <IconComp className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                                        {!collapsed && <span className="truncate">{item.label}</span>}
                                    </Link>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );

    return (
        <div className="min-h-screen flex bg-canvas text-ink-primary">
            {/* Desktop Sidebar */}
            <aside
                className={`hidden lg:block shrink-0 bg-sidebar border-r border-line-subtle transition-all duration-200 ${sidebarCollapsed ? 'w-[76px]' : 'w-[264px]'
                    }`}
            >
                <div className="sticky top-0 h-screen">{renderNavContent(sidebarCollapsed)}</div>
            </aside>

            {/* Tablet Icon Rail */}
            <aside className="hidden md:block lg:hidden w-[76px] shrink-0 bg-sidebar border-r border-line-subtle">
                <div className="sticky top-0 h-screen">{renderNavContent(true)}</div>
            </aside>

            {/* Mobile Drawer */}
            {mobileMenuOpen && (
                <div className="fixed inset-0 z-50 md:hidden flex">
                    <div className="w-72 bg-sidebar h-full shadow-elevated">{renderNavContent(false)}</div>
                    <div className="flex-1 bg-slate-950/50" onClick={() => setMobileMenuOpen(false)} />
                </div>
            )}

            {/* Main Content Column */}
            <div className="flex-1 flex flex-col min-w-0">
                {/* Top Gradient Header */}
                <header className="h-16 bg-header-gradient text-white px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-30 shadow-sm border-b border-brand-mint/25">
                    <div className="flex items-center gap-3 min-w-0">
                        <button
                            type="button"
                            onClick={() => setMobileMenuOpen(true)}
                            aria-label="Open menu"
                            className="md:hidden p-2 rounded-control bg-white/10 hover:bg-white/20"
                        >
                            <Menu className="w-5 h-5" />
                        </button>

                        <div className="hidden sm:flex items-center gap-2 bg-white/10 px-3 py-1.5 rounded-control text-xs font-semibold ring-1 ring-brand-mint/30">
                            <span className="opacity-75">Org:</span>
                            <span>{activeOrg?.name || 'Workspace'}</span>
                        </div>

                        <button
                            type="button"
                            onClick={() => setCommandPaletteOpen(true)}
                            className="flex items-center gap-2 bg-white/15 hover:bg-white/25 transition px-3 py-1.5 rounded-control text-xs text-white/90 w-44 sm:w-64 justify-between"
                        >
                            <span className="flex items-center gap-2 truncate">
                                <Search className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">Go To page, voucher…</span>
                            </span>
                            <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] rounded bg-white/20 font-mono">
                                <Command className="w-2.5 h-2.5" />K
                            </kbd>
                        </button>
                    </div>

                    <div className="flex items-center gap-2 sm:gap-3">
                        {currentUser.role === 'super_admin' ? (
                            <Link
                                to="/platform/tickets"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-control bg-white/10 hover:bg-white/20 text-xs font-semibold relative transition"
                                title="Ticket Tracking Queue"
                            >
                                <Ticket className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Tickets</span>
                                {supportTickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length > 0 && (
                                    <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold">
                                        {supportTickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length}
                                    </span>
                                )}
                            </Link>
                        ) : currentUser.role !== 'employee' && currentUser.role !== 'org_admin' ? (
                            <Link
                                to="/app/support"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-control bg-white/10 hover:bg-white/20 text-xs font-semibold transition"
                                title="Raise Support Issue & Track Resolution"
                            >
                                <LifeBuoy className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Support</span>
                            </Link>
                        ) : null}

                        {currentUser.role !== 'employee' && currentUser.role !== 'org_admin' && (
                            <button
                                type="button"
                                onClick={() => setShortcutsModalOpen(true)}
                                aria-label="Keyboard shortcuts"
                                className="hidden sm:inline-flex p-2 rounded-control bg-white/10 hover:bg-white/20"
                            >
                                <Keyboard className="w-4 h-4" />
                            </button>
                        )}

                        <button
                            type="button"
                            onClick={() => {
                                const nextTheme = theme === 'dark' ? 'light' : 'dark';
                                toggleTheme();
                                void updateUserPreferences({ theme: nextTheme });
                            }}
                            aria-label="Toggle light or dark mode"
                            className="p-2 rounded-control bg-white/10 hover:bg-white/20"
                        >
                            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                        </button>

                        <div className="relative" ref={notifRef}>
                            <button
                                type="button"
                                onClick={() => {
                                    const opening = !notifOpen;
                                    setNotifOpen(opening);
                                    if (opening && unreadCount > 0) {
                                        void markAllNotificationsRead(currentUser.role);
                                    }
                                }}
                                aria-label="Notifications"
                                className="p-2 rounded-control bg-white/10 hover:bg-white/20 relative"
                            >
                                <Bell className="w-4 h-4" />
                                {unreadCount > 0 && (
                                    <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold flex items-center justify-center">
                                        {unreadCount}
                                    </span>
                                )}
                            </button>
                            {notifOpen && (
                                <div className="absolute right-0 mt-2 w-80 bg-surface text-ink-primary border border-line-subtle rounded-card shadow-elevated p-3 z-50">
                                    <div className="flex items-center justify-between pb-2 border-b border-line-subtle">
                                        <span className="text-xs font-bold">Notifications</span>
                                        <div className="flex items-center gap-3">
                                            {unreadCount > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => void markAllNotificationsRead(currentUser.role)}
                                                    className="text-xs text-ink-secondary hover:text-ink-primary"
                                                >
                                                    Mark all read
                                                </button>
                                            )}
                                            <Link
                                                to="/app/notifications"
                                                onClick={() => setNotifOpen(false)}
                                                className="text-xs text-[var(--text-link)]"
                                            >
                                                View all
                                            </Link>
                                        </div>
                                    </div>
                                    <div className="mt-2 space-y-2 max-h-64 overflow-y-auto">
                                        {roleNotifications.length === 0 ? (
                                            <p className="text-xs text-ink-muted py-4 text-center">No notifications for your role.</p>
                                        ) : (
                                            roleNotifications.map((n) => (
                                                <button
                                                    key={n.id}
                                                    type="button"
                                                    onClick={() => {
                                                        void markNotificationRead(n.id, true);
                                                        setNotifOpen(false);
                                                    }}
                                                    className={`w-full text-left p-2 rounded-control text-xs transition hover:bg-hover ${n.read ? 'bg-surface-subtle/50 opacity-75' : 'bg-surface-subtle'}`}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <p className="font-semibold">{n.title}</p>
                                                        {!n.read && <span className="w-2 h-2 rounded-full bg-brand-mint shrink-0" />}
                                                    </div>
                                                    <p className="text-ink-muted mt-0.5">{n.message}</p>
                                                    <p className="text-[10px] text-ink-muted mt-1">{formatDateTimeIN(n.timestamp)}</p>
                                                </button>
                                            ))
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="flex items-center gap-2 pl-2 border-l border-white/20">
                            <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-xs font-bold">
                                {currentUser.avatarInitials}
                            </div>
                            <div className="hidden xl:block leading-tight text-left">
                                <p className="text-xs font-semibold">{currentUser.name}</p>
                                <p className="text-[10px] text-white/75">{getRoleLabel(currentUser.role)}</p>
                            </div>
                            <button
                                type="button"
                                onClick={async () => {
                                    await logout();
                                    navigate('/login', { replace: true });
                                }}
                                aria-label="Log out"
                                className="p-1.5 rounded-control hover:bg-white/20"
                            >
                                <LogOut className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </header>

                {/* Page Body */}
                <main className="flex-1 p-4 sm:p-6 pb-20 md:pb-6 max-w-[1440px] w-full mx-auto">
                    {requiresOrgSetup ? (
                        <div className="min-h-[60vh] rounded-card border border-brand-blue/30 bg-surface p-6">
                            <h1 className="text-xl font-extrabold text-ink-primary">Complete organisation setup</h1>
                            <p className="mt-1 text-sm text-ink-secondary">
                                Complete KYB, add your bank account and create the PIN-protected Master Treasury wallet
                                before opening the dashboard.
                            </p>
                            <OrgKybSetupModal
                                open
                                required
                                onClose={() => undefined}
                                onCompleted={() =>
                                    navigate(getRoleDefaultHome(currentUser!.role, referenceData.roleDefinitions))
                                }
                            />
                        </div>
                    ) : (
                        <Outlet />
                    )}
                </main>

                {/* Mobile Bottom Action Bar */}
                <nav className="md:hidden fixed bottom-0 inset-x-0 bg-surface border-t border-line-subtle h-14 flex items-center justify-around z-30">
                    {visibleNav.slice(0, 4).map((item) => {
                        const IconComp = (Icons as any)[item.iconName] || Icons.Circle;
                        const active = location.pathname === item.path;
                        return (
                            <Link
                                key={item.path}
                                to={item.path}
                                className={`flex flex-col items-center text-[10px] font-medium ${active ? 'text-brand-blue' : 'text-ink-muted'
                                    }`}
                            >
                                <IconComp className="w-4 h-4 mb-0.5" />
                                <span className="truncate max-w-[68px]">{item.label.split(' ')[0]}</span>
                            </Link>
                        );
                    })}
                </nav>
            </div>

            {/* TallyPrime-style Command Palette (Ctrl+K) */}
            <Modal
                open={commandPaletteOpen}
                onClose={() => setCommandPaletteOpen(false)}
                title="Go To — Quick Jump"
                subtitle="Jump to pages, Day Book vouchers, or vendors (Esc to close)"
            >
                <div className="space-y-3">
                    <input
                        autoFocus
                        value={cmdQuery}
                        onChange={(e) => setCmdQuery(e.target.value)}
                        placeholder="Type page name, voucher no, or vendor…"
                        className="w-full h-10 px-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-sm"
                    />
                    <div className="divide-y divide-line-subtle max-h-72 overflow-y-auto">
                        {commandResults.map((r) => (
                            <button
                                key={r.id + r.title}
                                type="button"
                                onClick={() => {
                                    setCommandPaletteOpen(false);
                                    setCmdQuery('');
                                    navigate(r.path);
                                }}
                                className="w-full text-left py-2.5 px-2 hover:bg-hover rounded-control flex items-center justify-between"
                            >
                                <div>
                                    <p className="text-sm font-semibold text-ink-primary">{r.title}</p>
                                    <p className="text-xs text-ink-muted">{r.sub}</p>
                                </div>
                                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-surface-subtle text-ink-secondary">
                                    {r.type}
                                </span>
                            </button>
                        ))}
                    </div>
                </div>
            </Modal>

            {/* Keyboard Shortcuts Modal */}
            <Modal
                open={shortcutsModalOpen}
                onClose={() => setShortcutsModalOpen(false)}
                title="Keyboard Shortcuts"
                maxWidth="max-w-md"
            >
                <div className="space-y-2.5 text-sm">
                    {referenceData.keyboardShortcuts.map((sc) => (
                        <div key={sc.id} className="flex items-center justify-between py-1.5 border-b border-line-subtle last:border-0">
                            <span className="text-ink-secondary">{sc.description}</span>
                            <kbd className="px-2 py-1 rounded bg-surface-subtle font-mono text-xs font-semibold">{sc.keysLabel}</kbd>
                        </div>
                    ))}
                </div>
            </Modal>
        </div>
    );
};