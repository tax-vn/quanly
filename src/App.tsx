import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
} from 'firebase/firestore';
import { HardDrive, Loader2, Menu, Palette, Plus, ShieldCheck } from 'lucide-react';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { useLocalBackup } from './hooks/useLocalBackup';
import {
  AccountingClient,
  AccountingClientStatus,
  AccountingDebt,
  AccountingDebtStatus,
  AccountingFilingCycle,
  AccountingTaxFiling,
  AccountingTaxItem,
  AccountingWebAccount,
  AllowedMember,
  AppearanceSettings,
  AuditAction,
  AuditLogRecord,
  AuditModule,
  BankAllocationItem,
  BankTransaction,
  BankTransactionStatus,
  CompanyClosureOutcome,
  CompanyClosureRecord,
  CompanyDirectoryEntry,
  DialogState,
  JobProgress,
  JobRecord,
  MemberAccessMode,
  MemberRole,
  ModulePermissionKey,
  MODULE_PERMISSION_KEYS,
  NormalizedBankWebhookEvent,
  SavedEmailRecord,
  SmtpDevSettings,
  SmtpMessageSummary,
  SuspensionRecord,
  TaxFilingPeriodType,
  ToastItem,
  TOKEN_HOLDER_OPTIONS,
  TokenHolderType,
  TokenWarningDays,
  ViewKey,
  VirtualMailbox,
} from './types';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  clearDriveAccessToken,
  db,
  disconnectGoogleDrive,
  emailToMemberId,
  handleFirestoreError,
  OperationType,
  signInWithGoogleAndDrive,
  signInWithGoogleBasic,
  subscribeDriveSession,
} from './firebase';
import {
  addAllowedMemberDoc,
  BackupSectionKey,
  createAccountingClientDoc,
  createJobDoc,
  createSuspensionDoc,
  deleteAccountingClientDoc,
  deleteAccountingClientsBatch,
  deleteAccountingDebtDoc,
  deleteAccountingDebtsBatch,
  deleteAccountingWebAccountsBatch,
  deleteBankTransactionDoc,
  deleteCompanyClosureDoc,
  deleteJobDoc,
  deleteJobsBatch,
  deleteSavedEmailDoc,
  deleteSavedEmailsBatch,
  deleteSuspensionDoc,
  deleteSuspensionsBatch,
  deleteVirtualMailboxDoc,
  generateAccountingDebtsBatch,
  importAccountingClientsFromExcel,
  importAccountingDebtsFromExcel,
  importJobsToFirestore,
  importSuspensionsToFirestore,
  logSentEmailAudit,
  markBankTransactionIgnoredDoc,
  parseSystemBackupJson,
  quickRenewClientTokenDoc,
  quickUpdateAccountingDebtInvoiceLinkDoc,
  quickUpdateClientDriveLinkDoc,
  quickUpdateClientSuspensionStatusDoc,
  quickUpdateClientTokenDeviceDoc,
  reconcileBankTransactionDoc,
  recordAccountingDebtPaymentDoc,
  recordJobPaymentDoc,
  removeAllowedMemberDoc,
  restoreBankTransactionPendingDoc,
  RestoreBackupResult,
  restoreSystemBackupToFirestore,
  saveAccountingDebtDoc,
  saveAppearanceSettingsDoc,
  saveBankWebhookSettingsDoc,
  saveEmailArchiveDoc,
  saveSmtpDevSettingsDoc,
  syncBankWebhookEventsToFirestore,
  syncVirtualMailboxesBatch,
  SystemBackupPayload,
  toggleVirtualMailboxPinDoc,
  updateAccountingClientDoc,
  updateAllowedMemberDoc,
  updateJobDoc,
  updateJobProgressDoc,
  updateSavedEmailNoteDoc,
  updateSuspensionDoc,
  upsertAccountingTaxFilingDoc,
  upsertCompanyClosureDoc,
  upsertVirtualMailboxDoc,
} from './utils/firestoreService';
import { fetchBankWebhookInbox } from './utils/bankWebhookApi';
import {
  applyAppearanceToDocument,
  DEFAULT_APPEARANCE_SETTINGS,
  loadCachedAppearanceSettings,
  sanitizeAppearanceSettings,
  saveCachedAppearanceSettings,
} from './utils/appearanceConfig';
import { formatFee, getDeadlineInfo, isDebtProgress } from './utils/formatters';
import { formatBytes } from './utils/smtpDevApi';
import { computeFirebaseStorageStats } from './utils/storageStats';
import {
  buildUnifiedAccountingDebts,
  computeTokenExpiryAlert,
  DebtImportMode,
  ExcelImportParseResult,
  getDefaultTaxPeriod,
  isTaxItemComplete,
  normalizeMst,
  ParsedDebtCompanySummary,
} from './utils/accountingHelpers';
import {
  buildSuspensionCompanySummaries,
  extractSuspensionJobs,
  SuspensionCompanySummary,
  SuspensionWarningDays,
} from './utils/suspensionStats';
import {
  buildAccountingClientPrefillFromSuspension,
  buildCompanyDispositionMap,
  buildLinkedSuspensionMap,
  closureOutcomeToClientStatus,
  evaluateClientTaxPeriodStatus,
  getClosureOutcomeLabel,
  ResolvedCompanyDisposition,
  resolveClientSuspensionProfile,
} from './utils/taxSuspensionTracker';
import { Sidebar } from './components/Sidebar';
import type { DeadlineFilterValue } from './components/JobsView';
import type { SuspensionStatsStatusFilter } from './components/SuspensionStatsView';
import type { AccountingClientsTab } from './components/AccountingClientsView';
import type { CompanyClosureModalTarget } from './components/CompanyClosureModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ToastContainer } from './components/ToastContainer';
import { LoginScreen } from './components/LoginScreen';

const loadDashboardView = () => import('./components/DashboardView');
const loadJobsView = () => import('./components/JobsView');
const loadSuspensionsView = () => import('./components/SuspensionsView');
const loadSuspensionStatsView = () => import('./components/SuspensionStatsView');
const loadAccountingClientsView = () => import('./components/AccountingClientsView');
const loadAccountingTaxView = () => import('./components/AccountingTaxView');
const loadAccountingDebtView = () => import('./components/AccountingDebtView');
const loadBankTransactionsView = () => import('./components/BankTransactionsView');
const loadVirtualMailView = () => import('./components/VirtualMailView');
const loadGoogleDriveView = () => import('./components/GoogleDriveView');
const loadAuditLogsView = () => import('./components/AuditLogsView');
const loadMembersView = () => import('./components/MembersView');
const loadAppearanceSettingsDrawer = () => import('./components/AppearanceSettingsDrawer');
const loadLocalBackupModal = () => import('./components/LocalBackupModal');

const DashboardView = lazy(() =>
  loadDashboardView().then((m) => ({ default: m.DashboardView }))
);
const JobsView = lazy(() => loadJobsView().then((m) => ({ default: m.JobsView })));
const SuspensionsView = lazy(() =>
  loadSuspensionsView().then((m) => ({ default: m.SuspensionsView }))
);
const SuspensionStatsView = lazy(() =>
  loadSuspensionStatsView().then((m) => ({ default: m.SuspensionStatsView }))
);
const AccountingClientsView = lazy(() =>
  loadAccountingClientsView().then((m) => ({ default: m.AccountingClientsView }))
);
const AccountingTaxView = lazy(() =>
  loadAccountingTaxView().then((m) => ({ default: m.AccountingTaxView }))
);
const AccountingDebtView = lazy(() =>
  loadAccountingDebtView().then((m) => ({ default: m.AccountingDebtView }))
);
const BankTransactionsView = lazy(() =>
  loadBankTransactionsView().then((m) => ({ default: m.BankTransactionsView }))
);
const VirtualMailView = lazy(() =>
  loadVirtualMailView().then((m) => ({ default: m.VirtualMailView }))
);
const GoogleDriveView = lazy(() =>
  loadGoogleDriveView().then((m) => ({ default: m.GoogleDriveView }))
);
const AuditLogsView = lazy(() =>
  loadAuditLogsView().then((m) => ({ default: m.AuditLogsView }))
);
const MembersView = lazy(() => loadMembersView().then((m) => ({ default: m.MembersView })));

const JobModal = lazy(() =>
  import('./components/JobModal').then((m) => ({ default: m.JobModal }))
);
const DebtPaymentModal = lazy(() =>
  import('./components/DebtPaymentModal').then((m) => ({ default: m.DebtPaymentModal }))
);
const SuspensionModal = lazy(() =>
  import('./components/SuspensionModal').then((m) => ({ default: m.SuspensionModal }))
);
const AccountingClientModal = lazy(() =>
  import('./components/AccountingClientModal').then((m) => ({
    default: m.AccountingClientModal,
  }))
);
const CompanyClosureModal = lazy(() =>
  import('./components/CompanyClosureModal').then((m) => ({
    default: m.CompanyClosureModal,
  }))
);
const AppearanceSettingsDrawer = lazy(() =>
  loadAppearanceSettingsDrawer().then((m) => ({ default: m.AppearanceSettingsDrawer }))
);
const LocalBackupModal = lazy(() =>
  loadLocalBackupModal().then((m) => ({ default: m.LocalBackupModal }))
);

const VIEW_PREFETCHERS: Record<ViewKey, () => Promise<unknown>> = {
  dashboard: loadDashboardView,
  jobs: loadJobsView,
  suspensions: loadSuspensionsView,
  suspension_stats: loadSuspensionStatsView,
  mail: loadVirtualMailView,
  drive: loadGoogleDriveView,
  accounting_clients: loadAccountingClientsView,
  accounting_tax: loadAccountingTaxView,
  accounting_debt: loadAccountingDebtView,
  bank_transactions: loadBankTransactionsView,
  audit: loadAuditLogsView,
  members: loadMembersView,
};

function ViewLoadingFallback() {
  return (
    <div className="min-h-[360px] flex items-center justify-center">
      <div className="flex items-center gap-2.5 text-xs font-medium text-[#64748B]">
        <div className="w-4 h-4 border-2 border-[#1D4ED8] border-t-transparent rounded-full animate-spin" />
        <span>Đang tải dữ liệu...</span>
      </div>
    </div>
  );
}

function tsToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

const SUSPENSION_WARNING_STORAGE_KEY = 'hsdn_suspension_warning_days';
const TOKEN_WARNING_STORAGE_KEY = 'hsdn_token_warning_days';

function loadSavedSuspensionWarningDays(): SuspensionWarningDays {
  try {
    const raw = window.localStorage.getItem(SUSPENSION_WARNING_STORAGE_KEY);
    if (raw === '60') return 60;
    if (raw === '90') return 90;
  } catch {
    // Ignore storage errors
  }
  return 30;
}

function loadSavedTokenWarningDays(): TokenWarningDays {
  try {
    const raw = window.localStorage.getItem(TOKEN_WARNING_STORAGE_KEY);
    if (raw === '45') return 45;
  } catch {
    // Ignore storage errors
  }
  return 30;
}

export default function App() {
  // Auth & Access Control State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accessStatus, setAccessStatus] = useState<'checking' | 'authorized' | 'unauthorized'>('checking');
  const [userRole, setUserRole] = useState<MemberRole>('staff');
  const [userAccessMode, setUserAccessMode] = useState<MemberAccessMode>('full');
  const [userAllowedModules, setUserAllowedModules] = useState<ModulePermissionKey[]>([]);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [recheckNonce, setRecheckNonce] = useState(0);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [driveAccountEmail, setDriveAccountEmail] = useState<string | null>(null);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);

  // Navigation & UI State
  const [activeView, setActiveView] = useState<ViewKey>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Cloud Data State
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [suspensions, setSuspensions] = useState<SuspensionRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [members, setMembers] = useState<AllowedMember[]>([]);
  const [smtpSettings, setSmtpSettings] = useState<SmtpDevSettings | null>(null);
  const [smtpSettingsLoaded, setSmtpSettingsLoaded] = useState(false);
  const [virtualMailboxes, setVirtualMailboxes] = useState<VirtualMailbox[]>([]);
  const [savedEmails, setSavedEmails] = useState<SavedEmailRecord[]>([]);
  const [accountingClients, setAccountingClients] = useState<AccountingClient[]>([]);
  const [accountingTaxFilings, setAccountingTaxFilings] = useState<AccountingTaxFiling[]>([]);
  const [accountingDebts, setAccountingDebts] = useState<AccountingDebt[]>([]);
  const [companyClosures, setCompanyClosures] = useState<CompanyClosureRecord[]>([]);
  const [bankTransactions, setBankTransactions] = useState<BankTransaction[]>([]);
  const [bankTransactionsLoaded, setBankTransactionsLoaded] = useState(false);
  const [bankWebhookBridgeUrl, setBankWebhookBridgeUrl] = useState('');
  const [isSyncingBankInbox, setIsSyncingBankInbox] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(true);

  const [pendingJobDeadlineFilter, setPendingJobDeadlineFilter] =
    useState<DeadlineFilterValue>('all');
  const [pendingJobProgressFilter, setPendingJobProgressFilter] =
    useState<string>('all');
  const [suspensionWarningDays, setSuspensionWarningDays] =
    useState<SuspensionWarningDays>(loadSavedSuspensionWarningDays);
  const [pendingSuspensionFilter, setPendingSuspensionFilter] =
    useState<SuspensionStatsStatusFilter>('all');
  const [tokenWarningDays, setTokenWarningDays] =
    useState<TokenWarningDays>(loadSavedTokenWarningDays);
  const [pendingAccountingClientsTab, setPendingAccountingClientsTab] =
    useState<AccountingClientsTab | null>(null);

  // Modals
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [editingJobIndex, setEditingJobIndex] = useState<number | null>(null);
  const [duplicatingJobIndex, setDuplicatingJobIndex] = useState<number | null>(null);
  const [renewalJobDraft, setRenewalJobDraft] = useState<JobRecord | null>(null);
  const [debtPaymentJobIndex, setDebtPaymentJobIndex] = useState<number | null>(null);

  const [suspensionModalOpen, setSuspensionModalOpen] = useState(false);
  const [editingSuspensionIndex, setEditingSuspensionIndex] = useState<number | null>(
    null
  );

  const [accountingClientModalOpen, setAccountingClientModalOpen] = useState(false);
  const [editingAccountingClient, setEditingAccountingClient] =
    useState<AccountingClient | null>(null);
  const [accountingClientPrefillDraft, setAccountingClientPrefillDraft] =
    useState<Partial<AccountingClient> | null>(null);
  const [accountingClientModalTab, setAccountingClientModalTab] = useState<
    'general' | 'token' | 'accounts'
  >('general');
  const [pendingTaxSearchTerm, setPendingTaxSearchTerm] = useState<string>('');
  const [closureModalTarget, setClosureModalTarget] =
    useState<CompanyClosureModalTarget | null>(null);

  const [appearanceDrawerOpen, setAppearanceDrawerOpen] = useState(false);
  const [localBackupModalOpen, setLocalBackupModalOpen] = useState(false);
  const appearanceDrawerOpenRef = useRef(false);
  const [savedAppearance, setSavedAppearance] = useState<AppearanceSettings>(
    loadCachedAppearanceSettings
  );
  const [activeAppearance, setActiveAppearance] = useState<AppearanceSettings>(
    loadCachedAppearanceSettings
  );

  useEffect(() => {
    appearanceDrawerOpenRef.current = appearanceDrawerOpen;
  }, [appearanceDrawerOpen]);

  useEffect(() => {
    applyAppearanceToDocument(activeAppearance);
  }, [activeAppearance]);

  const [dialog, setDialog] = useState<DialogState>({
    isOpen: false,
    title: '',
    message: '',
    tone: 'info',
    buttons: [],
  });

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback(
    (title: string, tone: ToastItem['tone'] = 'info', description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const closeDialog = useCallback(() => {
    setDialog((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const localBackup = useLocalBackup({
    enabled: Boolean(user && accessStatus === 'authorized'),
    isLoadingData,
    getSnapshot: () => ({
      userEmail: user?.email || '',
      jobs,
      suspensions,
      accountingClients,
      accountingTaxFilings,
      accountingDebts,
      virtualMailboxes,
      savedEmails,
      bankTransactions,
    }),
    onNotify: pushToast,
  });

  const handleChangeSuspensionWarningDays = useCallback(
    (days: SuspensionWarningDays) => {
      setSuspensionWarningDays(days);
      try {
        window.localStorage.setItem(SUSPENSION_WARNING_STORAGE_KEY, String(days));
      } catch {
        // Ignore storage errors
      }
    },
    []
  );

  const handleChangeTokenWarningDays = useCallback((days: TokenWarningDays) => {
    setTokenWarningDays(days);
    try {
      window.localStorage.setItem(TOKEN_WARNING_STORAGE_KEY, String(days));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleOpenRenewalJob = useCallback((draft: JobRecord) => {
    setEditingJobIndex(null);
    setDuplicatingJobIndex(null);
    setRenewalJobDraft(draft);
    setJobModalOpen(true);
  }, []);

  // 1. Subscribe to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setAccessStatus('unauthorized');
        setJobs([]);
        setSuspensions([]);
        setAuditLogs([]);
        setMembers([]);
        setSmtpSettings(null);
        setSmtpSettingsLoaded(false);
        setVirtualMailboxes([]);
        setSavedEmails([]);
        setAccountingClients([]);
        setAccountingTaxFilings([]);
        setAccountingDebts([]);
        setBankTransactions([]);
        setBankTransactionsLoaded(false);
        setIsLoadingData(false);
      } else {
        setAccessStatus('checking');
      }
    });
    return unsubscribe;
  }, []);

  // 2. Verify office allowlist membership in real time
  useEffect(() => {
    if (!authReady || !user) return;
    const email = (user.email || '').trim().toLowerCase();

    if (!email || !user.emailVerified) {
      setAccessStatus('unauthorized');
      return;
    }

    const applyMemberDoc = (data: Record<string, unknown>) => {
      const nextRole: MemberRole = data.role === 'admin' ? 'admin' : 'staff';
      const nextMode: MemberAccessMode =
        nextRole === 'admin'
          ? 'full'
          : data.accessMode === 'restricted'
            ? 'restricted'
            : 'full';
      const rawMods = Array.isArray(data.allowedModules) ? data.allowedModules : [];
      const validSet = new Set<string>(MODULE_PERMISSION_KEYS);
      const nextMods = rawMods.filter(
        (m): m is ModulePermissionKey => typeof m === 'string' && validSet.has(m)
      );
      setUserRole(nextRole);
      setUserAccessMode(nextMode);
      setUserAllowedModules(nextMode === 'restricted' ? nextMods : []);
      setAccessStatus('authorized');
    };

    if (email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      setUserRole('admin');
      setUserAccessMode('full');
      setUserAllowedModules([]);
      setAccessStatus('authorized');
      return;
    }

    const memberId = emailToMemberId(email);
    const memberRef = doc(db, 'allowedMembers', memberId);

    // Live check so admin grant, permission update, or revocation takes effect immediately
    const unsubscribe = onSnapshot(
      memberRef,
      (snap) => {
        if (snap.exists()) {
          applyMemberDoc(snap.data() as Record<string, unknown>);
        } else {
          setAccessStatus('unauthorized');
          setUserAccessMode('full');
          setUserAllowedModules([]);
          setJobs([]);
          setSuspensions([]);
          setAuditLogs([]);
          setMembers([]);
          setSmtpSettings(null);
          setSmtpSettingsLoaded(false);
          setVirtualMailboxes([]);
          setSavedEmails([]);
          setAccountingClients([]);
          setAccountingTaxFilings([]);
          setAccountingDebts([]);
          setBankTransactions([]);
          setBankTransactionsLoaded(false);
        }
      },
      async () => {
        // Fallback single read check
        try {
          const snap = await getDoc(memberRef);
          if (snap.exists()) {
            applyMemberDoc(snap.data() as Record<string, unknown>);
          } else {
            setAccessStatus('unauthorized');
          }
        } catch {
          setAccessStatus('unauthorized');
        }
      }
    );

    return unsubscribe;
  }, [authReady, user, recheckNonce]);

  // Effective module permission helpers (mirror firestore.rules 1-to-1)
  const isFullAccess = userRole === 'admin' || userAccessMode === 'full';
  const hasModuleAccess = useCallback(
    (mod: ModulePermissionKey) => isFullAccess || userAllowedModules.includes(mod),
    [isFullAccess, userAllowedModules]
  );
  const canAccessView = useCallback(
    (view: ViewKey) => (view === 'members' ? userRole === 'admin' : hasModuleAccess(view)),
    [userRole, hasModuleAccess]
  );
  const permissionSignature = isFullAccess
    ? 'full'
    : `restricted:${[...userAllowedModules].sort().join(',')}`;

  // 3. Real-time Firestore listeners (strictly gated on auth + approved membership + module permissions)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid || accessStatus !== 'authorized') return;

    const full = permissionSignature === 'full';
    const modSet = full
      ? null
      : new Set(
          permissionSignature
            .replace(/^restricted:/, '')
            .split(',')
            .filter(Boolean)
        );
    const allowMod = (m: ModulePermissionKey) => full || Boolean(modSet?.has(m));

    const canReadJobs =
      allowMod('jobs') ||
      allowMod('suspension_stats') ||
      allowMod('accounting_clients') ||
      allowMod('accounting_tax') ||
      allowMod('accounting_debt') ||
      allowMod('bank_transactions') ||
      allowMod('dashboard');
    const canReadSusp = allowMod('suspensions') || allowMod('dashboard');
    const canReadLogs = allowMod('audit');
    const canReadMail = allowMod('mail');
    const canReadAccClients =
      allowMod('accounting_clients') ||
      allowMod('accounting_tax') ||
      allowMod('accounting_debt') ||
      allowMod('suspension_stats') ||
      allowMod('bank_transactions') ||
      allowMod('dashboard');
    const canReadAccTax = allowMod('accounting_tax');
    const canReadAccDebt = allowMod('accounting_debt') || allowMod('bank_transactions');
    const canReadBank = allowMod('bank_transactions');
    const canReadClosures =
      allowMod('suspension_stats') ||
      allowMod('accounting_clients') ||
      allowMod('accounting_tax') ||
      allowMod('accounting_debt') ||
      allowMod('dashboard');

    const unsubs: Array<() => void> = [];
    let jobsReady = !canReadJobs;
    let suspReady = !canReadSusp;
    const markDone = () => {
      if (jobsReady && suspReady) setIsLoadingData(false);
    };
    if (canReadJobs || canReadSusp) {
      setIsLoadingData(true);
    } else {
      setIsLoadingData(false);
    }

    if (!canReadJobs) setJobs([]);
    if (!canReadSusp) setSuspensions([]);
    if (!canReadLogs) setAuditLogs([]);
    if (!canReadMail) {
      setSmtpSettings(null);
      setSmtpSettingsLoaded(false);
      setVirtualMailboxes([]);
      setSavedEmails([]);
    }
    if (!canReadAccClients) setAccountingClients([]);
    if (!canReadAccTax) setAccountingTaxFilings([]);
    if (!canReadAccDebt) setAccountingDebts([]);
    if (!canReadClosures) setCompanyClosures([]);
    if (!canReadBank) {
      setBankWebhookBridgeUrl('');
      setBankTransactions([]);
      setBankTransactionsLoaded(false);
    }

    const jobsQuery = query(
      collection(db, 'jobs'),
      orderBy('updatedAt', 'desc'),
      limit(500)
    );
    const unsubJobs = canReadJobs ? onSnapshot(
      jobsQuery,
      (snapshot) => {
        const list: JobRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            mst: data.mst || '',
            ten_cty: data.ten_cty || '',
            ten_khach: data.ten_khach || '',
            fone: data.fone || '',
            nhan_vien: data.nhan_vien || '',
            loai_hs: data.loai_hs || '',
            phi: typeof data.phi === 'number' ? data.phi : 0,
            ngay_nhan: data.ngay_nhan || '',
            ngay_kt: data.ngay_kt || '',
            noi_dung: data.noi_dung || '',
            link_hs: data.link_hs || '',
            links_hs: Array.isArray(data.links_hs)
              ? data.links_hs
                  .filter(
                    (item: unknown): item is { label?: string; url?: string } =>
                      Boolean(item && typeof item === 'object' && 'url' in item)
                  )
                  .map((item: { label?: string; url?: string }) => ({
                    label: typeof item.label === 'string' ? item.label : '',
                    url: typeof item.url === 'string' ? item.url : '',
                  }))
              : undefined,
            ghi_chu: data.ghi_chu || '',
            tien_do: data.tien_do || 'Đang xử lý',
            da_thu: typeof data.da_thu === 'number' ? data.da_thu : 0,
            ngay_thu: data.ngay_thu || '',
            ghi_chu_no: data.ghi_chu_no || '',
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setJobs(list);
        jobsReady = true;
        markDone();
      },
      (error) => {
        setIsLoadingData(false);
        handleFirestoreError(error, OperationType.LIST, 'jobs');
      }
    ) : () => {};

    const suspQuery = query(
      collection(db, 'suspensions'),
      orderBy('updatedAt', 'desc'),
      limit(500)
    );
    const unsubSusp = canReadSusp ? onSnapshot(
      suspQuery,
      (snapshot) => {
        const list: SuspensionRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            id: data.id || '',
            box: data.box || '',
            mst: data.mst || '',
            ten_cty: data.ten_cty || '',
            khach: data.khach || '',
            sdt: data.sdt || '',
            ngay: data.ngay || '',
            phi: typeof data.phi === 'number' ? data.phi : 0,
            ghichu: data.ghichu || '',
            trangthai: data.trangthai || '',
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setSuspensions(list);
        suspReady = true;
        markDone();
      },
      (error) => {
        setIsLoadingData(false);
        handleFirestoreError(error, OperationType.LIST, 'suspensions');
      }
    ) : () => {};

    const logsQuery = query(
      collection(db, 'auditLogs'),
      orderBy('createdAt', 'desc'),
      limit(500)
    );
    const unsubLogs = canReadLogs ? onSnapshot(
      logsQuery,
      (snapshot) => {
        const list: AuditLogRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            action: (data.action || 'update') as AuditAction,
            module: (data.module || 'jobs') as AuditModule,
            mst: data.mst || '',
            ten_cty: data.ten_cty || '',
            summary: data.summary || '',
            actorUid: data.actorUid || '',
            actorEmail: data.actorEmail || '',
            actorName: data.actorName || '',
            createdAtMs: tsToMs(data.createdAt),
          };
        });
        setAuditLogs(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'auditLogs');
      }
    ) : () => {};

    const smtpSettingsRef = doc(db, 'appSettings', 'smtpDev');
    const unsubSmtpSettings = canReadMail ? onSnapshot(
      smtpSettingsRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setSmtpSettings({
            apiKey: data.apiKey || '',
            brevoApiKey: data.brevoApiKey || '',
            brevoProxyUrl: data.brevoProxyUrl || '',
            defaultDomain: data.defaultDomain || 'dulieu.io.vn',
            defaultPassword: data.defaultPassword || 'Misa1601*',
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            updatedAtMs: tsToMs(data.updatedAt),
          });
        } else {
          setSmtpSettings(null);
        }
        setSmtpSettingsLoaded(true);
      },
      (error) => {
        setSmtpSettingsLoaded(true);
        handleFirestoreError(error, OperationType.GET, 'appSettings/smtpDev');
      }
    ) : () => {};

    const bankWebhookSettingsRef = doc(db, 'appSettings', 'bankWebhook');
    const unsubBankWebhookSettings = canReadBank ? onSnapshot(
      bankWebhookSettingsRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setBankWebhookBridgeUrl(typeof data.bridgeUrl === 'string' ? data.bridgeUrl : '');
        } else {
          setBankWebhookBridgeUrl('');
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, 'appSettings/bankWebhook');
      }
    ) : () => {};

    const appearanceSettingsRef = doc(db, 'appSettings', 'appearance');
    const unsubAppearanceSettings = onSnapshot(
      appearanceSettingsRef,
      (snap) => {
        const next = snap.exists()
          ? sanitizeAppearanceSettings({
              ...(snap.data() as Partial<AppearanceSettings>),
              updatedAtMs: tsToMs(snap.data().updatedAt),
            })
          : DEFAULT_APPEARANCE_SETTINGS;
        setSavedAppearance(next);
        saveCachedAppearanceSettings(next);
        if (!appearanceDrawerOpenRef.current) {
          setActiveAppearance(next);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, 'appSettings/appearance');
      }
    );

    const mailboxesQuery = query(
      collection(db, 'virtualMailboxes'),
      orderBy('updatedAt', 'desc'),
      limit(200)
    );
    const unsubMailboxes = canReadMail ? onSnapshot(
      mailboxesQuery,
      (snapshot) => {
        const list: VirtualMailbox[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            address: data.address || '',
            prefix: data.prefix || '',
            domain: data.domain || 'dulieu.io.vn',
            accountId: data.accountId || '',
            inboxId: data.inboxId || '',
            companyName: data.companyName || '',
            note: data.note || '',
            pinned: Boolean(data.pinned),
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            createdAtMs: tsToMs(data.createdAt),
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setVirtualMailboxes(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'virtualMailboxes');
      }
    ) : () => {};

    const savedEmailsQuery = query(
      collection(db, 'savedEmails'),
      orderBy('savedAt', 'desc'),
      limit(300)
    );
    const unsubSavedEmails = canReadMail ? onSnapshot(
      savedEmailsQuery,
      (snapshot) => {
        const list: SavedEmailRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            smtpMessageId: data.smtpMessageId || '',
            mailboxAddress: data.mailboxAddress || '',
            mst: data.mst || '',
            companyName: data.companyName || '',
            fromName: data.fromName || '',
            fromAddress: data.fromAddress || '',
            subject: data.subject || '(Không có tiêu đề)',
            receivedAtIso: data.receivedAtIso || '',
            textContent: data.textContent || '',
            htmlContent: data.htmlContent || '',
            otpCodes: Array.isArray(data.otpCodes) ? data.otpCodes : [],
            attachmentNames: Array.isArray(data.attachmentNames) ? data.attachmentNames : [],
            note: data.note || '',
            sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
            savedByUid: data.savedByUid || '',
            savedByEmail: data.savedByEmail || '',
            savedByName: data.savedByName || '',
            savedAtMs: tsToMs(data.savedAt),
          };
        });
        setSavedEmails(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'savedEmails');
      }
    ) : () => {};

    const accountingClientsQuery = query(
      collection(db, 'accountingClients'),
      orderBy('updatedAt', 'desc'),
      limit(1000)
    );
    const unsubAccountingClients = canReadAccClients ? onSnapshot(
      accountingClientsQuery,
      (snapshot) => {
        const list: AccountingClient[] = snapshot.docs.map((d) => {
          const data = d.data();
          const rawAccounts = Array.isArray(data.web_accounts)
            ? (data.web_accounts as Array<Partial<AccountingWebAccount>>)
                .filter((acc) => Boolean(acc && typeof acc === 'object'))
                .map((acc) => ({
                  id: typeof acc.id === 'string' ? acc.id : '',
                  nhom: (acc.nhom || 'Khác') as AccountingWebAccount['nhom'],
                  ten_trang: typeof acc.ten_trang === 'string' ? acc.ten_trang : '',
                  url: typeof acc.url === 'string' ? acc.url : '',
                  ten_dang_nhap:
                    typeof acc.ten_dang_nhap === 'string' ? acc.ten_dang_nhap : '',
                  mat_khau: typeof acc.mat_khau === 'string' ? acc.mat_khau : '',
                  ma_pin: typeof acc.ma_pin === 'string' ? acc.ma_pin : '',
                  ghi_chu: typeof acc.ghi_chu === 'string' ? acc.ghi_chu : '',
                }))
            : [];
          return {
            docId: d.id,
            mst: data.mst || '',
            ten_cty: data.ten_cty || '',
            ten_khach: data.ten_khach || '',
            sdt: data.sdt || '',
            email: data.email || '',
            dia_chi: data.dia_chi || '',
            nhan_vien: data.nhan_vien || '',
            trang_thai: (data.trang_thai || 'Đang phục vụ') as AccountingClientStatus,
            ngay_bat_dau: data.ngay_bat_dau || '',
            tam_ngung_tu: data.tam_ngung_tu || '',
            tam_ngung_den: data.tam_ngung_den || '',
            ngay_hoat_dong_lai: data.ngay_hoat_dong_lai || '',
            ngay_giai_the: data.ngay_giai_the || '',
            ly_do_ngung: data.ly_do_ngung || '',
            ky_ke_khai: (data.ky_ke_khai === 'Tháng'
              ? 'Tháng'
              : 'Quý') as AccountingFilingCycle,
            chu_ky_phi: (data.chu_ky_phi === 'Tháng'
              ? 'Tháng'
              : 'Quý') as AccountingFilingCycle,
            phi_dich_vu: typeof data.phi_dich_vu === 'number' ? data.phi_dich_vu : 0,
            custom_tax_types: Array.isArray(data.custom_tax_types)
              ? data.custom_tax_types.filter((x: unknown): x is string => typeof x === 'string')
              : [],
            ghi_chu: data.ghi_chu || '',
            drive_link: data.drive_link || '',
            token_code: data.token_code || '',
            token_nha_cung_cap: data.token_nha_cung_cap || '',
            token_serial: data.token_serial || '',
            token_pin: data.token_pin || '',
            token_ngay_cap: data.token_ngay_cap || '',
            token_ngay_het_han: data.token_ngay_het_han || '',
            token_noi_giu: (data.token_noi_giu ?? '') as TokenHolderType,
            token_ghi_chu: data.token_ghi_chu || '',
            web_accounts: rawAccounts,
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setAccountingClients(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'accountingClients');
      }
    ) : () => {};

    const accountingTaxQuery = query(
      collection(db, 'accountingTaxFilings'),
      orderBy('updatedAt', 'desc'),
      limit(500)
    );
    const unsubAccountingTax = canReadAccTax ? onSnapshot(
      accountingTaxQuery,
      (snapshot) => {
        const list: AccountingTaxFiling[] = snapshot.docs.map((d) => {
          const data = d.data();
          const rawItems = Array.isArray(data.items)
            ? (data.items as Array<Partial<AccountingTaxItem>>)
                .filter((it) => Boolean(it && typeof it === 'object'))
                .map((it) => ({
                  code: typeof it.code === 'string' ? it.code : '',
                  label: typeof it.label === 'string' ? it.label : '',
                  status: (it.status || 'chua_lam') as AccountingTaxItem['status'],
                  ngay_nop: typeof it.ngay_nop === 'string' ? it.ngay_nop : '',
                  so_tien_thue:
                    typeof it.so_tien_thue === 'number' ? it.so_tien_thue : 0,
                  ghi_chu: typeof it.ghi_chu === 'string' ? it.ghi_chu : '',
                }))
            : [];
          return {
            docId: d.id,
            clientId: data.clientId || '',
            mst: data.mst || '',
            ten_cty: data.ten_cty || '',
            periodType: (data.periodType || 'quarter') as TaxFilingPeriodType,
            periodKey: data.periodKey || '',
            year: typeof data.year === 'number' ? data.year : new Date().getFullYear(),
            periodNumber: typeof data.periodNumber === 'number' ? data.periodNumber : 0,
            nhan_vien: data.nhan_vien || '',
            items: rawItems,
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setAccountingTaxFilings(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'accountingTaxFilings');
      }
    ) : () => {};

    const accountingDebtsQuery = query(
      collection(db, 'accountingDebts'),
      orderBy('updatedAt', 'desc'),
      limit(2000)
    );
    const unsubAccountingDebts = canReadAccDebt ? onSnapshot(
      accountingDebtsQuery,
      (snapshot) => {
        const list: AccountingDebt[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            clientId: data.clientId || '',
            mst: data.mst || '',
            ten_cty: data.ten_cty || '',
            ten_khach: data.ten_khach || '',
            sdt: data.sdt || '',
            nhan_vien: data.nhan_vien || '',
            periodType: data.periodType === 'month' ? 'month' : 'quarter',
            periodKey: data.periodKey || '',
            periodLabel: data.periodLabel || '',
            han_thu: data.han_thu || '',
            phi_dinh_ky: typeof data.phi_dinh_ky === 'number' ? data.phi_dinh_ky : 0,
            phi_phat_sinh: typeof data.phi_phat_sinh === 'number' ? data.phi_phat_sinh : 0,
            tong_phi: typeof data.tong_phi === 'number' ? data.tong_phi : 0,
            da_thu: typeof data.da_thu === 'number' ? data.da_thu : 0,
            ngay_thu: data.ngay_thu || '',
            trang_thai: (data.trang_thai || 'Chưa thu') as AccountingDebtStatus,
            ghi_chu: data.ghi_chu || '',
            invoice_link: data.invoice_link || '',
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setAccountingDebts(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'accountingDebts');
      }
    ) : () => {};

    const bankTxQuery = query(
      collection(db, 'bankTransactions'),
      orderBy('transactedAt', 'desc'),
      limit(500)
    );
    const unsubBankTransactions = canReadBank ? onSnapshot(
      bankTxQuery,
      (snapshot) => {
        const list: BankTransaction[] = snapshot.docs.map((d) => {
          const data = d.data();
          const rawAllocations = Array.isArray(data.allocations)
            ? (data.allocations as Array<Partial<BankAllocationItem>>)
                .filter((al) => Boolean(al && typeof al === 'object'))
                .map((al) => ({
                  targetType:
                    al.targetType === 'job' ? ('job' as const) : ('accounting_debt' as const),
                  targetId: typeof al.targetId === 'string' ? al.targetId : '',
                  mst: typeof al.mst === 'string' ? al.mst : '',
                  ten_cty: typeof al.ten_cty === 'string' ? al.ten_cty : '',
                  label: typeof al.label === 'string' ? al.label : '',
                  allocatedAmount:
                    typeof al.allocatedAmount === 'number' ? al.allocatedAmount : 0,
                }))
            : [];
          return {
            docId: d.id,
            eventId: data.eventId || d.id,
            transactionId: data.transactionId || d.id,
            eventType: data.eventType || 'transaction.received',
            amount: typeof data.amount === 'number' ? data.amount : 0,
            content: data.content || '',
            reference: data.reference || '',
            accountNumber: data.accountNumber || '',
            transactedAt: data.transactedAt || '',
            receivedAtIso: data.receivedAtIso || '',
            isTest: Boolean(data.isTest),
            signatureVerified: Boolean(data.signatureVerified),
            detectedMst: data.detectedMst || '',
            detectedCode: data.detectedCode || '',
            status: (data.status || 'pending') as BankTransactionStatus,
            allocations: rawAllocations,
            reconciledNote: data.reconciledNote || '',
            reconciledByUid: data.reconciledByUid || '',
            reconciledByEmail: data.reconciledByEmail || '',
            reconciledByName: data.reconciledByName || '',
            reconciledAtIso: data.reconciledAtIso || '',
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            createdAtMs: tsToMs(data.createdAt),
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setBankTransactions(list);
        setBankTransactionsLoaded(true);
      },
      (error) => {
        setBankTransactionsLoaded(true);
        handleFirestoreError(error, OperationType.LIST, 'bankTransactions');
      }
    ) : () => {};

    const companyClosuresQuery = query(
      collection(db, 'companyClosures'),
      orderBy('updatedAt', 'desc'),
      limit(500)
    );
    const unsubCompanyClosures = canReadClosures ? onSnapshot(
      companyClosuresQuery,
      (snapshot) => {
        const list: CompanyClosureRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          const outcome: CompanyClosureOutcome =
            data.outcome === 'da_giai_the' || data.outcome === 'bo_luon'
              ? data.outcome
              : 'dang_giai_the';
          return {
            docId: d.id,
            mst: data.mst || '',
            ten_cty: data.ten_cty || '',
            outcome,
            effectiveDate: data.effectiveDate || '',
            note: data.note || '',
            updatedByEmail: data.updatedByEmail || '',
            updatedByName: data.updatedByName || '',
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setCompanyClosures(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'companyClosures');
      }
    ) : () => {};

    unsubs.push(
      unsubJobs,
      unsubSusp,
      unsubLogs,
      unsubSmtpSettings,
      unsubBankWebhookSettings,
      unsubAppearanceSettings,
      unsubMailboxes,
      unsubSavedEmails,
      unsubAccountingClients,
      unsubAccountingTax,
      unsubAccountingDebts,
      unsubBankTransactions,
      unsubCompanyClosures
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, accessStatus, permissionSignature]);

  // 4. Admin-only real-time listener for allowedMembers
  useEffect(() => {
    if (!authReady || !uid || accessStatus !== 'authorized' || userRole !== 'admin') {
      setMembers([]);
      return;
    }

    const membersQuery = query(
      collection(db, 'allowedMembers'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsub = onSnapshot(
      membersQuery,
      (snapshot) => {
        const list: AllowedMember[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            email: data.email || '',
            displayName: data.displayName || '',
            role: data.role === 'admin' ? 'admin' : 'staff',
            accessMode:
              data.role === 'admin'
                ? 'full'
                : data.accessMode === 'restricted'
                  ? 'restricted'
                  : 'full',
            allowedModules: Array.isArray(data.allowedModules)
              ? data.allowedModules.filter((m: unknown): m is ModulePermissionKey =>
                  typeof m === 'string' && MODULE_PERMISSION_KEYS.includes(m as ModulePermissionKey)
                )
              : [],
            addedByUid: data.addedByUid || '',
            addedByEmail: data.addedByEmail || '',
            createdAtMs: tsToMs(data.createdAt),
            updatedAtMs: tsToMs(data.updatedAt),
          };
        });
        setMembers(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'allowedMembers');
      }
    );

    return unsub;
  }, [authReady, uid, accessStatus, userRole]);

  // Redirect user away from any view they are no longer permitted to access
  useEffect(() => {
    if (accessStatus !== 'authorized') return;
    if (!canAccessView(activeView)) {
      const firstAllowed = MODULE_PERMISSION_KEYS.find((k) => canAccessView(k));
      if (firstAllowed) {
        setActiveView(firstAllowed);
      }
    }
  }, [accessStatus, activeView, canAccessView]);

  useEffect(() => {
    return subscribeDriveSession((session) => {
      setDriveAccessToken(session.accessToken);
      setDriveAccountEmail(session.account?.email || null);
    });
  }, []);

  // Auth Actions
  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogleBasic();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `Tên miền "${window.location.hostname}" chưa được thêm vào danh sách tên miền cho phép (Authorized domains) trong Firebase Authentication.`
        );
      } else {
        setAuthError('Không thể đăng nhập bằng Google lúc này. Vui lòng thử lại.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleConnectGoogleDrive = useCallback(async () => {
    setIsConnectingDrive(true);
    try {
      // Do not pass loginHint so Google always lets the user pick any Google Drive account
      // independently from the main app login account.
      const { accessToken, account } = await signInWithGoogleAndDrive();
      if (accessToken) {
        pushToast(
          'Đã kết nối Google Drive thành công',
          'success',
          account.email ? `Tài khoản Drive: ${account.email}` : undefined
        );
      } else {
        pushToast(
          'Chưa nhận được quyền truy cập Google Drive',
          'warning',
          'Vui lòng chọn tài khoản Google và đồng ý cấp quyền Drive.'
        );
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        pushToast('Đã hủy kết nối Google Drive', 'info');
      } else {
        pushToast(
          'Không thể kết nối Google Drive',
          'error',
          err instanceof Error ? err.message : undefined
        );
      }
    } finally {
      setIsConnectingDrive(false);
    }
  }, [pushToast]);

  const handleDisconnectGoogleDrive = useCallback(async () => {
    const prevEmail = driveAccountEmail;
    await disconnectGoogleDrive();
    pushToast(
      'Đã đăng xuất khỏi Google Drive',
      'info',
      prevEmail
        ? `Đã ngắt kết nối ${prevEmail}. Phiên đăng nhập hệ thống vẫn được giữ nguyên.`
        : 'Phiên đăng nhập hệ thống vẫn được giữ nguyên.'
    );
  }, [driveAccountEmail, pushToast]);

  const handleSignOut = useCallback(async () => {
    await disconnectGoogleDrive();
    await signOut(auth);
    setActiveView('dashboard');
  }, []);

  const handleOpenAppearance = useCallback(() => {
    setAppearanceDrawerOpen(true);
  }, []);

  const handleCloseMobileMenu = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  const handlePrefetchView = useCallback((view: ViewKey) => {
    void VIEW_PREFETCHERS[view]?.();
  }, []);

  const handlePrefetchAppearance = useCallback(() => {
    void loadAppearanceSettingsDrawer();
  }, []);

  // Derived Cross-Module Company Directory for MST / Name auto-suggest
  const companyDirectory = useMemo<CompanyDirectoryEntry[]>(() => {
    const map = new Map<string, CompanyDirectoryEntry>();

    jobs.forEach((j) => {
      const key = (j.mst || '').trim();
      if (!key) return;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          mst: key,
          ten_cty: j.ten_cty?.trim() || '',
          ten_khach: j.ten_khach?.trim() || '',
          sdt: j.fone?.trim() || '',
          source: 'jobs',
        });
      } else {
        map.set(key, {
          ...existing,
          ten_cty: j.ten_cty?.trim() || existing.ten_cty,
          ten_khach: j.ten_khach?.trim() || existing.ten_khach,
          sdt: j.fone?.trim() || existing.sdt,
        });
      }
    });

    suspensions.forEach((s) => {
      const key = (s.mst || '').trim();
      if (!key) return;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          mst: key,
          ten_cty: s.ten_cty?.trim() || '',
          ten_khach: s.khach?.trim() || '',
          sdt: s.sdt?.trim() || '',
          source: 'suspensions',
        });
      } else {
        map.set(key, {
          mst: key,
          ten_cty: existing.ten_cty || s.ten_cty?.trim() || '',
          ten_khach: existing.ten_khach || s.khach?.trim() || '',
          sdt: existing.sdt || s.sdt?.trim() || '',
          source: existing.source === 'jobs' ? 'both' : existing.source,
        });
      }
    });

    accountingClients.forEach((c) => {
      const key = (c.mst || '').trim();
      if (!key) return;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          mst: key,
          ten_cty: c.ten_cty?.trim() || '',
          ten_khach: c.ten_khach?.trim() || '',
          sdt: c.sdt?.trim() || '',
          source: 'accounting',
        });
      } else {
        map.set(key, {
          mst: key,
          ten_cty: existing.ten_cty || c.ten_cty?.trim() || '',
          ten_khach: existing.ten_khach || c.ten_khach?.trim() || '',
          sdt: existing.sdt || c.sdt?.trim() || '',
          source: 'both',
        });
      }
    });

    return Array.from(map.values()).sort((a, b) =>
      a.ten_cty.localeCompare(b.ten_cty, 'vi')
    );
  }, [jobs, suspensions, accountingClients]);

  const needsStorageStats = activeView === 'dashboard' || activeView === 'mail';
  const firebaseStorageStats = useMemo(() => {
    if (!needsStorageStats) return null;
    return computeFirebaseStorageStats({
      jobs,
      suspensions,
      savedEmails,
      virtualMailboxes,
      auditLogs,
      members,
      smtpSettings,
      accountingClients,
      accountingTaxFilings,
      accountingDebts,
      bankTransactions,
    });
  }, [
    needsStorageStats,
    jobs,
    suspensions,
    savedEmails,
    virtualMailboxes,
    auditLogs,
    members,
    smtpSettings,
    accountingClients,
    accountingTaxFilings,
    accountingDebts,
    bankTransactions,
  ]);

  const nonBootstrapMembersCount = useMemo(
    () =>
      members.filter(
        (m) => m.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      ).length,
    [members]
  );

  const staffSuggestions = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.nhan_vien?.trim()) set.add(j.nhan_vien.trim());
    });
    accountingClients.forEach((c) => {
      if (c.nhan_vien?.trim()) set.add(c.nhan_vien.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [jobs, accountingClients]);

  const tokenLocationSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const add = (val: string) => {
      const clean = val.trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(clean);
    };
    TOKEN_HOLDER_OPTIONS.forEach(add);
    accountingClients.forEach((c) => {
      if (c.token_noi_giu) add(c.token_noi_giu);
    });
    return list;
  }, [accountingClients]);

  const profileTypeSuggestions = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.loai_hs?.trim()) set.add(j.loai_hs.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [jobs]);

  const suspensionStatusSuggestions = useMemo(() => {
    const set = new Set<string>();
    suspensions.forEach((s) => {
      if (s.trangthai?.trim()) set.add(s.trangthai.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [suspensions]);

  const urgentDeadlinesCount = useMemo(
    () =>
      jobs.filter((job) => {
        const info = getDeadlineInfo(job);
        return info.level === 'overdue' || info.level === 'soon';
      }).length,
    [jobs]
  );

  const companyDispositionMap = useMemo(
    () => buildCompanyDispositionMap(jobs, accountingClients, companyClosures),
    [jobs, accountingClients, companyClosures]
  );

  const suspensionStatsOverview = useMemo(() => {
    const summaries = buildSuspensionCompanySummaries(
      extractSuspensionJobs(jobs),
      suspensionWarningDays
    );
    const activeSummaries = summaries.filter((g) => {
      const nm = g.mst ? normalizeMst(g.mst) : '';
      return !(nm && companyDispositionMap.get(nm)?.stopsSuspensionAlerts);
    });
    return {
      mstCount: activeSummaries.length,
      alertsCount: activeSummaries.filter((g) => g.expiryAlert.needsContact).length,
    };
  }, [jobs, suspensionWarningDays, companyDispositionMap]);

  const accountingSidebarOverview = useMemo(() => {
    const tokenAlertsCount = accountingClients.filter(
      (c) => computeTokenExpiryAlert(c.token_ngay_het_han, tokenWarningDays).needsAttention
    ).length;

    const currentQuarter = getDefaultTaxPeriod('quarter');
    const filingsByClient = new Map<string, AccountingTaxFiling>();
    accountingTaxFilings.forEach((f) => {
      if (f.periodKey === currentQuarter.periodKey) {
        filingsByClient.set(f.clientId, f);
      }
    });
    const linkedSuspMap = buildLinkedSuspensionMap(jobs, suspensionWarningDays);
    const coreQuarterCodes = ['GTGT', 'TNCN', 'TNDN'];
    const taxPendingCount = accountingClients.filter((c) => {
      if (!c.docId) return false;
      const nm = normalizeMst(c.mst);
      const taxEval = evaluateClientTaxPeriodStatus(
        c,
        nm ? linkedSuspMap.get(nm) || null : null,
        'quarter',
        currentQuarter.year,
        currentQuarter.periodNumber,
        suspensionWarningDays,
        nm ? companyDispositionMap.get(nm) || null : null
      );
      if (!taxEval.mustFile) return false;
      const filing = filingsByClient.get(c.docId);
      if (!filing) return true;
      const byCode = new Map(filing.items.map((it) => [it.code, it]));
      return coreQuarterCodes.some(
        (code) => !isTaxItemComplete(byCode.get(code)?.status || 'chua_lam')
      );
    }).length;

    const unifiedDebts = buildUnifiedAccountingDebts(
      accountingClients,
      accountingDebts,
      jobs
    );
    const debtCount = unifiedDebts.filter((item) => item.con_no > 0).length;

    return {
      clientsCount: accountingClients.length,
      tokenAlertsCount,
      taxPendingCount,
      debtCount,
    };
  }, [
    accountingClients,
    accountingTaxFilings,
    accountingDebts,
    jobs,
    tokenWarningDays,
    suspensionWarningDays,
    companyDispositionMap,
  ]);

  const bankPendingCount = useMemo(
    () => bankTransactions.filter((t) => t.status === 'pending').length,
    [bankTransactions]
  );

  const knownMstsForBankRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const set = new Set<string>();
    accountingClients.forEach((c) => {
      if (c.mst) set.add(c.mst);
    });
    accountingDebts.forEach((d) => {
      if (d.mst) set.add(d.mst);
    });
    jobs.forEach((j) => {
      if (j.mst) set.add(j.mst);
    });
    knownMstsForBankRef.current = set;
  }, [accountingClients, accountingDebts, jobs]);

  const bankTxDocIdsRef = useRef<Set<string>>(new Set());
  const bankTxTransactionIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    bankTxDocIdsRef.current = new Set(bankTransactions.map((t) => t.docId));
    bankTxTransactionIdsRef.current = new Set(
      bankTransactions.map((t) => t.transactionId).filter(Boolean)
    );
  }, [bankTransactions]);

  const handleBankEventsImported = useCallback(
    async (events: NormalizedBankWebhookEvent[]): Promise<number> => {
      if (!user || !events.length) return 0;
      const existingIds = new Set(bankTxDocIdsRef.current);
      const existingTxIds = new Set(bankTxTransactionIdsRef.current);
      const added = await syncBankWebhookEventsToFirestore(
        user,
        events,
        existingIds,
        knownMstsForBankRef.current,
        existingTxIds
      );
      return added;
    },
    [user]
  );

  const handleSaveBankWebhookBridgeUrl = useCallback(
    async (bridgeUrl: string) => {
      if (!user) return;
      await saveBankWebhookSettingsDoc(user, bridgeUrl);
    },
    [user]
  );

  const handleSyncBankInbox = useCallback(
    async (silent = false): Promise<number> => {
      if (!user || accessStatus !== 'authorized') return 0;
      setIsSyncingBankInbox(true);
      try {
        const res = await fetchBankWebhookInbox(bankWebhookBridgeUrl);
        const added = await handleBankEventsImported(res.events);
        if (!silent) {
          if (added > 0) {
            pushToast(
              `Đã đồng bộ ${added} giao dịch ngân hàng mới`,
              'success',
              'Vui lòng kiểm tra và xác nhận đối soát công nợ.'
            );
          } else if (res.apiSyncError) {
            pushToast(
              'Đồng bộ API BankOpenAPI gặp lỗi',
              'warning',
              `${res.apiSyncError}. Kiểm tra lại BANKOPENAPI_API_KEY trong Cloudflare Secrets.`
            );
          } else if (res.kvBound === false && !res.apiKeyConfigured) {
            pushToast(
              'Hộp thư cầu nối đang trống (chưa gắn KV BANK_INBOX)',
              'warning',
              'Cloudflare Worker chưa gắn bộ nhớ KV BANK_INBOX và chưa có BANKOPENAPI_API_KEY nên giao dịch nhận trước đó sẽ bị mất khi Worker ngủ. Mở "Cấu hình & Test Webhook" để xem hướng dẫn.'
            );
          } else {
            pushToast(
              'Chưa có giao dịch mới trên cầu nối',
              'info',
              !res.apiKeyConfigured
                ? 'Nếu giao dịch đã về BankOpenAPI từ trước, hãy thêm BANKOPENAPI_API_KEY (boa_live_...) vào Cloudflare Worker hoặc dùng tab Nhập JSON.'
                : 'Tất cả giao dịch mới nhất từ BankOpenAPI đã có trong danh sách.'
            );
          }
        } else if (added > 0) {
          pushToast(
            `Có ${added} giao dịch mới từ BankOpenAPI`,
            'info',
            'Mở mục Giao dịch Ngân hàng để đối soát công nợ.'
          );
        }
        return added;
      } catch (err) {
        if (!silent) {
          pushToast(
            'Không thể đồng bộ hộp thư Webhook',
            'error',
            err instanceof Error ? err.message : undefined
          );
        }
        return 0;
      } finally {
        setIsSyncingBankInbox(false);
      }
    },
    [user, accessStatus, bankWebhookBridgeUrl, handleBankEventsImported, pushToast]
  );

  // Auto-sync verified webhook inbox once after login + whenever switching to bank_transactions
  const didInitialBankSyncRef = useRef(false);
  useEffect(() => {
    if (!authReady || !user || accessStatus !== 'authorized' || !bankTransactionsLoaded) {
      return;
    }
    if (!didInitialBankSyncRef.current) {
      didInitialBankSyncRef.current = true;
      void handleSyncBankInbox(true);
    }
  }, [authReady, user, accessStatus, bankTransactionsLoaded, handleSyncBankInbox]);

  useEffect(() => {
    if (
      activeView === 'bank_transactions' &&
      canAccessView('bank_transactions') &&
      accessStatus === 'authorized' &&
      bankTransactionsLoaded
    ) {
      void handleSyncBankInbox(true);
    }
  }, [activeView, accessStatus, bankTransactionsLoaded, handleSyncBankInbox]);

  const handleConfirmBankReconcile = useCallback(
    async (
      tx: BankTransaction,
      payload: {
        allocations: Array<{
          item: BankAllocationItem;
          accountingDebt?: AccountingDebt;
          job?: JobRecord;
          autoCompleteJobIfPaid: boolean;
        }>;
        reconciledNote: string;
        detectedMst: string;
        detectedCode: string;
      }
    ) => {
      if (!user) return;
      await reconcileBankTransactionDoc(user, tx, payload);
      const totalAllocated = payload.allocations.reduce(
        (s, a) => s + a.item.allocatedAmount,
        0
      );
      pushToast(
        'Đã xác nhận đối soát & gạch công nợ',
        'success',
        `Đã phân bổ ${formatFee(totalAllocated)} đ vào ${payload.allocations.length} khoản công nợ.`
      );
    },
    [user, pushToast]
  );

  const handleMarkBankIgnored = useCallback(
    async (tx: BankTransaction, note: string) => {
      if (!user) return;
      await markBankTransactionIgnoredDoc(user, tx, note);
      pushToast('Đã chuyển giao dịch sang mục Bỏ qua', 'info');
    },
    [user, pushToast]
  );

  const handleRestoreBankPending = useCallback(
    async (tx: BankTransaction) => {
      if (!user) return;
      try {
        await restoreBankTransactionPendingDoc(user, tx);
        pushToast('Đã khôi phục giao dịch về Chờ đối soát', 'success');
      } catch {
        pushToast('Không thể khôi phục giao dịch', 'error');
      }
    },
    [user, pushToast]
  );

  const handleDeleteBankTransaction = useCallback(
    async (tx: BankTransaction) => {
      if (!user) return;
      setDialog({
        isOpen: true,
        title: tx.isTest ? 'Xóa giao dịch thử nghiệm?' : 'Xóa bản ghi giao dịch ngân hàng?',
        message: `Bạn có chắc muốn xóa giao dịch ${tx.transactionId} (${formatFee(tx.amount)} đ)? Thao tác này không làm thay đổi công nợ đã gạch trước đó.`,
        tone: 'danger',
        buttons: [
          { label: 'Hủy', variant: 'secondary' },
          {
            label: 'Xóa bản ghi',
            variant: 'danger',
            onClick: async () => {
              try {
                await deleteBankTransactionDoc(user, tx);
                pushToast('Đã xóa bản ghi giao dịch', 'success');
              } catch {
                pushToast('Không thể xóa giao dịch', 'error');
              }
            },
          },
        ],
      });
    },
    [user, pushToast]
  );

  // CRUD Handlers — Jobs
  const handleSaveJob = async (entry: JobRecord) => {
    if (!user) return;
    setJobModalOpen(false);
    const target = editingJobIndex !== null ? jobs[editingJobIndex] : null;
    const wasDuplicate = editingJobIndex === null && duplicatingJobIndex !== null;
    const wasRenewal =
      editingJobIndex === null && duplicatingJobIndex === null && renewalJobDraft !== null;
    setEditingJobIndex(null);
    setDuplicatingJobIndex(null);
    setRenewalJobDraft(null);

    try {
      if (target?.docId) {
        await updateJobDoc(user, target.docId, entry);
        pushToast('Đã cập nhật hồ sơ', 'success', `MST ${entry.mst} · ${entry.ten_cty}`);
      } else {
        await createJobDoc(user, entry);
        pushToast(
          wasRenewal
            ? 'Đã tạo hồ sơ gia hạn tạm ngưng'
            : wasDuplicate
            ? 'Đã nhân bản hồ sơ mới'
            : 'Đã thêm hồ sơ mới',
          'success',
          `MST ${entry.mst} · ${entry.ten_cty}`
        );
      }
    } catch {
      pushToast('Không thể lưu hồ sơ', 'error', 'Vui lòng kiểm tra kết nối hoặc quyền truy cập.');
    }
  };

  const handleInlineProgressChange = async (
    originalIndex: number,
    nextProgress: JobProgress
  ) => {
    if (!user) return;
    const target = jobs[originalIndex];
    if (!target?.docId) return;
    try {
      await updateJobProgressDoc(user, target, nextProgress);
      if (nextProgress === 'Đã trả KQ') {
        pushToast(
          'Đã chuyển sang Đã trả KQ (chưa thu phí)',
          'warning',
          `${target.ten_cty} · Phí dịch vụ được tính vào Công nợ tồn đọng cho đến khi Hoàn thành.`
        );
      } else if (nextProgress === 'Ghi công nợ') {
        pushToast(
          'Đã chuyển sang Ghi công nợ',
          'warning',
          `${target.ten_cty} · Đã hiển thị trên mục Công nợ tồn đọng ở Tổng quan.`
        );
      } else if (nextProgress === 'Hoàn thành') {
        pushToast(
          'Đã hoàn thành & xác nhận thu tiền',
          'success',
          `${target.ten_cty} → Hoàn thành`
        );
      } else {
        pushToast('Đã cập nhật tiến độ', 'success', `${target.ten_cty} → ${nextProgress}`);
      }
    } catch {
      pushToast('Không thể cập nhật tiến độ', 'error');
    }
  };

  const handleRecordDebtPayment = async (payload: {
    da_thu: number;
    ngay_thu: string;
    ghi_chu_no: string;
    nextProgress: JobProgress;
    addedAmount: number;
  }) => {
    if (!user || debtPaymentJobIndex === null) return;
    const target = jobs[debtPaymentJobIndex];
    if (!target?.docId) return;
    await recordJobPaymentDoc(user, target, payload);
    if (!isDebtProgress(payload.nextProgress)) {
      pushToast(
        'Đã thu đủ & tất toán công nợ',
        'success',
        `${target.ten_cty} → ${payload.nextProgress}`
      );
    } else if (payload.addedAmount > 0) {
      pushToast(
        `Đã ghi nhận thu ${formatFee(payload.addedAmount)} VNĐ`,
        'success',
        `${target.ten_cty} · Tiếp tục theo dõi phần công nợ còn lại.`
      );
    } else {
      pushToast(
        'Đã cập nhật ghi chú công nợ',
        'info',
        target.ten_cty
      );
    }
  };

  const handleDeleteJob = (originalIndex: number) => {
    if (!user) return;
    const target = jobs[originalIndex];
    if (!target?.docId) return;
    setDialog({
      isOpen: true,
      title: 'Xác nhận xóa hồ sơ công việc',
      message: `Bạn có chắc chắn muốn xóa hồ sơ của "${target.ten_cty}" (MST: ${target.mst})?\nThao tác xóa sẽ được tự động ghi lại trong Lịch sử thao tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Xóa hồ sơ',
          variant: 'danger',
          onClick: async () => {
            try {
              await deleteJobDoc(user, target);
              pushToast('Đã xóa hồ sơ công việc', 'info', `MST ${target.mst}`);
            } catch {
              pushToast('Không thể xóa hồ sơ', 'error');
            }
          },
        },
      ],
    });
  };

  // CRUD Handlers — Suspensions
  const handleSaveSuspension = async (entry: SuspensionRecord) => {
    if (!user) return;
    setSuspensionModalOpen(false);
    const target =
      editingSuspensionIndex !== null ? suspensions[editingSuspensionIndex] : null;
    setEditingSuspensionIndex(null);

    try {
      if (target?.docId) {
        await updateSuspensionDoc(user, target.docId, entry);
        pushToast('Đã cập nhật công ty tạm ngưng', 'success', `MST ${entry.mst}`);
      } else {
        await createSuspensionDoc(user, entry);
        pushToast('Đã thêm công ty tạm ngưng', 'success', `MST ${entry.mst}`);
      }
    } catch {
      pushToast('Không thể lưu dữ liệu tạm ngưng', 'error');
    }
  };

  const handleDeleteSuspension = (originalIndex: number) => {
    if (!user) return;
    const target = suspensions[originalIndex];
    if (!target?.docId) return;
    setDialog({
      isOpen: true,
      title: 'Xác nhận xóa công ty tạm ngưng',
      message: `Bạn có chắc chắn muốn xóa "${target.ten_cty}" (MST: ${target.mst})?\nThao tác xóa sẽ được ghi lại trong Lịch sử thao tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Xóa bản ghi',
          variant: 'danger',
          onClick: async () => {
            try {
              await deleteSuspensionDoc(user, target);
              pushToast('Đã xóa công ty tạm ngưng', 'info', `MST ${target.mst}`);
            } catch {
              pushToast('Không thể xóa bản ghi', 'error');
            }
          },
        },
      ],
    });
  };

  // Import JSON Handlers (Seamless migration from old database.json / data.json)
  const handleImportJobsFile = (file: File) => {
    if (!user) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target?.result || ''));
        if (!Array.isArray(parsed)) {
          throw new Error('File JSON không đúng định dạng mảng (Array).');
        }
        const imported = parsed as JobRecord[];
        setDialog({
          isOpen: true,
          title: 'Import Hồ Sơ Công Việc lên Đám Mây',
          message: `Tìm thấy ${imported.length} bản ghi trong tệp "${file.name}".\nBạn muốn CỘNG DỒN thêm vào danh sách hiện tại hay GHI ĐÈ toàn bộ?`,
          tone: 'info',
          buttons: [
            { label: 'Hủy bỏ', variant: 'secondary' },
            {
              label: 'Cộng dồn',
              variant: 'success',
              onClick: async () => {
                try {
                  await importJobsToFirestore(user, imported, 'append', jobs, file.name);
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã cộng dồn ${imported.length} hồ sơ công việc lên đám mây.`
                  );
                } catch {
                  pushToast('Lỗi khi import dữ liệu', 'error');
                }
              },
            },
            {
              label: 'Ghi đè toàn bộ',
              variant: 'danger',
              onClick: async () => {
                try {
                  await importJobsToFirestore(
                    user,
                    imported,
                    'overwrite',
                    jobs,
                    file.name
                  );
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã ghi đè ${imported.length} hồ sơ công việc lên đám mây.`
                  );
                } catch {
                  pushToast('Lỗi khi import dữ liệu', 'error');
                }
              },
            },
          ],
        });
      } catch (err) {
        pushToast(
          'Lỗi đọc file JSON',
          'error',
          err instanceof Error ? err.message : 'Định dạng file không hợp lệ.'
        );
      }
    };
    reader.readAsText(file);
  };

  const handleImportSuspensionsFile = (file: File) => {
    if (!user) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target?.result || ''));
        if (!Array.isArray(parsed)) {
          throw new Error('File JSON không đúng định dạng mảng (Array).');
        }
        const imported = parsed as SuspensionRecord[];
        setDialog({
          isOpen: true,
          title: 'Import Công Ty Tạm Ngưng lên Đám Mây',
          message: `Tìm thấy ${imported.length} bản ghi trong tệp "${file.name}".\nBạn muốn CỘNG DỒN thêm vào danh sách hiện tại hay GHI ĐÈ toàn bộ?`,
          tone: 'info',
          buttons: [
            { label: 'Hủy bỏ', variant: 'secondary' },
            {
              label: 'Cộng dồn',
              variant: 'success',
              onClick: async () => {
                try {
                  await importSuspensionsToFirestore(
                    user,
                    imported,
                    'append',
                    suspensions,
                    file.name
                  );
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã cộng dồn ${imported.length} công ty tạm ngưng lên đám mây.`
                  );
                } catch {
                  pushToast('Lỗi khi import dữ liệu', 'error');
                }
              },
            },
            {
              label: 'Ghi đè toàn bộ',
              variant: 'danger',
              onClick: async () => {
                try {
                  await importSuspensionsToFirestore(
                    user,
                    imported,
                    'overwrite',
                    suspensions,
                    file.name
                  );
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã ghi đè ${imported.length} công ty tạm ngưng lên đám mây.`
                  );
                } catch {
                  pushToast('Lỗi khi import dữ liệu', 'error');
                }
              },
            },
          ],
        });
      } catch (err) {
        pushToast(
          'Lỗi đọc file JSON',
          'error',
          err instanceof Error ? err.message : 'Định dạng file không hợp lệ.'
        );
      }
    };
    reader.readAsText(file);
  };

  // Admin Handlers — Members
  const handleAddMember = async (
    email: string,
    displayName: string,
    role: MemberRole,
    accessMode: MemberAccessMode,
    allowedModules: ModulePermissionKey[]
  ) => {
    if (!user) return;
    try {
      await addAllowedMemberDoc(user, email, displayName, role, accessMode, allowedModules);
      pushToast('Đã cấp quyền thành công', 'success', `${email} có thể đăng nhập ngay.`);
    } catch {
      pushToast('Không thể thêm thành viên', 'error');
    }
  };

  const handleUpdateMemberAccess = async (
    member: AllowedMember,
    nextRole: MemberRole,
    nextAccessMode: MemberAccessMode,
    nextAllowedModules: ModulePermissionKey[]
  ) => {
    if (!user) return;
    try {
      await updateAllowedMemberDoc(
        user,
        member.docId,
        member.email,
        member.displayName,
        nextRole,
        nextAccessMode,
        nextAllowedModules
      );
      pushToast(
        'Đã cập nhật phân quyền',
        'success',
        nextRole === 'admin'
          ? `${member.email} → Quản trị viên (Full)`
          : nextAccessMode === 'full'
            ? `${member.email} → Nhân viên (Full nghiệp vụ)`
            : `${member.email} → Nhân viên (${nextAllowedModules.length} nghiệp vụ)`
      );
    } catch {
      pushToast('Không thể cập nhật phân quyền', 'error');
    }
  };

  const handleRemoveMember = (member: AllowedMember) => {
    if (!user) return;
    setDialog({
      isOpen: true,
      title: 'Thu hồi quyền truy cập',
      message: `Bạn có chắc muốn thu hồi quyền của "${member.displayName || member.email}" (${member.email})?\nTài khoản này sẽ bị chặn truy cập ngay lập tức trên mọi thiết bị.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Thu hồi ngay',
          variant: 'danger',
          onClick: async () => {
            try {
              await removeAllowedMemberDoc(user, member.docId, member.email);
              pushToast('Đã thu hồi quyền truy cập', 'info', member.email);
            } catch {
              pushToast('Không thể thu hồi quyền', 'error');
            }
          },
        },
      ],
    });
  };

  // Virtual Mail Handlers
  const handleSaveSmtpSettings = async (settings: {
    apiKey: string;
    brevoApiKey?: string;
    brevoProxyUrl?: string;
    defaultDomain: string;
    defaultPassword: string;
  }) => {
    if (!user) return;
    await saveSmtpDevSettingsDoc(user, settings);
    pushToast(
      settings.brevoApiKey
        ? 'Đã lưu cấu hình SMTP.dev & Brevo'
        : 'Đã lưu cấu hình SMTP.dev lên đám mây',
      'success',
      `Tên miền mặc định: ${settings.defaultDomain}`
    );
  };

  const handleUpsertVirtualMailbox = async (
    input: {
      address: string;
      accountId: string;
      inboxId: string;
      companyName?: string;
      note?: string;
      pinned?: boolean;
    },
    existing?: VirtualMailbox | null
  ) => {
    if (!user) return '';
    return upsertVirtualMailboxDoc(user, input, existing);
  };

  const handleTogglePinMailbox = async (
    mailbox: VirtualMailbox,
    nextPinned: boolean
  ) => {
    if (!user) return;
    try {
      await toggleVirtualMailboxPinDoc(user, mailbox, nextPinned);
    } catch {
      pushToast('Không thể cập nhật trạng thái ghim', 'error');
    }
  };

  const handleDeleteVirtualMailbox = (mailbox: VirtualMailbox) => {
    if (!user) return;
    setDialog({
      isOpen: true,
      title: 'Xóa hòm thư khỏi danh bạ dùng chung',
      message: `Bạn có chắc muốn gỡ hòm thư "${mailbox.address}" khỏi danh bạ văn phòng?\nCác thư đã lưu vĩnh viễn và tài khoản gốc trên SMTP.dev sẽ không bị xóa.`,
      tone: 'warning',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Gỡ khỏi danh bạ',
          variant: 'danger',
          onClick: async () => {
            try {
              await deleteVirtualMailboxDoc(user, mailbox);
              pushToast('Đã gỡ hòm thư khỏi danh bạ', 'info', mailbox.address);
            } catch {
              pushToast('Không thể xóa hòm thư', 'error');
            }
          },
        },
      ],
    });
  };

  const handleSyncMailboxesBatch = async (
    items: Array<{
      address: string;
      accountId: string;
      inboxId: string;
      companyName: string;
    }>
  ) => {
    if (!user) return 0;
    return syncVirtualMailboxesBatch(user, items);
  };

  const handleSaveEmailArchive = async (input: {
    mailbox: VirtualMailbox;
    message: SmtpMessageSummary;
    otpCodes: string[];
    note?: string;
  }) => {
    if (!user) return { docId: '', sizeBytes: 0 };
    return saveEmailArchiveDoc(user, input);
  };

  const handleUpdateSavedEmailNote = async (
    savedEmail: SavedEmailRecord,
    nextNote: string
  ) => {
    if (!user) return;
    await updateSavedEmailNoteDoc(user, savedEmail, nextNote);
  };

  const handleDeleteSavedEmail = (savedEmail: SavedEmailRecord) => {
    if (!user) return;
    setDialog({
      isOpen: true,
      title: 'Xóa thư khỏi kho lưu Firebase',
      message: `Bạn có chắc muốn xóa thư "${savedEmail.subject}" (${formatBytes(savedEmail.sizeBytes)}) khỏi kho lưu vĩnh viễn?\nBộ nhớ sẽ được giải phóng ngay và thao tác này không thể hoàn tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Xóa & Giải phóng',
          variant: 'danger',
          onClick: async () => {
            try {
              await deleteSavedEmailDoc(user, savedEmail);
              pushToast(
                'Đã xóa thư khỏi kho lưu',
                'success',
                `Giải phóng ${formatBytes(savedEmail.sizeBytes)} bộ nhớ.`
              );
            } catch {
              pushToast('Không thể xóa thư đã lưu', 'error');
            }
          },
        },
      ],
    });
  };

  const handleBatchDeleteSavedEmails = async (
    emails: SavedEmailRecord[],
    reasonLabel: string
  ) => {
    if (!user) return { deletedCount: 0, freedBytes: 0 };
    return deleteSavedEmailsBatch(user, emails, reasonLabel);
  };

  const handleLogSentEmail = async (input: {
    mailbox: VirtualMailbox;
    to: string[];
    subject: string;
    attachmentCount: number;
  }) => {
    if (!user) return;
    try {
      await logSentEmailAudit(user, input);
    } catch {
      // Non-blocking audit write
    }
  };

  // Accounting Services Handlers
  const handleSaveAccountingClient = async (entry: AccountingClient) => {
    if (!user) return;
    setAccountingClientModalOpen(false);
    const target = editingAccountingClient;
    setEditingAccountingClient(null);
    setAccountingClientPrefillDraft(null);
    try {
      if (target?.docId) {
        await updateAccountingClientDoc(user, target.docId, entry);
        pushToast(
          'Đã cập nhật khách hàng kế toán',
          'success',
          `MST ${entry.mst} · ${entry.ten_cty}`
        );
      } else {
        await createAccountingClientDoc(user, entry, accountingClients);
        pushToast(
          'Đã thêm khách hàng kế toán mới',
          'success',
          `MST ${entry.mst} · ${entry.ten_cty}`
        );
      }
    } catch {
      pushToast('Không thể lưu khách hàng kế toán', 'error');
    }
  };

  const handleQuickAddClientFromSuspension = (summary: SuspensionCompanySummary) => {
    const nm = normalizeMst(summary.mst);
    const disp = nm ? companyDispositionMap.get(nm) || null : null;
    setEditingAccountingClient(null);
    setAccountingClientPrefillDraft(buildAccountingClientPrefillFromSuspension(summary, disp));
    setAccountingClientModalTab('general');
    setAccountingClientModalOpen(true);
  };

  const handleOpenCompanyClosureModal = (input: {
    mst: string;
    ten_cty: string;
    existingClient?: AccountingClient | null;
    currentDisposition?: ResolvedCompanyDisposition | null;
    initialOutcome?: CompanyClosureOutcome;
  }) => {
    const nm = normalizeMst(input.mst);
    const matchedClient =
      input.existingClient ||
      (nm ? accountingClients.find((c) => normalizeMst(c.mst) === nm) || null : null);
    const matchedClosure = nm
      ? companyClosures.find((c) => normalizeMst(c.mst) === nm) || null
      : null;
    const matchedDisp =
      input.currentDisposition ?? (nm ? companyDispositionMap.get(nm) || null : null);
    setClosureModalTarget({
      mst: input.mst,
      ten_cty: input.ten_cty || matchedClient?.ten_cty || '',
      existingClient: matchedClient,
      existingClosure: matchedClosure,
      currentDisposition: matchedDisp,
      initialOutcome: input.initialOutcome,
    });
  };

  const handleSaveCompanyClosure = async (payload: {
    mst: string;
    ten_cty: string;
    outcome: CompanyClosureOutcome;
    effectiveDate: string;
    note: string;
    existingClient?: AccountingClient | null;
    existingClosure?: CompanyClosureRecord | null;
  }) => {
    if (!user) return;
    const nm = normalizeMst(payload.mst);
    const outcomeLabel = getClosureOutcomeLabel(payload.outcome);
    const existingClosure =
      payload.existingClosure ||
      (nm ? companyClosures.find((c) => normalizeMst(c.mst) === nm) || null : null);
    await upsertCompanyClosureDoc(
      user,
      {
        mst: payload.mst,
        ten_cty: payload.ten_cty,
        outcome: payload.outcome,
        effectiveDate: payload.effectiveDate,
        note: payload.note,
      },
      existingClosure
    );

    const targetClient =
      payload.existingClient ||
      (nm ? accountingClients.find((c) => normalizeMst(c.mst) === nm) || null : null);

    if (targetClient?.docId) {
      await quickUpdateClientSuspensionStatusDoc(
        user,
        targetClient,
        {
          trang_thai: closureOutcomeToClientStatus(payload.outcome),
          ngay_giai_the: payload.effectiveDate,
          ly_do_ngung: payload.note,
        },
        `Cập nhật trạng thái doanh nghiệp → ${outcomeLabel}${
          payload.note ? ` (${payload.note})` : ''
        }`
      );
    }

    pushToast(
      `Đã ghi nhận "${outcomeLabel}"`,
      'success',
      `MST ${payload.mst} · ${payload.ten_cty}`
    );
  };

  const handleRestoreCompanyTracking = async (mst: string, ten_cty: string) => {
    if (!user) return;
    const nm = normalizeMst(mst);
    const existingClosure = nm
      ? companyClosures.find((c) => normalizeMst(c.mst) === nm) || null
      : null;
    if (existingClosure?.docId) {
      await deleteCompanyClosureDoc(user, existingClosure);
    }

    const targetClient = nm
      ? accountingClients.find((c) => normalizeMst(c.mst) === nm) || null
      : null;
    if (
      targetClient?.docId &&
      (targetClient.trang_thai === 'Đang giải thể' ||
        targetClient.trang_thai === 'Đã giải thể' ||
        targetClient.trang_thai === 'Bỏ luôn')
    ) {
      const linkedMap = buildLinkedSuspensionMap(jobs, suspensionWarningDays);
      const prof = resolveClientSuspensionProfile(
        targetClient,
        linkedMap.get(nm) ?? null,
        suspensionWarningDays
      );
      const restoredStatus: AccountingClientStatus = prof.isCurrentlySuspendedToday
        ? 'Tạm dừng'
        : 'Đang phục vụ';
      await quickUpdateClientSuspensionStatusDoc(
        user,
        targetClient,
        {
          trang_thai: restoredStatus,
          ngay_giai_the: '',
          ly_do_ngung: '',
        },
        `Khôi phục theo dõi doanh nghiệp → ${restoredStatus}`
      );
    }

    pushToast(
      'Đã khôi phục theo dõi doanh nghiệp',
      'success',
      `MST ${mst}${ten_cty ? ` · ${ten_cty}` : ''}`
    );
  };

  const handleQuickResumeAccountingClient = async (
    client: AccountingClient,
    resumeDateIso: string
  ) => {
    if (!user) return;
    try {
      await quickUpdateClientSuspensionStatusDoc(
        user,
        client,
        {
          trang_thai: 'Đang phục vụ',
          ngay_hoat_dong_lai: resumeDateIso,
        },
        `Chuyển trạng thái sang Đang phục vụ · Hoạt động trở lại từ ${resumeDateIso}`
      );
      pushToast(
        'Đã chuyển doanh nghiệp sang Đang phục vụ',
        'success',
        `MST ${client.mst} · Hoạt động lại từ ${resumeDateIso}`
      );
    } catch (err) {
      pushToast(
        'Không thể cập nhật trạng thái hoạt động lại',
        'error',
        err instanceof Error ? err.message : undefined
      );
      throw err;
    }
  };

  const handleNavigateTaxTracking = (mst?: string) => {
    if (mst) {
      setPendingTaxSearchTerm(mst);
    }
    setActiveView('accounting_tax');
  };

  const handleQuickRenewToken = async (
    client: AccountingClient,
    input: {
      token_code: string;
      token_nha_cung_cap: string;
      token_serial: string;
      token_pin: string;
      token_ngay_cap: string;
      token_ngay_het_han: string;
      token_noi_giu: TokenHolderType;
      token_ghi_chu: string;
    }
  ) => {
    if (!user) return;
    await quickRenewClientTokenDoc(user, client, input);
    pushToast(
      'Đã cập nhật / gia hạn Chữ ký số (Token)',
      'success',
      `${client.ten_cty} · Hạn mới: ${input.token_ngay_het_han}`
    );
  };

  const handleQuickUpdateTokenDevice = async (
    client: AccountingClient,
    patch: {
      token_code?: string;
      token_noi_giu?: string;
    }
  ) => {
    if (!user) return;
    try {
      await quickUpdateClientTokenDeviceDoc(user, client, patch);
      const label =
        patch.token_code !== undefined
          ? `Mã Token: ${patch.token_code || '(đã xóa)'}`
          : `Nơi cất: ${patch.token_noi_giu || '(đã xóa)'}`;
      pushToast('Đã cập nhật thiết bị Token', 'success', `${client.mst} · ${label}`);
    } catch (err) {
      pushToast(
        'Không thể cập nhật thiết bị Token',
        'error',
        err instanceof Error ? err.message : undefined
      );
      throw err;
    }
  };

  const handleQuickUpdateClientDriveLink = async (
    client: AccountingClient,
    driveLink: string
  ) => {
    if (!user) return;
    try {
      await quickUpdateClientDriveLinkDoc(user, client, driveLink);
      pushToast(
        driveLink.trim()
          ? 'Đã gắn link Google Drive lưu trữ dữ liệu kế toán'
          : 'Đã gỡ link Google Drive dữ liệu kế toán',
        'success',
        `${client.mst} · ${client.ten_cty}`
      );
    } catch (err) {
      pushToast(
        'Không thể cập nhật link Google Drive',
        'error',
        err instanceof Error ? err.message : undefined
      );
      throw err;
    }
  };

  const handleDeleteAccountingClient = (client: AccountingClient) => {
    if (!user || !client.docId) return;
    setDialog({
      isOpen: true,
      title: 'Xác nhận xóa khách hàng kế toán',
      message: `Bạn có chắc muốn xóa "${client.ten_cty}" (MST: ${client.mst}) khỏi kênh Dịch vụ Kế toán?\nThông tin tài khoản web và thời hạn Token của doanh nghiệp này sẽ bị xóa khỏi danh bạ.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Xóa khách hàng',
          variant: 'danger',
          onClick: async () => {
            try {
              await deleteAccountingClientDoc(user, client);
              pushToast('Đã xóa khách hàng kế toán', 'info', `MST ${client.mst}`);
            } catch {
              pushToast('Không thể xóa khách hàng kế toán', 'error');
            }
          },
        },
      ],
    });
  };

  const handleImportAccountingExcel = async (
    result: ExcelImportParseResult,
    mergeMode: 'merge' | 'replace'
  ) => {
    if (!user) return;
    try {
      const { created, updated } = await importAccountingClientsFromExcel(
        user,
        result.clients,
        accountingClients,
        mergeMode,
        result.filename
      );
      pushToast(
        'Nhập dữ liệu Excel thành công',
        'success',
        `Thêm mới ${created} DN · Cập nhật ${updated} DN từ "${result.filename}"`
      );
    } catch {
      pushToast('Không thể nhập dữ liệu từ file Excel', 'error');
    }
  };

  const handleUpsertTaxFiling = async (
    payload: {
      client: AccountingClient;
      periodType: TaxFilingPeriodType;
      periodKey: string;
      year: number;
      periodNumber: number;
      items: AccountingTaxItem[];
      auditSummary?: string;
    },
    existingFiling?: AccountingTaxFiling | null
  ) => {
    if (!user) return;
    try {
      await upsertAccountingTaxFilingDoc(user, payload, existingFiling);
    } catch {
      pushToast('Không thể cập nhật tiến độ kê khai thuế', 'error');
      throw new Error('Failed to save tax filing');
    }
  };

  const handleGenerateAccountingDebtsBatch = async (
    entries: Array<{
      client: AccountingClient;
      periodType: 'month' | 'quarter';
      periodKey: string;
      periodLabel: string;
      han_thu: string;
      phi_dinh_ky: number;
      phi_phat_sinh?: number;
      ghi_chu?: string;
    }>,
    periodLabel: string
  ) => {
    if (!user) return;
    try {
      const count = await generateAccountingDebtsBatch(user, entries, periodLabel);
      pushToast(
        `Đã khởi tạo sổ công nợ kỳ ${periodLabel}`,
        'success',
        `Đã tạo ${count} khoản phí dịch vụ kế toán.`
      );
    } catch {
      pushToast('Không thể khởi tạo sổ công nợ kỳ mới', 'error');
    }
  };

  const handleSaveAccountingDebt = async (
    payload: {
      client: AccountingClient;
      periodType: 'month' | 'quarter';
      periodKey: string;
      periodLabel: string;
      han_thu: string;
      phi_dinh_ky: number;
      phi_phat_sinh: number;
      da_thu: number;
      ngay_thu: string;
      ghi_chu: string;
      invoice_link?: string;
    },
    existingDebt?: AccountingDebt | null
  ) => {
    if (!user) return;
    try {
      await saveAccountingDebtDoc(user, payload, existingDebt);
      const totalFee = payload.phi_dinh_ky + payload.phi_phat_sinh;
      const isAdvance = payload.da_thu > totalFee;
      pushToast(
        isAdvance
          ? existingDebt
            ? 'Đã cập nhật khoản khách ứng trước'
            : 'Đã ghi nhận khách ứng trước phí dịch vụ'
          : existingDebt
          ? 'Đã cập nhật khoản công nợ kế toán'
          : 'Đã tạo khoản công nợ kế toán',
        'success',
        isAdvance
          ? `${payload.client.ten_cty} · Dư ứng trước -${formatFee(payload.da_thu - totalFee)} VNĐ`
          : `${payload.client.ten_cty} · ${payload.periodLabel}`
      );
    } catch {
      pushToast('Không thể lưu khoản công nợ kế toán', 'error');
    }
  };

  const handleRecordAccountingPayment = async (
    debt: AccountingDebt,
    input: {
      da_thu: number;
      ngay_thu: string;
      ghi_chu: string;
      addedAmount: number;
      invoice_link?: string;
    }
  ) => {
    if (!user) return;
    try {
      await recordAccountingDebtPaymentDoc(user, debt, input);
      const remaining = debt.tong_phi - input.da_thu;
      if (remaining < 0) {
        pushToast(
          'Đã thu tiền & ghi nhận khách ứng trước',
          'success',
          `${debt.ten_cty} · Dư ứng trước -${formatFee(Math.abs(remaining))} VNĐ`
        );
      } else if (remaining === 0) {
        pushToast(
          'Đã thu đủ công nợ dịch vụ kế toán',
          'success',
          `${debt.ten_cty} · ${debt.periodLabel}`
        );
      } else if (input.addedAmount > 0) {
        pushToast(
          `Đã thu ${formatFee(input.addedAmount)} VNĐ`,
          'success',
          `${debt.ten_cty} · Còn nợ ${formatFee(remaining)} VNĐ`
        );
      } else {
        pushToast('Đã cập nhật ghi chú công nợ', 'info', debt.ten_cty);
      }
    } catch {
      pushToast('Không thể cập nhật thu tiền công nợ', 'error');
    }
  };

  const handleQuickUpdateDebtInvoiceLink = async (
    debt: AccountingDebt,
    invoiceLink: string
  ) => {
    if (!user) return;
    try {
      await quickUpdateAccountingDebtInvoiceLinkDoc(user, debt, invoiceLink);
      pushToast(
        invoiceLink.trim()
          ? 'Đã gắn link Google Drive bản chụp hóa đơn'
          : 'Đã gỡ link bản chụp hóa đơn',
        'success',
        `${debt.ten_cty} · ${debt.periodLabel}`
      );
    } catch (err) {
      pushToast(
        'Không thể cập nhật link bản chụp hóa đơn',
        'error',
        err instanceof Error ? err.message : undefined
      );
      throw err;
    }
  };

  const handleDeleteAccountingDebt = (debt: AccountingDebt) => {
    if (!user || !debt.docId) return;
    setDialog({
      isOpen: true,
      title: 'Xác nhận xóa khoản công nợ kế toán',
      message: `Bạn có chắc muốn xóa khoản phí ${debt.periodLabel} (${formatFee(debt.tong_phi)} VNĐ) của "${debt.ten_cty}"?`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Xóa khoản công nợ',
          variant: 'danger',
          onClick: async () => {
            try {
              await deleteAccountingDebtDoc(user, debt);
              pushToast(
                'Đã xóa khoản công nợ kế toán',
                'info',
                `${debt.ten_cty} · ${debt.periodLabel}`
              );
            } catch {
              pushToast('Không thể xóa khoản công nợ', 'error');
            }
          },
        },
      ],
    });
  };

  const handleBulkDeleteAccountingClients = (
    clientsToDelete: AccountingClient[],
    onDone?: () => void
  ) => {
    if (!user || clientsToDelete.length === 0) return;
    const clientIds = new Set(clientsToDelete.map((c) => c.docId).filter(Boolean));
    const linkedDebtsCount = accountingDebts.filter((d) => clientIds.has(d.clientId)).length;
    const linkedFilingsCount = accountingTaxFilings.filter((f) => clientIds.has(f.clientId)).length;
    const extraNotice = [
      linkedDebtsCount > 0 ? `${linkedDebtsCount} khoản công nợ kế toán` : '',
      linkedFilingsCount > 0 ? `${linkedFilingsCount} kỳ kê khai thuế` : '',
    ]
      .filter(Boolean)
      .join(' và ');

    setDialog({
      isOpen: true,
      title: `Xác nhận xóa hàng loạt ${clientsToDelete.length} khách hàng kế toán`,
      message: `Bạn có chắc muốn xóa ${clientsToDelete.length} doanh nghiệp khỏi danh bạ Khách hàng Kế toán?${
        extraNotice
          ? `\nHệ thống cũng sẽ xóa sạch ${extraNotice} gắn với các doanh nghiệp này.`
          : ''
      }\n(Hồ sơ bên mục Công việc & Khách hàng sẽ KHÔNG bị ảnh hưởng.)\nThao tác này không thể hoàn tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: `Xóa ${clientsToDelete.length} doanh nghiệp`,
          variant: 'danger',
          onClick: async () => {
            try {
              const res = await deleteAccountingClientsBatch(user, clientsToDelete, {
                relatedDebts: accountingDebts,
                relatedTaxFilings: accountingTaxFilings,
              });
              onDone?.();
              const parts = [
                `${res.deletedClients} KH`,
                res.deletedDebts > 0 ? `${res.deletedDebts} khoản nợ` : '',
                res.deletedFilings > 0 ? `${res.deletedFilings} kỳ thuế` : '',
              ].filter(Boolean);
              pushToast(
                'Đã xóa hàng loạt khách hàng kế toán',
                'info',
                `Đã xóa ${parts.join(' · ')}`
              );
            } catch {
              pushToast('Không thể xóa hàng loạt khách hàng kế toán', 'error');
            }
          },
        },
      ],
    });
  };

  const handleBulkDeleteAccountingWebAccounts = (
    items: Array<{ client: AccountingClient; account: AccountingWebAccount }>,
    onDone?: () => void
  ) => {
    if (!user || items.length === 0) return;
    const uniqueClients = new Set(items.map((it) => it.client.docId || it.client.mst));
    setDialog({
      isOpen: true,
      title: `Xác nhận xóa hàng loạt ${items.length} tài khoản web`,
      message: `Bạn có chắc muốn xóa vĩnh viễn ${items.length} tài khoản cổng web đã chọn thuộc ${uniqueClients.size} doanh nghiệp?\nThông tin doanh nghiệp và Chữ ký số (Token) vẫn được giữ nguyên.\nThao tác này không thể hoàn tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: `Xóa ${items.length} tài khoản`,
          variant: 'danger',
          onClick: async () => {
            try {
              const res = await deleteAccountingWebAccountsBatch(user, items);
              onDone?.();
              pushToast(
                `Đã xóa hàng loạt ${res.deletedAccounts} tài khoản web`,
                'info',
                `Cập nhật trên ${res.updatedClients} doanh nghiệp`
              );
            } catch {
              pushToast('Không thể xóa hàng loạt tài khoản web', 'error');
            }
          },
        },
      ],
    });
  };

  const handleRestoreBackup = async (params: {
    backup: SystemBackupPayload;
    sections: BackupSectionKey[];
    mode: 'merge' | 'overwrite';
    sourceLabel: string;
    onProgress: (label: string) => void;
  }): Promise<RestoreBackupResult> => {
    if (!user) {
      throw new Error('Bạn cần đăng nhập để khôi phục dữ liệu.');
    }
    const result = await restoreSystemBackupToFirestore(user, {
      ...params,
      currentData: {
        jobs,
        suspensions,
        accountingClients,
        accountingTaxFilings,
        accountingDebts,
        virtualMailboxes,
        savedEmails,
      },
    });
    pushToast(
      `Đã khôi phục ${result.totalRestored} bản ghi từ bản sao lưu`,
      'success',
      `${params.mode === 'overwrite' ? 'Ghi đè toàn bộ' : 'Gộp & cập nhật'} · ${params.sourceLabel}`
    );
    return result;
  };

  const handleRestoreLocalBackupFile = async (fileName: string) => {
    try {
      const rawText = await localBackup.readBackupFileContent(fileName);
      if (!rawText) {
        pushToast('Không thể đọc file sao lưu tại máy', 'error');
        return;
      }
      const parsed = parseSystemBackupJson(rawText);
      const sections: BackupSectionKey[] = [];
      if (parsed.jobs.length > 0) sections.push('jobs');
      if (parsed.suspensions.length > 0) sections.push('suspensions');
      if (parsed.accountingClients.length > 0) sections.push('accountingClients');
      if (parsed.accountingTaxFilings.length > 0) sections.push('accountingTaxFilings');
      if (parsed.accountingDebts.length > 0) sections.push('accountingDebts');
      if (parsed.virtualMailboxes.length > 0) sections.push('virtualMailboxes');
      if (parsed.savedEmails.length > 0) sections.push('savedEmails');

      if (sections.length === 0) {
        pushToast('File sao lưu không có dữ liệu để khôi phục', 'warning');
        return;
      }

      await handleRestoreBackup({
        backup: parsed,
        sections,
        mode: 'merge',
        sourceLabel: `Sao lưu tại máy (${fileName})`,
        onProgress: () => {},
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể khôi phục từ file sao lưu.';
      pushToast('Khôi phục dữ liệu thất bại', 'error', msg);
    }
  };

  const handleBulkDeleteAccountingDebts = (
    debtsToDelete: AccountingDebt[],
    reasonLabel: string,
    onDone?: () => void
  ) => {
    if (!user || debtsToDelete.length === 0) return;
    const totalRem = debtsToDelete.reduce(
      (sum, d) => sum + Math.max(0, d.tong_phi - d.da_thu),
      0
    );
    const totalAdv = debtsToDelete.reduce(
      (sum, d) => sum + Math.max(0, d.da_thu - d.tong_phi),
      0
    );
    const summaryAmount = [
      totalRem > 0 ? `còn nợ ${formatFee(totalRem)} VNĐ` : '',
      totalAdv > 0 ? `ứng trước -${formatFee(totalAdv)} VNĐ` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    setDialog({
      isOpen: true,
      title: `Xác nhận xóa hàng loạt ${debtsToDelete.length} khoản công nợ`,
      message: `${reasonLabel} (${debtsToDelete.length} khoản${summaryAmount ? ` · ${summaryAmount}` : ''}).\nDanh sách Khách hàng Kế toán và hồ sơ bên Công việc & Khách hàng vẫn được giữ nguyên.\nThao tác này không thể hoàn tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: `Xóa ${debtsToDelete.length} khoản`,
          variant: 'danger',
          onClick: async () => {
            try {
              const deleted = await deleteAccountingDebtsBatch(user, debtsToDelete, reasonLabel);
              onDone?.();
              pushToast(
                `Đã xóa hàng loạt ${deleted} khoản công nợ kế toán`,
                'info',
                reasonLabel
              );
            } catch {
              pushToast('Không thể xóa hàng loạt công nợ kế toán', 'error');
            }
          },
        },
      ],
    });
  };

  const handleBulkDeleteJobs = (jobsToDelete: JobRecord[], onDone?: () => void) => {
    if (!user || jobsToDelete.length === 0) return;
    setDialog({
      isOpen: true,
      title: `Xác nhận xóa hàng loạt ${jobsToDelete.length} hồ sơ công việc`,
      message: `Bạn có chắc muốn xóa vĩnh viễn ${jobsToDelete.length} hồ sơ đã chọn khỏi Công việc & Khách hàng?\nThao tác này không thể hoàn tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: `Xóa ${jobsToDelete.length} hồ sơ`,
          variant: 'danger',
          onClick: async () => {
            try {
              const deleted = await deleteJobsBatch(user, jobsToDelete);
              onDone?.();
              pushToast(`Đã xóa hàng loạt ${deleted} hồ sơ công việc`, 'info');
            } catch {
              pushToast('Không thể xóa hàng loạt hồ sơ công việc', 'error');
            }
          },
        },
      ],
    });
  };

  const handleBulkDeleteSuspensions = (
    itemsToDelete: SuspensionRecord[],
    onDone?: () => void
  ) => {
    if (!user || itemsToDelete.length === 0) return;
    setDialog({
      isOpen: true,
      title: `Xác nhận xóa hàng loạt ${itemsToDelete.length} công ty tạm ngưng`,
      message: `Bạn có chắc muốn xóa vĩnh viễn ${itemsToDelete.length} dòng đã chọn khỏi Công ty Tạm ngưng?\nThao tác này không thể hoàn tác.`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: `Xóa ${itemsToDelete.length} dòng`,
          variant: 'danger',
          onClick: async () => {
            try {
              const deleted = await deleteSuspensionsBatch(user, itemsToDelete);
              onDone?.();
              pushToast(`Đã xóa hàng loạt ${deleted} hồ sơ công ty tạm ngưng`, 'info');
            } catch {
              pushToast('Không thể xóa hàng loạt công ty tạm ngưng', 'error');
            }
          },
        },
      ],
    });
  };

  const handleImportAccountingDebtsExcel = async (options: {
    selectedCompanies: ParsedDebtCompanySummary[];
    allExcelCompanies: ParsedDebtCompanySummary[];
    importMode: DebtImportMode;
    consolidatedLabel: string;
    autoCreateMissingClients: boolean;
    settlePaidImportedDebts: boolean;
    filename: string;
    onProgress?: (label: string) => void;
  }) => {
    if (!user) return;
    try {
      const res = await importAccountingDebtsFromExcel(user, {
        ...options,
        existingClients: accountingClients,
        existingDebts: accountingDebts,
      });
      const parts = [
        res.createdDebts > 0 ? `thêm ${res.createdDebts} khoản` : '',
        res.updatedDebts > 0 ? `cập nhật ${res.updatedDebts} khoản` : '',
        res.settledDebts > 0 ? `tất toán ${res.settledDebts} khoản` : '',
        res.createdClients > 0 ? `tạo mới ${res.createdClients} KH` : '',
      ].filter(Boolean);
      const summaryTail = [
        `Phải thu ${formatFee(res.totalRemaining)} VNĐ`,
        res.totalAdvance > 0 ? `Khách ứng trước -${formatFee(res.totalAdvance)} VNĐ` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      pushToast(
        'Đã cập nhật công nợ hiện có từ Excel',
        'success',
        `${parts.join(' · ') || 'Đã đồng bộ xong'} · ${summaryTail}`
      );
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      let shortErr = 'Vui lòng kiểm tra kết nối và thử lại.';
      try {
        const parsed = JSON.parse(rawMsg) as { error?: string; path?: string };
        if (parsed?.error) {
          shortErr = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
        }
      } catch {
        if (rawMsg) shortErr = rawMsg.slice(0, 180);
      }
      pushToast('Không thể cập nhật công nợ từ file Excel', 'error', shortErr);
      throw new Error(shortErr);
    }
  };

  const handleSaveAppearance = async (next: AppearanceSettings) => {
    if (!user) return;
    try {
      const saved = await saveAppearanceSettingsDoc(user, next);
      setSavedAppearance(saved);
      setActiveAppearance(saved);
      saveCachedAppearanceSettings(saved);
      pushToast(
        'Đã lưu giao diện & thương hiệu mới',
        'success',
        'Cài đặt đã đồng bộ cho toàn bộ văn phòng.'
      );
    } catch (err) {
      pushToast(
        'Không thể lưu cài đặt giao diện',
        'error',
        err instanceof Error ? err.message.slice(0, 160) : undefined
      );
      throw err;
    }
  };

  // Auth Gate Renders
  if (!authReady || (user && accessStatus === 'checking')) {
    return (
      <div className="min-h-screen app-canvas flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#1D4ED8] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-[#475569]">
            Đang kiểm tra phiên đăng nhập và quyền truy cập...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        mode="unauthenticated"
        appearance={activeAppearance}
        authError={authError}
        isSigningIn={isSigningIn}
        onGoogleSignIn={handleGoogleSignIn}
        onSignOut={handleSignOut}
        onRecheckAccess={() => setRecheckNonce((n) => n + 1)}
      />
    );
  }

  if (accessStatus === 'unauthorized') {
    return (
      <LoginScreen
        mode="unauthorized"
        appearance={activeAppearance}
        userEmail={user.email}
        userName={user.displayName}
        isSigningIn={false}
        onGoogleSignIn={handleGoogleSignIn}
        onSignOut={handleSignOut}
        onRecheckAccess={() => setRecheckNonce((n) => n + 1)}
      />
    );
  }

  const pageMeta: Record<
    ViewKey,
    { title: string; primaryLabel?: string; onPrimary?: () => void }
  > = {
    dashboard: {
      title: 'Tổng quan',
      primaryLabel: 'Thêm công việc',
      onPrimary: () => {
        setEditingJobIndex(null);
        setDuplicatingJobIndex(null);
        setRenewalJobDraft(null);
        setJobModalOpen(true);
      },
    },
    jobs: {
      title: 'Công việc & Khách hàng',
      primaryLabel: 'Thêm công việc',
      onPrimary: () => {
        setEditingJobIndex(null);
        setDuplicatingJobIndex(null);
        setRenewalJobDraft(null);
        setJobModalOpen(true);
      },
    },
    suspensions: {
      title: 'Công ty Tạm ngưng',
      primaryLabel: 'Thêm tạm ngưng',
      onPrimary: () => {
        setEditingSuspensionIndex(null);
        setSuspensionModalOpen(true);
      },
    },
    suspension_stats: {
      title: 'Thống kê Tạm ngưng',
    },
    mail: {
      title: 'Mail ảo',
    },
    drive: {
      title: 'Google Drive & Sheets',
    },
    accounting_clients: {
      title: 'Khách hàng Kế toán',
      primaryLabel: 'Thêm khách hàng',
      onPrimary: () => {
        setEditingAccountingClient(null);
        setAccountingClientPrefillDraft(null);
        setAccountingClientModalTab('general');
        setAccountingClientModalOpen(true);
      },
    },
    accounting_tax: {
      title: 'Tiến độ Kê khai Thuế',
    },
    accounting_debt: {
      title: 'Công nợ Kế toán',
    },
    bank_transactions: {
      title: 'Giao dịch Ngân hàng',
    },
    audit: {
      title: 'Lịch sử thao tác',
    },
    members: {
      title: 'Quản lý thành viên',
    },
  };

  const currentMeta = pageMeta[activeView];

  return (
    <div className="min-h-screen flex app-canvas text-[#0F172A]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        onPrefetchView={handlePrefetchView}
        appearance={activeAppearance}
        jobsCount={jobs.length}
        suspensionsCount={suspensions.length}
        suspensionStatsCount={suspensionStatsOverview.mstCount}
        suspensionAlertsCount={suspensionStatsOverview.alertsCount}
        mailboxesCount={virtualMailboxes.length}
        urgentDeadlinesCount={urgentDeadlinesCount}
        accountingClientsCount={accountingSidebarOverview.clientsCount}
        accountingTokenAlertsCount={accountingSidebarOverview.tokenAlertsCount}
        accountingTaxPendingCount={accountingSidebarOverview.taxPendingCount}
        accountingDebtCount={accountingSidebarOverview.debtCount}
        bankPendingCount={bankPendingCount}
        auditLogsCount={auditLogs.length}
        membersCount={nonBootstrapMembersCount}
        userName={user.displayName || user.email?.split('@')[0] || 'Thành viên'}
        userEmail={user.email || ''}
        userPhotoUrl={user.photoURL}
        userRole={userRole}
        userAccessMode={userAccessMode}
        userAllowedModules={userAllowedModules}
        onSignOut={handleSignOut}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={handleCloseMobileMenu}
      />

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-16 app-surface border-b border-[#E2E8F0] px-3 sm:px-4 flex items-center justify-between gap-4 sticky top-0 z-20 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Mở menu điều hướng"
              className="lg:hidden p-2 -ml-1 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav
              aria-label="Vị trí trang"
              className="flex items-center gap-2 text-sm min-w-0"
            >
              <span className="hidden sm:inline text-[#64748B] whitespace-nowrap truncate max-w-[200px]">
                {activeAppearance.brandName}
              </span>
              <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#0F172A] truncate whitespace-nowrap">
                {currentMeta.title}
              </h1>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-[#16A34A] font-medium whitespace-nowrap">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Đồng bộ trực tiếp</span>
            </span>

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => {
                setLocalBackupModalOpen(true);
                if (localBackup.dirHandle && localBackup.permissionState === 'granted') {
                  void localBackup.refreshFiles();
                }
              }}
              onMouseEnter={() => {
                void loadLocalBackupModal();
              }}
              onFocus={() => {
                void loadLocalBackupModal();
              }}
              title={
                localBackup.dirHandle &&
                (localBackup.permissionState === 'prompt' || localBackup.permissionState === 'denied')
                  ? `Cần cấp lại quyền ghi thư mục "${localBackup.settings.folderName}" để tiếp tục tự động sao lưu`
                  : localBackup.dirHandle
                  ? `Sao lưu tự động vào thư mục "${localBackup.settings.folderName}" (giới hạn 1 năm)`
                  : 'Sao lưu tại máy vào thư mục chỉ định (tự động định kỳ, giới hạn 1 năm)'
              }
              aria-label="Sao lưu tại máy"
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                localBackup.dirHandle &&
                (localBackup.permissionState === 'prompt' || localBackup.permissionState === 'denied')
                  ? 'text-[#B45309] bg-[#FFFBEB] hover:bg-[#FEF3C7] border-[#FDE68A]'
                  : 'text-[#334155] hover:text-[#1D4ED8] bg-[#F8FAFC] hover:bg-[#EFF6FF] border-[#E2E8F0] hover:border-[#BFDBFE]'
              }`}
            >
              {localBackup.isBackingUp ? (
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-[#1D4ED8]" />
              ) : (
                <HardDrive className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline">Sao lưu máy</span>
            </button>

            <button
              type="button"
              onClick={handleOpenAppearance}
              onMouseEnter={handlePrefetchAppearance}
              onFocus={handlePrefetchAppearance}
              title="Tùy chỉnh màu nền, font chữ, cỡ chữ, Logo & Icon thương hiệu"
              aria-label="Tùy chỉnh giao diện và thương hiệu"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#334155] hover:text-[#1D4ED8] bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Palette className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Giao diện</span>
            </button>

            {currentMeta.primaryLabel && currentMeta.onPrimary && (
              <button
                type="button"
                onClick={currentMeta.onPrimary}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{currentMeta.primaryLabel}</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main
          className={`flex-1 min-h-0 flex flex-col w-full ${
            activeView === 'dashboard' || activeView === 'mail' || activeView === 'members'
              ? 'p-3 sm:p-4'
              : 'px-3 pt-3 pb-0 sm:px-4 sm:pt-3 sm:pb-0'
          }`}
        >
          <Suspense fallback={<ViewLoadingFallback />}>
          {activeView === 'dashboard' && canAccessView('dashboard') && firebaseStorageStats && (
            <DashboardView
              jobs={jobs}
              suspensions={suspensions}
              accountingClients={accountingClients}
              companyClosures={companyClosures}
              storageStats={firebaseStorageStats}
              isLoading={isLoadingData}
              warningDays={suspensionWarningDays}
              onChangeWarningDays={handleChangeSuspensionWarningDays}
              tokenWarningDays={tokenWarningDays}
              onChangeTokenWarningDays={handleChangeTokenWarningDays}
              onNavigate={setActiveView}
              onNavigateUrgentJobs={() => {
                setPendingJobDeadlineFilter('urgent');
                setPendingJobProgressFilter('all');
                setActiveView('jobs');
              }}
              onNavigateDebtJobs={() => {
                setPendingJobDeadlineFilter('all');
                setPendingJobProgressFilter('__debt__');
                setActiveView('jobs');
              }}
              onNavigateSuspensionAlerts={(filter = 'needs_contact') => {
                setPendingSuspensionFilter(filter);
                setActiveView('suspension_stats');
              }}
              onNavigateTokenAlerts={() => {
                setPendingAccountingClientsTab('tokens');
                setActiveView('accounting_clients');
              }}
              onNavigateTaxTracking={handleNavigateTaxTracking}
              onQuickAddClientFromSuspension={handleQuickAddClientFromSuspension}
              onOpenClosureModal={(summary, disp) =>
                handleOpenCompanyClosureModal({
                  mst: summary.mst,
                  ten_cty: summary.ten_cty,
                  currentDisposition: disp,
                })
              }
              onEditJob={(idx) => {
                setDuplicatingJobIndex(null);
                setRenewalJobDraft(null);
                setEditingJobIndex(idx);
                setJobModalOpen(true);
              }}
              onMarkJobDone={(idx) => handleInlineProgressChange(idx, 'Hoàn thành')}
              onOpenDebtPayment={(idx) => setDebtPaymentJobIndex(idx)}
              onCreateRenewalJob={handleOpenRenewalJob}
              onOpenNewJob={() => {
                setEditingJobIndex(null);
                setDuplicatingJobIndex(null);
                setRenewalJobDraft(null);
                setJobModalOpen(true);
              }}
              onOpenNewSuspension={() => {
                setEditingSuspensionIndex(null);
                setSuspensionModalOpen(true);
              }}
              onNotify={pushToast}
            />
          )}

          {activeView === 'jobs' && canAccessView('jobs') && (
            <JobsView
              jobs={jobs}
              isLoading={isLoadingData}
              initialDeadlineFilter={pendingJobDeadlineFilter}
              initialProgressFilter={pendingJobProgressFilter}
              onConsumeInitialFilter={() => {
                setPendingJobDeadlineFilter('all');
                setPendingJobProgressFilter('all');
              }}
              onAdd={() => {
                setEditingJobIndex(null);
                setDuplicatingJobIndex(null);
                setRenewalJobDraft(null);
                setJobModalOpen(true);
              }}
              onEdit={(idx) => {
                setDuplicatingJobIndex(null);
                setRenewalJobDraft(null);
                setEditingJobIndex(idx);
                setJobModalOpen(true);
              }}
              onDuplicate={(idx) => {
                setEditingJobIndex(null);
                setRenewalJobDraft(null);
                setDuplicatingJobIndex(idx);
                setJobModalOpen(true);
              }}
              onDelete={handleDeleteJob}
              onBulkDelete={handleBulkDeleteJobs}
              onInlineProgressChange={handleInlineProgressChange}
              onOpenDebtPayment={(idx) => setDebtPaymentJobIndex(idx)}
              onImportFile={handleImportJobsFile}
              onExportNotify={(label) => pushToast(label, 'success')}
            />
          )}

          {activeView === 'suspensions' && canAccessView('suspensions') && (
            <SuspensionsView
              suspensions={suspensions}
              isLoading={isLoadingData}
              onAdd={() => {
                setEditingSuspensionIndex(null);
                setSuspensionModalOpen(true);
              }}
              onEdit={(idx) => {
                setEditingSuspensionIndex(idx);
                setSuspensionModalOpen(true);
              }}
              onDelete={handleDeleteSuspension}
              onBulkDelete={handleBulkDeleteSuspensions}
              onImportFile={handleImportSuspensionsFile}
              onExportNotify={(label) => pushToast(label, 'success')}
            />
          )}

          {activeView === 'suspension_stats' && canAccessView('suspension_stats') && (
            <SuspensionStatsView
              jobs={jobs}
              accountingClients={accountingClients}
              companyClosures={companyClosures}
              isLoading={isLoadingData}
              warningDays={suspensionWarningDays}
              onChangeWarningDays={handleChangeSuspensionWarningDays}
              initialStatusFilter={pendingSuspensionFilter}
              onConsumeInitialFilter={() => setPendingSuspensionFilter('all')}
              onEditJob={(idx) => {
                setDuplicatingJobIndex(null);
                setRenewalJobDraft(null);
                setEditingJobIndex(idx);
                setJobModalOpen(true);
              }}
              onCreateRenewalJob={handleOpenRenewalJob}
              onQuickAddToTaxTracking={handleQuickAddClientFromSuspension}
              onViewTaxTracking={
                canAccessView('accounting_tax') ? handleNavigateTaxTracking : undefined
              }
              onOpenClosureModal={(summary, disp) =>
                handleOpenCompanyClosureModal({
                  mst: summary.mst,
                  ten_cty: summary.ten_cty,
                  currentDisposition: disp,
                })
              }
              onRestoreCompany={handleRestoreCompanyTracking}
              onNavigateJobs={() => setActiveView('jobs')}
              onNotify={pushToast}
            />
          )}

          {activeView === 'mail' && canAccessView('mail') && firebaseStorageStats && (
            <VirtualMailView
              smtpSettings={smtpSettings}
              smtpSettingsLoaded={smtpSettingsLoaded}
              mailboxes={virtualMailboxes}
              savedEmails={savedEmails}
              storageStats={firebaseStorageStats}
              companyDirectory={companyDirectory}
              userRole={userRole}
              onSaveSmtpSettings={handleSaveSmtpSettings}
              onUpsertMailbox={handleUpsertVirtualMailbox}
              onTogglePinMailbox={handleTogglePinMailbox}
              onDeleteMailbox={handleDeleteVirtualMailbox}
              onSyncMailboxesBatch={handleSyncMailboxesBatch}
              onSaveEmailArchive={handleSaveEmailArchive}
              onUpdateSavedEmailNote={handleUpdateSavedEmailNote}
              onDeleteSavedEmail={handleDeleteSavedEmail}
              onBatchDeleteSavedEmails={handleBatchDeleteSavedEmails}
              onLogSentEmail={handleLogSentEmail}
              onNotify={pushToast}
            />
          )}

          {activeView === 'drive' && canAccessView('drive') && (
            <GoogleDriveView
              currentUser={user}
              accessToken={driveAccessToken}
              userEmail={user.email || ''}
              driveAccountEmail={driveAccountEmail}
              isConnecting={isConnectingDrive}
              companyDirectory={companyDirectory}
              jobs={jobs}
              suspensions={suspensions}
              accountingClients={accountingClients}
              accountingTaxFilings={accountingTaxFilings}
              accountingDebts={accountingDebts}
              mailboxes={virtualMailboxes}
              savedEmails={savedEmails}
              onConnectDrive={handleConnectGoogleDrive}
              onDisconnectDrive={handleDisconnectGoogleDrive}
              onTokenExpired={clearDriveAccessToken}
              onRestoreBackup={handleRestoreBackup}
              onNotify={pushToast}
            />
          )}

          {activeView === 'accounting_clients' && canAccessView('accounting_clients') && (
            <AccountingClientsView
              clients={accountingClients}
              jobs={jobs}
              companyClosures={companyClosures}
              isLoading={isLoadingData}
              tokenWarningDays={tokenWarningDays}
              onChangeTokenWarningDays={handleChangeTokenWarningDays}
              initialTab={pendingAccountingClientsTab}
              onConsumeInitialTab={() => setPendingAccountingClientsTab(null)}
              onAdd={() => {
                setEditingAccountingClient(null);
                setAccountingClientPrefillDraft(null);
                setAccountingClientModalTab('general');
                setAccountingClientModalOpen(true);
              }}
              onEdit={(client, tab = 'general') => {
                setEditingAccountingClient(client);
                setAccountingClientPrefillDraft(null);
                setAccountingClientModalTab(tab);
                setAccountingClientModalOpen(true);
              }}
              onDelete={handleDeleteAccountingClient}
              onBulkDelete={handleBulkDeleteAccountingClients}
              onBulkDeleteWebAccounts={handleBulkDeleteAccountingWebAccounts}
              onQuickRenewToken={handleQuickRenewToken}
              onQuickUpdateTokenDevice={handleQuickUpdateTokenDevice}
              onQuickUpdateDriveLink={handleQuickUpdateClientDriveLink}
              onQuickResumeClient={handleQuickResumeAccountingClient}
              onOpenClosureModal={(client) =>
                handleOpenCompanyClosureModal({
                  mst: client.mst,
                  ten_cty: client.ten_cty,
                  existingClient: client,
                })
              }
              driveAccessToken={driveAccessToken}
              driveAccountEmail={driveAccountEmail}
              isConnectingDrive={isConnectingDrive}
              onConnectDrive={handleConnectGoogleDrive}
              onDisconnectDrive={handleDisconnectGoogleDrive}
              onDriveTokenExpired={clearDriveAccessToken}
              onImportExcel={handleImportAccountingExcel}
              onNotify={pushToast}
            />
          )}

          {activeView === 'accounting_tax' && canAccessView('accounting_tax') && (
            <AccountingTaxView
              clients={accountingClients}
              filings={accountingTaxFilings}
              jobs={jobs}
              companyClosures={companyClosures}
              isLoading={isLoadingData}
              tokenWarningDays={tokenWarningDays}
              suspensionWarningDays={suspensionWarningDays}
              initialSearchTerm={pendingTaxSearchTerm}
              onConsumeInitialSearch={() => setPendingTaxSearchTerm('')}
              onUpsertFiling={handleUpsertTaxFiling}
              onQuickAddClientFromSuspension={handleQuickAddClientFromSuspension}
              onQuickResumeClient={handleQuickResumeAccountingClient}
              onEditClientDates={
                canAccessView('accounting_clients')
                  ? (client) => {
                      setEditingAccountingClient(client);
                      setAccountingClientPrefillDraft(null);
                      setAccountingClientModalTab('general');
                      setAccountingClientModalOpen(true);
                    }
                  : undefined
              }
              onOpenClosureModal={(target) => handleOpenCompanyClosureModal(target)}
              onNavigateTokens={() => {
                setPendingAccountingClientsTab('tokens');
                setActiveView('accounting_clients');
              }}
              onNotify={pushToast}
            />
          )}

          {activeView === 'accounting_debt' && canAccessView('accounting_debt') && (
            <AccountingDebtView
              clients={accountingClients}
              debts={accountingDebts}
              jobs={jobs}
              companyClosures={companyClosures}
              isLoading={isLoadingData}
              onGenerateBatch={handleGenerateAccountingDebtsBatch}
              onSaveDebt={handleSaveAccountingDebt}
              onRecordAccountingPayment={handleRecordAccountingPayment}
              onQuickUpdateInvoiceLink={handleQuickUpdateDebtInvoiceLink}
              onDeleteDebt={handleDeleteAccountingDebt}
              onBulkDeleteDebts={handleBulkDeleteAccountingDebts}
              onImportExcel={handleImportAccountingDebtsExcel}
              onOpenJobDebtPayment={(jobIdx) => setDebtPaymentJobIndex(jobIdx)}
              driveAccessToken={driveAccessToken}
              driveAccountEmail={driveAccountEmail}
              isConnectingDrive={isConnectingDrive}
              onConnectDrive={handleConnectGoogleDrive}
              onDisconnectDrive={handleDisconnectGoogleDrive}
              onDriveTokenExpired={clearDriveAccessToken}
              onNotify={pushToast}
            />
          )}

          {activeView === 'bank_transactions' && canAccessView('bank_transactions') && (
            <BankTransactionsView
              transactions={bankTransactions}
              accountingClients={accountingClients}
              accountingDebts={accountingDebts}
              jobs={jobs}
              userRole={userRole}
              webhookBridgeUrl={bankWebhookBridgeUrl}
              onSaveWebhookBridgeUrl={handleSaveBankWebhookBridgeUrl}
              isLoading={!bankTransactionsLoaded && isLoadingData}
              isSyncingInbox={isSyncingBankInbox}
              onSyncInbox={handleSyncBankInbox}
              onEventsImported={handleBankEventsImported}
              onConfirmReconcile={handleConfirmBankReconcile}
              onMarkIgnored={handleMarkBankIgnored}
              onRestorePending={handleRestoreBankPending}
              onDeleteTransaction={handleDeleteBankTransaction}
              onNotify={pushToast}
            />
          )}

          {activeView === 'audit' && canAccessView('audit') && (
            <AuditLogsView logs={auditLogs} isLoading={isLoadingData} />
          )}

          {!canAccessView(activeView) && userRole !== 'admin' && userAccessMode === 'restricted' && userAllowedModules.length === 0 && (
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center space-y-2">
              <h2 className="text-base font-semibold text-[#0F172A]">
                Chưa được cấp quyền nghiệp vụ
              </h2>
              <p className="text-sm text-[#64748B]">
                Tài khoản của bạn đã được xác nhận nhưng chưa có nghiệp vụ nào được bật. Vui lòng liên hệ quản trị viên.
              </p>
            </div>
          )}

          {activeView === 'members' && userRole === 'admin' && (
            <MembersView
              members={members}
              currentUserEmail={user.email || ''}
              isLoading={isLoadingData}
              onAddMember={handleAddMember}
              onUpdateMemberAccess={handleUpdateMemberAccess}
              onRemoveMember={handleRemoveMember}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* Modals & Notifications */}
      <Suspense fallback={null}>
        {jobModalOpen && (
          <JobModal
            isOpen={jobModalOpen}
            editingJob={editingJobIndex !== null ? jobs[editingJobIndex] ?? null : null}
            duplicatingJob={
              duplicatingJobIndex !== null
                ? jobs[duplicatingJobIndex] ?? null
                : renewalJobDraft
            }
            companyDirectory={companyDirectory}
            staffSuggestions={staffSuggestions}
            profileTypeSuggestions={profileTypeSuggestions}
            driveAccessToken={driveAccessToken}
            driveAccountEmail={driveAccountEmail}
            isConnectingDrive={isConnectingDrive}
            onConnectDrive={handleConnectGoogleDrive}
            onDisconnectDrive={handleDisconnectGoogleDrive}
            onDriveTokenExpired={clearDriveAccessToken}
            onClose={() => {
              setJobModalOpen(false);
              setEditingJobIndex(null);
              setDuplicatingJobIndex(null);
              setRenewalJobDraft(null);
            }}
            onSave={handleSaveJob}
          />
        )}

        {debtPaymentJobIndex !== null && (
          <DebtPaymentModal
            isOpen={debtPaymentJobIndex !== null}
            job={debtPaymentJobIndex !== null ? jobs[debtPaymentJobIndex] ?? null : null}
            onClose={() => setDebtPaymentJobIndex(null)}
            onSubmitPayment={handleRecordDebtPayment}
          />
        )}

        {suspensionModalOpen && (
          <SuspensionModal
            isOpen={suspensionModalOpen}
            editingItem={
              editingSuspensionIndex !== null
                ? suspensions[editingSuspensionIndex] ?? null
                : null
            }
            companyDirectory={companyDirectory}
            statusSuggestions={suspensionStatusSuggestions}
            onClose={() => {
              setSuspensionModalOpen(false);
              setEditingSuspensionIndex(null);
            }}
            onSave={handleSaveSuspension}
          />
        )}

        {accountingClientModalOpen && (
          <AccountingClientModal
            isOpen={accountingClientModalOpen}
            editingClient={editingAccountingClient}
            prefillDraft={accountingClientPrefillDraft}
            jobs={jobs}
            initialTab={accountingClientModalTab}
            companyDirectory={companyDirectory}
            staffSuggestions={staffSuggestions}
            tokenLocationSuggestions={tokenLocationSuggestions}
            driveAccessToken={driveAccessToken}
            driveAccountEmail={driveAccountEmail}
            isConnectingDrive={isConnectingDrive}
            onConnectDrive={handleConnectGoogleDrive}
            onDisconnectDrive={handleDisconnectGoogleDrive}
            onDriveTokenExpired={clearDriveAccessToken}
            onClose={() => {
              setAccountingClientModalOpen(false);
              setEditingAccountingClient(null);
              setAccountingClientPrefillDraft(null);
            }}
            onSave={handleSaveAccountingClient}
          />
        )}

        {closureModalTarget && (
          <CompanyClosureModal
            isOpen={Boolean(closureModalTarget)}
            target={closureModalTarget}
            onClose={() => setClosureModalTarget(null)}
            onSave={handleSaveCompanyClosure}
            onRestore={async (target) => {
              await handleRestoreCompanyTracking(target.mst, target.ten_cty);
            }}
          />
        )}

        {appearanceDrawerOpen && (
          <AppearanceSettingsDrawer
            isOpen={appearanceDrawerOpen}
            savedSettings={savedAppearance}
            onPreviewChange={setActiveAppearance}
            onSave={handleSaveAppearance}
            onClose={() => setAppearanceDrawerOpen(false)}
            onNotify={pushToast}
          />
        )}

        {localBackupModalOpen && (
          <LocalBackupModal
            open={localBackupModalOpen}
            onClose={() => setLocalBackupModalOpen(false)}
            supported={localBackup.supported}
            settings={localBackup.settings}
            hasFolder={Boolean(localBackup.dirHandle)}
            permissionState={localBackup.permissionState}
            files={localBackup.files}
            isLoadingFiles={localBackup.isLoadingFiles}
            isBackingUp={localBackup.isBackingUp}
            isPruning={localBackup.isPruning}
            dataCounts={{
              jobs: jobs.length,
              suspensions: suspensions.length,
              accountingClients: accountingClients.length,
              accountingTaxFilings: accountingTaxFilings.length,
              accountingDebts: accountingDebts.length,
              bankTransactions: bankTransactions.length,
            }}
            onUpdateSettings={localBackup.updateSettings}
            onSelectFolder={() => void localBackup.selectFolder()}
            onReauthorizeFolder={() => void localBackup.reauthorizeFolder()}
            onClearFolder={() => void localBackup.clearFolder()}
            onRunBackupNow={() => void localBackup.runFolderBackup('manual')}
            onRefreshFiles={() => void localBackup.refreshFiles()}
            onPruneNow={() => void localBackup.pruneNow()}
            onDownloadManual={localBackup.downloadManualBackup}
            onDownloadFile={(fileName) => void localBackup.downloadExistingFile(fileName)}
            onDeleteFile={(fileName) => void localBackup.deleteExistingFile(fileName)}
            onRestoreFromFile={handleRestoreLocalBackupFile}
          />
        )}
      </Suspense>

      <ConfirmDialog dialog={dialog} onClose={closeDialog} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <OfflineIndicator />
    </div>
  );
}
