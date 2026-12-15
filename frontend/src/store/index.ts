import { create } from 'zustand';
import {
  AccountBalance,
  Allocation,
  AuditLogEntry,
  CompanyBill,
  DemoQrMerchant,
  DeploymentTier,
  ErpEvent,
  ErpIntegration,
  Escrow,
  ExpenseReceipt,
  NotificationItem,
  Organisation,
  Plan,
  PlatformInvoice,
  PlatformSettings,
  Policy,
  PublicMarketingContent,
  ReconciliationItem,
  ReferenceData,
  RoleDefinition,
  RuleCheckResult,
  SavedTableView,
  SubscriptionOrder,
  SupportTicket,
  Transaction,
  User,
  UserPreferences,
  Vendor,
  Wallet,
} from '@/types';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

interface ThemeState {
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  theme: 'light',
  toggleTheme: () => set((s) => ({ theme: s.theme === 'light' ? 'dark' : 'light' })),
  setTheme: (theme) => set({ theme }),
}));

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant?: 'info' | 'success' | 'warning' | 'error';
  undoLabel?: string;
  onUndo?: () => void;
}

interface ToastState {
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  pushToast: (toast) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts, { ...toast, id }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 5000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

interface UiState {
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;
  commandPaletteOpen: boolean;
  shortcutsModalOpen: boolean;
  toggleSidebar: () => void;
  setMobileMenuOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setShortcutsModalOpen: (shortcutsModalOpen: boolean) => void;
}

export const useUiStore = create<UiState>((set) => ({
  sidebarCollapsed: false,
  mobileMenuOpen: false,
  commandPaletteOpen: false,
  shortcutsModalOpen: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setMobileMenuOpen: (mobileMenuOpen) => set({ mobileMenuOpen }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setShortcutsModalOpen: (shortcutsModalOpen) => set({ shortcutsModalOpen }),
}));

const AUTH_STORAGE_KEY = 'rupee_vault_auth';

function loadSavedAuth(): {
  isAuthenticated: boolean;
  currentUserId: string;
  activeOrgId: string;
  token: string | null;
} {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.token === 'string' && parsed.token.length > 0) {
        return {
          isAuthenticated: true,
          currentUserId: parsed.currentUserId || '',
          activeOrgId: parsed.activeOrgId || '',
          token: parsed.token,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { isAuthenticated: false, currentUserId: '', activeOrgId: '', token: null };
}

function saveAuth(state: {
  isAuthenticated: boolean;
  currentUserId: string;
  activeOrgId: string;
  token: string | null;
}) {
  try {
    if (!state.isAuthenticated || !state.token) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } else {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage errors
  }
}

interface AuthState {
  isAuthenticated: boolean;
  currentUserId: string;
  activeOrgId: string;
  token: string | null;
  authChecking: boolean;
  loginAsUser: (userId: string, orgId: string, token: string) => void;
  verifySession: () => Promise<void>;
  clearSession: () => void;
  logout: () => Promise<void>;
}

const initialAuth = loadSavedAuth();

export const useAuthStore = create<AuthState>((set, get) => ({
  ...initialAuth,
  authChecking: Boolean(initialAuth.token),
  loginAsUser: (userId, orgId, token) => {
    const next = {
      isAuthenticated: true,
      currentUserId: userId,
      activeOrgId: orgId,
      token,
    };
    saveAuth(next);
    set({ ...next, authChecking: false });
  },
  verifySession: async () => {
    const token = get().token;
    if (!token) {
      set({ isAuthenticated: false, currentUserId: '', activeOrgId: '', token: null, authChecking: false });
      return;
    }
    set({ authChecking: true });
    try {
      const res = await fetch(`${API_BASE}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        get().clearSession();
        return;
      }
      const json = await res.json();
      if (!json?.data?.user) {
        get().clearSession();
        return;
      }
      const next = {
        isAuthenticated: true,
        currentUserId: json.data.user.id as string,
        activeOrgId: (json.data.orgId || json.data.user.orgId) as string,
        token,
      };
      saveAuth(next);
      set({ ...next, authChecking: false });
      await useDbStore.getState().hydrateFromServer();
    } catch {
      set({ authChecking: false });
    }
  },
  clearSession: () => {
    const next = {
      isAuthenticated: false,
      currentUserId: '',
      activeOrgId: '',
      token: null,
    };
    saveAuth(next);
    set({ ...next, authChecking: false });
    useDbStore.getState().resetLocalState();
  },
  logout: async () => {
    const token = get().token;
    if (token) {
      try {
        await fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // ignore network errors on logout
      }
    }
    get().clearSession();
  },
}));

export interface DbState {
  users: User[];
  orgs: Organisation[];
  plans: Plan[];
  platformInvoices: PlatformInvoice[];
  subscriptionOrders: SubscriptionOrder[];
  wallets: Wallet[];
  policies: Policy[];
  allocations: Allocation[];
  bills: CompanyBill[];
  vendors: Vendor[];
  escrows: Escrow[];
  transactions: Transaction[];
  expenseReceipts: ExpenseReceipt[];
  supportTickets: SupportTicket[];
  accounts: AccountBalance[];
  reconciliation: ReconciliationItem[];
  erpIntegrations: ErpIntegration[];
  erpEvents: ErpEvent[];
  auditLogs: AuditLogEntry[];
  notifications: NotificationItem[];
  settings: PlatformSettings;
  referenceData: ReferenceData;
  userPreferences: UserPreferences;
  savedViews: SavedTableView[];
  dbSynced: boolean;
  dbSyncing: boolean;
  dbError: string | null;
  hydrateFromServer: () => Promise<void>;
  resetDemoData: () => Promise<void>;
  resetLocalState: () => void;
}

const EMPTY_SETTINGS: PlatformSettings = {
  defaultPerTxnFeeInr: 0,
  defaultSpendGstRate: 0,
  defaultEscrowGstRate: 0,
  testMode: false,
  minTopupInr: 1,
  maxTestTopupInr: 0,
  currencyCode: 'INR',
  locale: 'en-IN',
  otpExpirySeconds: 300,
  otpLength: 6,
  otpResendCooldownSeconds: 30,
  otpMaxAttempts: 5,
  sessionTtlDays: 7,
  passwordResetExpiryMinutes: 30,
  expiringSoonThresholdDays: 7,
  defaultAllocationValidityDays: 30,
  defaultEscrowExpiryDays: 60,
  defaultMilestoneDueDays: 30,
  defaultIndustry: '',
  defaultCity: '',
  defaultDepartment: '',
  defaultAdminDepartment: '',
  defaultGstinPlaceholder: '',
  brandName: '',
  brandTagline: '',
  razorpayThemeColor: '',
  supportEmail: '',
  supportPhone: '',
  supportWhatsappUrl: '',
};

const EMPTY_PREFERENCES: UserPreferences = {
  theme: 'light',
  orgTagline: '',
  notifyPolicyApprovals: true,
  notifyEscrowUpdates: true,
  notifyExpiryAlerts: true,
};

const EMPTY_DB_STATE = {
  users: [],
  orgs: [],
  plans: [],
  platformInvoices: [],
  subscriptionOrders: [],
  wallets: [],
  policies: [],
  allocations: [],
  bills: [],
  vendors: [],
  escrows: [],
  transactions: [],
  expenseReceipts: [],
  supportTickets: [],
  accounts: [],
  reconciliation: [],
  erpIntegrations: [],
  erpEvents: [],
  auditLogs: [],
  notifications: [],
  settings: EMPTY_SETTINGS,
  referenceData: {
    mccCatalog: [],
    locationOptions: [],
    geofenceTestLocations: [],
    demoQrMerchants: [],
    reasonCodeDocs: {},
    billCategories: [],
    roleDefinitions: [],
    policyValidityPresets: [],
    policyTriggerTypes: [],
    keyboardShortcuts: [],
    navItems: [],
    deploymentTiers: [],
  },
  userPreferences: EMPTY_PREFERENCES,
  savedViews: [],
};

export interface PublicRulePreview {
  merchant: DemoQrMerchant;
  allocationId: string;
  evaluation: {
    decision: 'passed' | 'declined';
    reasonCode: string;
    reasonExplanation: string;
    failedRule?: string;
    ruleResults: RuleCheckResult[];
  };
}

export interface PublicLandingData {
  plans: Plan[];
  erpIntegrations: ErpIntegration[];
  roleDefinitions: RoleDefinition[];
  demoQrMerchants: DemoQrMerchant[];
  deploymentTiers: DeploymentTier[];
  settings: PlatformSettings;
  marketing: PublicMarketingContent;
  previews: { valid: PublicRulePreview | null; blocked: PublicRulePreview | null };
}

interface PublicStoreState {
  landing: PublicLandingData | null;
  loading: boolean;
  error: string | null;
  setLanding: (data: PublicLandingData) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

export const usePublicStore = create<PublicStoreState>((set) => ({
  landing: null,
  loading: false,
  error: null,
  setLanding: (landing) => set({ landing, loading: false, error: null }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error, loading: false }),
}));

export const useDbStore = create<DbState>((set) => ({
  ...EMPTY_DB_STATE,
  dbSynced: false,
  dbSyncing: false,
  dbError: null,
  resetLocalState: () => set({ ...EMPTY_DB_STATE, dbSynced: false, dbSyncing: false, dbError: null }),
  hydrateFromServer: async () => {
    const token = useAuthStore.getState().token;
    if (!token) {
      set({ dbSyncing: false, dbSynced: false, dbError: null });
      return;
    }
    set({ dbSyncing: true, dbError: null });
    try {
      const res = await fetch(`${API_BASE}/bootstrap`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        useAuthStore.getState().clearSession();
        return;
      }
      if (!res.ok) throw new Error(`Backend responded with status ${res.status}`);
      const json = await res.json();
      if (!json?.data) throw new Error('Invalid bootstrap payload from server');
      if (json.data.userPreferences?.theme) {
        useThemeStore.getState().setTheme(json.data.userPreferences.theme);
      }
      set({
        ...json.data,
        dbSynced: true,
        dbSyncing: false,
        dbError: null,
      });
    } catch (err: any) {
      set({
        dbSyncing: false,
        dbError: err?.message || 'Unable to connect to Node.js + SQLite backend.',
      });
    }
  },
  resetDemoData: async () => {
    const token = useAuthStore.getState().token;
    if (!token) throw new Error('Authentication required to reset demo data.');
    set({ dbSyncing: true, dbError: null });
    const res = await fetch(`${API_BASE}/demo/reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      set({ dbSyncing: false });
      throw new Error(`Reset failed (${res.status})`);
    }
    const json = await res.json();
    if (json?.data) {
      const { session, ...snapshot } = json.data;
      if (session?.user && session?.token) {
        useAuthStore.getState().loginAsUser(session.user.id, session.orgId, session.token);
      }
      if (snapshot.userPreferences?.theme) {
        useThemeStore.getState().setTheme(snapshot.userPreferences.theme);
      }
      set({
        ...snapshot,
        dbSynced: true,
        dbSyncing: false,
        dbError: null,
      });
    }
  },
}));
