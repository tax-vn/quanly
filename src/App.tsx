import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { Menu, Plus, ShieldCheck } from 'lucide-react';
import {
  AllowedMember,
  AuditAction,
  AuditLogRecord,
  AuditModule,
  CompanyDirectoryEntry,
  DialogState,
  JobProgress,
  JobRecord,
  MemberRole,
  SavedEmailRecord,
  SmtpDevSettings,
  SmtpMessageSummary,
  SuspensionRecord,
  ToastItem,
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
  createJobDoc,
  createSuspensionDoc,
  deleteJobDoc,
  deleteSavedEmailDoc,
  deleteSavedEmailsBatch,
  deleteSuspensionDoc,
  deleteVirtualMailboxDoc,
  importJobsToFirestore,
  importSuspensionsToFirestore,
  logSentEmailAudit,
  recordJobPaymentDoc,
  removeAllowedMemberDoc,
  saveEmailArchiveDoc,
  saveSmtpDevSettingsDoc,
  syncVirtualMailboxesBatch,
  toggleVirtualMailboxPinDoc,
  updateAllowedMemberDoc,
  updateJobDoc,
  updateJobProgressDoc,
  updateSavedEmailNoteDoc,
  updateSuspensionDoc,
  upsertVirtualMailboxDoc,
} from './utils/firestoreService';
import { formatFee, getDeadlineInfo, isDebtProgress } from './utils/formatters';
import { formatBytes } from './utils/smtpDevApi';
import { computeFirebaseStorageStats } from './utils/storageStats';
import {
  buildSuspensionCompanySummaries,
  extractSuspensionJobs,
  SuspensionWarningDays,
} from './utils/suspensionStats';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { DeadlineFilterValue, JobsView } from './components/JobsView';
import { SuspensionsView } from './components/SuspensionsView';
import {
  SuspensionStatsStatusFilter,
  SuspensionStatsView,
} from './components/SuspensionStatsView';
import { VirtualMailView } from './components/VirtualMailView';
import { GoogleDriveView } from './components/GoogleDriveView';
import { AuditLogsView } from './components/AuditLogsView';
import { MembersView } from './components/MembersView';
import { JobModal } from './components/JobModal';
import { DebtPaymentModal } from './components/DebtPaymentModal';
import { SuspensionModal } from './components/SuspensionModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ToastContainer } from './components/ToastContainer';
import { LoginScreen } from './components/LoginScreen';

function tsToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

const SUSPENSION_WARNING_STORAGE_KEY = 'hsdn_suspension_warning_days';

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

export default function App() {
  // Auth & Access Control State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accessStatus, setAccessStatus] = useState<'checking' | 'authorized' | 'unauthorized'>('checking');
  const [userRole, setUserRole] = useState<MemberRole>('staff');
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
  const [isLoadingData, setIsLoadingData] = useState(true);

  const [pendingJobDeadlineFilter, setPendingJobDeadlineFilter] =
    useState<DeadlineFilterValue>('all');
  const [pendingJobProgressFilter, setPendingJobProgressFilter] =
    useState<string>('all');
  const [suspensionWarningDays, setSuspensionWarningDays] =
    useState<SuspensionWarningDays>(loadSavedSuspensionWarningDays);
  const [pendingSuspensionFilter, setPendingSuspensionFilter] =
    useState<SuspensionStatsStatusFilter>('all');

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

    if (email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      setUserRole('admin');
      setAccessStatus('authorized');
      return;
    }

    const memberId = emailToMemberId(email);
    const memberRef = doc(db, 'allowedMembers', memberId);

    // Live check so admin grant or revocation takes effect immediately
    const unsubscribe = onSnapshot(
      memberRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setUserRole(data.role === 'admin' ? 'admin' : 'staff');
          setAccessStatus('authorized');
        } else {
          setAccessStatus('unauthorized');
          setJobs([]);
          setSuspensions([]);
          setAuditLogs([]);
          setMembers([]);
          setSmtpSettings(null);
          setSmtpSettingsLoaded(false);
          setVirtualMailboxes([]);
          setSavedEmails([]);
        }
      },
      async () => {
        // Fallback single read check
        try {
          const snap = await getDoc(memberRef);
          if (snap.exists()) {
            const data = snap.data();
            setUserRole(data.role === 'admin' ? 'admin' : 'staff');
            setAccessStatus('authorized');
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

  // 3. Real-time Firestore listeners (strictly gated on auth + approved membership)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid || accessStatus !== 'authorized') return;

    setIsLoadingData(true);
    let jobsReady = false;
    let suspReady = false;
    const markDone = () => {
      if (jobsReady && suspReady) setIsLoadingData(false);
    };

    const jobsQuery = query(
      collection(db, 'jobs'),
      orderBy('updatedAt', 'desc'),
      limit(500)
    );
    const unsubJobs = onSnapshot(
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
    );

    const suspQuery = query(
      collection(db, 'suspensions'),
      orderBy('updatedAt', 'desc'),
      limit(500)
    );
    const unsubSusp = onSnapshot(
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
    );

    const logsQuery = query(
      collection(db, 'auditLogs'),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    const unsubLogs = onSnapshot(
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
    );

    const smtpSettingsRef = doc(db, 'appSettings', 'smtpDev');
    const unsubSmtpSettings = onSnapshot(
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
    );

    const mailboxesQuery = query(
      collection(db, 'virtualMailboxes'),
      orderBy('updatedAt', 'desc'),
      limit(200)
    );
    const unsubMailboxes = onSnapshot(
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
    );

    const savedEmailsQuery = query(
      collection(db, 'savedEmails'),
      orderBy('savedAt', 'desc'),
      limit(300)
    );
    const unsubSavedEmails = onSnapshot(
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
    );

    return () => {
      unsubJobs();
      unsubSusp();
      unsubLogs();
      unsubSmtpSettings();
      unsubMailboxes();
      unsubSavedEmails();
    };
  }, [authReady, uid, accessStatus]);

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

  // Redirect non-admin away from members view if role changes
  useEffect(() => {
    if (activeView === 'members' && userRole !== 'admin') {
      setActiveView('dashboard');
    }
  }, [activeView, userRole]);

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

  const handleSignOut = async () => {
    await disconnectGoogleDrive();
    await signOut(auth);
    setActiveView('dashboard');
  };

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

    return Array.from(map.values()).sort((a, b) =>
      a.ten_cty.localeCompare(b.ten_cty, 'vi')
    );
  }, [jobs, suspensions]);

  const firebaseStorageStats = useMemo(
    () =>
      computeFirebaseStorageStats({
        jobs,
        suspensions,
        savedEmails,
        virtualMailboxes,
        auditLogs,
        members,
        smtpSettings,
      }),
    [jobs, suspensions, savedEmails, virtualMailboxes, auditLogs, members, smtpSettings]
  );

  const staffSuggestions = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.nhan_vien?.trim()) set.add(j.nhan_vien.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [jobs]);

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

  const suspensionStatsOverview = useMemo(() => {
    const summaries = buildSuspensionCompanySummaries(
      extractSuspensionJobs(jobs),
      suspensionWarningDays
    );
    return {
      mstCount: summaries.length,
      alertsCount: summaries.filter((g) => g.expiryAlert.needsContact).length,
    };
  }, [jobs, suspensionWarningDays]);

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
    role: MemberRole
  ) => {
    if (!user) return;
    try {
      await addAllowedMemberDoc(user, email, displayName, role);
      pushToast('Đã cấp quyền thành công', 'success', `${email} có thể đăng nhập ngay.`);
    } catch {
      pushToast('Không thể thêm thành viên', 'error');
    }
  };

  const handleChangeMemberRole = async (
    member: AllowedMember,
    nextRole: MemberRole
  ) => {
    if (!user) return;
    try {
      await updateAllowedMemberDoc(
        user,
        member.docId,
        member.email,
        member.displayName,
        nextRole
      );
      pushToast(
        'Đã cập nhật vai trò',
        'success',
        `${member.email} → ${nextRole === 'admin' ? 'Quản trị viên' : 'Nhân viên'}`
      );
    } catch {
      pushToast('Không thể cập nhật vai trò', 'error');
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

  // Auth Gate Renders
  if (!authReady || (user && accessStatus === 'checking')) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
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
      title: 'Google Drive',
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
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        jobsCount={jobs.length}
        suspensionsCount={suspensions.length}
        suspensionStatsCount={suspensionStatsOverview.mstCount}
        suspensionAlertsCount={suspensionStatsOverview.alertsCount}
        mailboxesCount={virtualMailboxes.length}
        urgentDeadlinesCount={urgentDeadlinesCount}
        auditLogsCount={auditLogs.length}
        membersCount={members.filter(
          (m) => m.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
        ).length}
        userName={user.displayName || user.email?.split('@')[0] || 'Thành viên'}
        userEmail={user.email || ''}
        userPhotoUrl={user.photoURL}
        userRole={userRole}
        onSignOut={handleSignOut}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-16 bg-white border-b border-[#E2E8F0] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20 shrink-0">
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
              <span className="hidden sm:inline text-[#64748B] whitespace-nowrap">
                Quản lý hồ sơ
              </span>
              <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#0F172A] truncate whitespace-nowrap">
                {currentMeta.title}
              </h1>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-[#16A34A] font-medium whitespace-nowrap">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Đồng bộ trực tiếp</span>
            </span>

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
        <main className="flex-1 p-4 sm:p-6 max-w-[1680px] w-full mx-auto">
          {activeView === 'dashboard' && (
            <DashboardView
              jobs={jobs}
              suspensions={suspensions}
              storageStats={firebaseStorageStats}
              isLoading={isLoadingData}
              warningDays={suspensionWarningDays}
              onChangeWarningDays={handleChangeSuspensionWarningDays}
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

          {activeView === 'jobs' && (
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
              onInlineProgressChange={handleInlineProgressChange}
              onOpenDebtPayment={(idx) => setDebtPaymentJobIndex(idx)}
              onImportFile={handleImportJobsFile}
              onExportNotify={(label) => pushToast(label, 'success')}
            />
          )}

          {activeView === 'suspensions' && (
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
              onImportFile={handleImportSuspensionsFile}
              onExportNotify={(label) => pushToast(label, 'success')}
            />
          )}

          {activeView === 'suspension_stats' && (
            <SuspensionStatsView
              jobs={jobs}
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
              onNavigateJobs={() => setActiveView('jobs')}
              onNotify={pushToast}
            />
          )}

          {activeView === 'mail' && (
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

          {activeView === 'drive' && (
            <GoogleDriveView
              accessToken={driveAccessToken}
              userEmail={user.email || ''}
              driveAccountEmail={driveAccountEmail}
              isConnecting={isConnectingDrive}
              companyDirectory={companyDirectory}
              jobs={jobs}
              suspensions={suspensions}
              mailboxes={virtualMailboxes}
              savedEmails={savedEmails}
              onConnectDrive={handleConnectGoogleDrive}
              onDisconnectDrive={handleDisconnectGoogleDrive}
              onTokenExpired={clearDriveAccessToken}
              onNotify={pushToast}
            />
          )}

          {activeView === 'audit' && (
            <AuditLogsView logs={auditLogs} isLoading={isLoadingData} />
          )}

          {activeView === 'members' && userRole === 'admin' && (
            <MembersView
              members={members}
              currentUserEmail={user.email || ''}
              isLoading={isLoadingData}
              onAddMember={handleAddMember}
              onChangeRole={handleChangeMemberRole}
              onRemoveMember={handleRemoveMember}
            />
          )}
        </main>
      </div>

      {/* Modals & Notifications */}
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

      <DebtPaymentModal
        isOpen={debtPaymentJobIndex !== null}
        job={debtPaymentJobIndex !== null ? jobs[debtPaymentJobIndex] ?? null : null}
        onClose={() => setDebtPaymentJobIndex(null)}
        onSubmitPayment={handleRecordDebtPayment}
      />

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

      <ConfirmDialog dialog={dialog} onClose={closeDialog} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
