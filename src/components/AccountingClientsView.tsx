import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BellRing,
  Building2,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileX2,
  FolderOpen,
  Globe,
  KeyRound,
  MapPin,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ACCOUNTING_CLIENT_STATUS_OPTIONS,
  ACCOUNTING_WEB_GROUP_OPTIONS,
  AccountingClient,
  AccountingWebAccount,
  AccountingWebAccountGroup,
  CompanyClosureRecord,
  JobRecord,
  ToastItem,
  TOKEN_HOLDER_OPTIONS,
  TOKEN_WARNING_OPTIONS,
  TokenHolderType,
  TokenWarningDays,
} from '../types';
import {
  addYearsToIsoDate,
  buildClientCredentialsMessage,
  buildTokenRenewalMessage,
  computeTokenExpiryAlert,
  downloadAccountingExcelTemplate,
  ExcelImportParseResult,
  exportAccountingClientsExcel,
  normalizeMst,
  parseAccountingExcelFile,
  TOKEN_PROVIDER_SUGGESTIONS,
  TokenExpiryLevel,
} from '../utils/accountingHelpers';
import {
  formatDateDisplay,
  formatFee,
  getTodayIsoDate,
  isSafeHttpUrl,
  removeVietnameseTones,
} from '../utils/formatters';
import {
  addDaysLocal,
  buildCompanyDispositionMap,
  buildLinkedSuspensionMap,
  dateToIso,
  formatClientSuspensionSummaryLine,
  resolveClientSuspensionProfile,
} from '../utils/taxSuspensionTracker';
import { AccountingExcelImportModal } from './AccountingExcelImportModal';
import { DrivePickerModal } from './DrivePickerModal';

export type AccountingClientsTab = 'clients' | 'accounts' | 'tokens';
type ClientSortField = 'default' | 'mst' | 'token_code' | 'token_expiry';
type SortDirection = 'asc' | 'desc';

interface AccountingClientsViewProps {
  clients: AccountingClient[];
  jobs?: JobRecord[];
  companyClosures?: CompanyClosureRecord[];
  isLoading: boolean;
  tokenWarningDays: TokenWarningDays;
  onChangeTokenWarningDays: (days: TokenWarningDays) => void;
  initialTab?: AccountingClientsTab | null;
  onConsumeInitialTab?: () => void;
  onAdd: () => void;
  onEdit: (client: AccountingClient, tab?: 'general' | 'token' | 'accounts') => void;
  onDelete: (client: AccountingClient) => void;
  onBulkDelete: (clientsToDelete: AccountingClient[], onDone?: () => void) => void;
  onBulkDeleteWebAccounts: (
    items: Array<{ client: AccountingClient; account: AccountingWebAccount }>,
    onDone?: () => void
  ) => void;
  onQuickRenewToken: (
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
  ) => Promise<void>;
  onQuickUpdateTokenDevice: (
    client: AccountingClient,
    patch: {
      token_code?: string;
      token_noi_giu?: string;
    }
  ) => Promise<void>;
  onQuickUpdateDriveLink: (client: AccountingClient, driveLink: string) => Promise<void>;
  onQuickResumeClient?: (client: AccountingClient, resumeDateIso: string) => Promise<void>;
  onOpenClosureModal?: (client: AccountingClient) => void;
  onImportExcel: (
    result: ExcelImportParseResult,
    mergeMode: 'merge' | 'replace'
  ) => Promise<void>;
  driveAccessToken: string | null;
  driveAccountEmail: string | null;
  isConnectingDrive: boolean;
  onConnectDrive: () => Promise<void>;
  onDisconnectDrive: () => Promise<void>;
  onDriveTokenExpired: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

type TokenStatusFilter = 'all' | 'needs_attention' | 'expired' | 'expiring_soon' | 'ok' | 'unknown';

interface FlattenedAccountRow {
  client: AccountingClient;
  account: AccountingWebAccount;
  rowKey: string;
}

export const AccountingClientsView: React.FC<AccountingClientsViewProps> = ({
  clients,
  jobs = [],
  companyClosures = [],
  isLoading,
  tokenWarningDays,
  onChangeTokenWarningDays,
  initialTab,
  onConsumeInitialTab,
  onAdd,
  onEdit,
  onDelete,
  onBulkDelete,
  onBulkDeleteWebAccounts,
  onQuickRenewToken,
  onQuickUpdateTokenDevice,
  onQuickUpdateDriveLink,
  onQuickResumeClient,
  onOpenClosureModal,
  onImportExcel,
  driveAccessToken,
  driveAccountEmail,
  isConnectingDrive,
  onConnectDrive,
  onDisconnectDrive,
  onDriveTokenExpired,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<AccountingClientsTab>('clients');
  const [resumingClientId, setResumingClientId] = useState<string | null>(null);
  const linkedSuspensionMap = useMemo(
    () => (jobs.length > 0 ? buildLinkedSuspensionMap(jobs) : new Map()),
    [jobs]
  );
  const dispositionMap = useMemo(
    () => buildCompanyDispositionMap(jobs, clients, companyClosures),
    [jobs, clients, companyClosures]
  );
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [cycleFilter, setCycleFilter] = useState<string>('all');
  const [tokenCodeFilter, setTokenCodeFilter] = useState<'all' | 'has_code' | 'missing_code'>('all');
  const [tokenLocationFilter, setTokenLocationFilter] = useState<string>('all');
  const [driveFilter, setDriveFilter] = useState<'all' | 'has_drive' | 'no_drive'>('all');
  const [sortBy, setSortBy] = useState<ClientSortField>('default');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [webGroupFilter, setWebGroupFilter] = useState<string>('all');
  const [tokenFilter, setTokenFilter] = useState<TokenStatusFilter>('all');
  const [tokenProviderFilter, setTokenProviderFilter] = useState<string>('all');

  const [expandedClientIds, setExpandedClientIds] = useState<Record<string, boolean>>({});
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showBulkDeleteMenu, setShowBulkDeleteMenu] = useState(false);
  const [selectedClientIds, setSelectedClientIds] = useState<Record<string, boolean>>({});
  const [selectedAccountKeys, setSelectedAccountKeys] = useState<Record<string, boolean>>({});

  // Compose credentials & Token (CKS) message modal state
  const [composeClientId, setComposeClientId] = useState<string | null>(null);
  const [composeIncludeToken, setComposeIncludeToken] = useState(true);
  const [composeIncludeTokenPin, setComposeIncludeTokenPin] = useState(true);
  const [composeIncludeWebPin, setComposeIncludeWebPin] = useState(true);
  const [composeSelectedAccIds, setComposeSelectedAccIds] = useState<Record<string, boolean>>({});
  const [composeText, setComposeText] = useState('');
  const [composeCopied, setComposeCopied] = useState(false);

  // Inline quick-edit state for Token label code & storage location on table
  const [inlineEdit, setInlineEdit] = useState<{
    docId: string;
    field: 'token_code' | 'token_noi_giu';
    value: string;
  } | null>(null);
  const [isSavingInline, setIsSavingInline] = useState(false);

  // Quick Google Drive link modal state
  const [driveEditTarget, setDriveEditTarget] = useState<AccountingClient | null>(null);
  const [driveLinkInput, setDriveLinkInput] = useState('');
  const [isSavingDriveLink, setIsSavingDriveLink] = useState(false);
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);

  // Excel import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [excelPreviewResult, setExcelPreviewResult] = useState<ExcelImportParseResult | null>(null);
  const [isParsingExcel, setIsParsingExcel] = useState(false);

  // Quick Token renewal modal state
  const [renewTarget, setRenewTarget] = useState<AccountingClient | null>(null);
  const [renewForm, setRenewForm] = useState({
    token_code: '',
    token_nha_cung_cap: '',
    token_serial: '',
    token_pin: '',
    token_ngay_cap: '',
    token_ngay_het_han: '',
    token_noi_giu: 'Văn phòng giữ' as TokenHolderType,
    token_ghi_chu: '',
  });
  const [showRenewPin, setShowRenewPin] = useState(false);
  const [isSavingRenew, setIsSavingRenew] = useState(false);

  const toggleSort = (field: Exclude<ClientSortField, 'default'>) => {
    if (sortBy !== field) {
      setSortBy(field);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortBy('default');
      setSortDir('asc');
    }
  };

  const sortDropdownValue = sortBy === 'default' ? 'default' : `${sortBy}:${sortDir}`;

  const handleSortDropdownChange = (val: string) => {
    if (val === 'default') {
      setSortBy('default');
      setSortDir('asc');
      return;
    }
    const [f, d] = val.split(':');
    if (
      (f === 'mst' || f === 'token_code' || f === 'token_expiry') &&
      (d === 'asc' || d === 'desc')
    ) {
      setSortBy(f);
      setSortDir(d);
    }
  };

  const openDriveEditModal = (client: AccountingClient) => {
    setDriveEditTarget(client);
    setDriveLinkInput(client.drive_link || '');
    setDrivePickerOpen(false);
  };

  const handleSubmitDriveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!driveEditTarget) return;
    const raw = driveLinkInput.trim();
    const normalized =
      raw && !isSafeHttpUrl(raw) && !raw.includes('://') && raw.includes('.')
        ? `https://${raw}`
        : raw;
    if (normalized && !isSafeHttpUrl(normalized)) {
      onNotify('Đường dẫn phải bắt đầu bằng https:// hoặc http://', 'warning');
      return;
    }
    setIsSavingDriveLink(true);
    try {
      await onQuickUpdateDriveLink(driveEditTarget, normalized);
      setDriveEditTarget(null);
    } finally {
      setIsSavingDriveLink(false);
    }
  };

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
      if (initialTab === 'tokens') {
        setTokenFilter('needs_attention');
      }
      onConsumeInitialTab?.();
    }
  }, [initialTab, onConsumeInitialTab]);

  const copyText = (text: string, key: string, label: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      onNotify(`Đã sao chép ${label}`, 'success');
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    });
  };

  const toggleSecret = (key: string) => {
    setRevealedSecrets((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleExpand = (id: string) => {
    setExpandedClientIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Enrich clients with computed Token expiry alert
  const enrichedClients = useMemo(() => {
    return clients.map((client) => ({
      client,
      tokenAlert: computeTokenExpiryAlert(client.token_ngay_het_han, tokenWarningDays),
    }));
  }, [clients, tokenWarningDays]);

  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      if (c.nhan_vien?.trim()) set.add(c.nhan_vien.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [clients]);

  const tokenProviderOptions = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      if (c.token_nha_cung_cap?.trim()) set.add(c.token_nha_cung_cap.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [clients]);

  const tokenLocationOptions = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      if (c.token_noi_giu?.trim()) set.add(c.token_noi_giu.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [clients]);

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
    tokenLocationOptions.forEach(add);
    return list;
  }, [tokenLocationOptions]);

  const duplicateTokenCodeSet = useMemo(() => {
    const counts = new Map<string, number>();
    clients.forEach((c) => {
      const norm = (c.token_code || '').trim().toUpperCase();
      if (!norm) return;
      counts.set(norm, (counts.get(norm) || 0) + 1);
    });
    const dups = new Set<string>();
    counts.forEach((cnt, code) => {
      if (cnt > 1) dups.add(code);
    });
    return dups;
  }, [clients]);

  const kpis = useMemo(() => {
    let activeCount = 0;
    let totalAccounts = 0;
    let expiredCount = 0;
    let expiringSoonCount = 0;
    let okCount = 0;
    let unknownCount = 0;

    for (const { client, tokenAlert } of enrichedClients) {
      if (client.trang_thai === 'Đang phục vụ') activeCount += 1;
      totalAccounts += client.web_accounts?.length || 0;
      if (tokenAlert.level === 'expired') expiredCount += 1;
      else if (tokenAlert.level === 'expiring_soon') expiringSoonCount += 1;
      else if (tokenAlert.level === 'ok') okCount += 1;
      else unknownCount += 1;
    }

    return {
      totalClients: clients.length,
      activeCount,
      totalAccounts,
      expiredCount,
      expiringSoonCount,
      tokenAttentionCount: expiredCount + expiringSoonCount,
      okCount,
      unknownCount,
    };
  }, [clients.length, enrichedClients]);

  const normalizedSearch = useMemo(
    () => removeVietnameseTones(deferredSearchTerm.trim().toLowerCase()),
    [deferredSearchTerm]
  );

  const compareClientsBySort = React.useCallback(
    (
      a: (typeof enrichedClients)[number],
      b: (typeof enrichedClients)[number]
    ): number => {
      const mult = sortDir === 'asc' ? 1 : -1;
      const mstCmp = () =>
        (a.client.mst || '')
          .trim()
          .localeCompare((b.client.mst || '').trim(), 'vi', { numeric: true, sensitivity: 'base' });

      if (sortBy === 'mst') {
        const aMst = (a.client.mst || '').trim();
        const bMst = (b.client.mst || '').trim();
        if (!aMst && !bMst) return 0;
        if (!aMst) return 1;
        if (!bMst) return -1;
        return aMst.localeCompare(bMst, 'vi', { numeric: true, sensitivity: 'base' }) * mult;
      }

      if (sortBy === 'token_code') {
        const aCode = (a.client.token_code || '').trim();
        const bCode = (b.client.token_code || '').trim();
        if (!aCode && !bCode) return mstCmp();
        if (!aCode) return 1;
        if (!bCode) return -1;
        const cmp = aCode.localeCompare(bCode, 'vi', { numeric: true, sensitivity: 'base' });
        return cmp !== 0 ? cmp * mult : mstCmp();
      }

      if (sortBy === 'token_expiry') {
        const aTime = a.tokenAlert.expiryDate?.getTime();
        const bTime = b.tokenAlert.expiryDate?.getTime();
        if (aTime === undefined && bTime === undefined) return mstCmp();
        if (aTime === undefined) return 1;
        if (bTime === undefined) return -1;
        return aTime !== bTime ? (aTime - bTime) * mult : mstCmp();
      }

      return 0;
    },
    [sortBy, sortDir]
  );

  // Filtered & sorted clients for Tab 1
  const filteredClients = useMemo(() => {
    const list = enrichedClients.filter(({ client }) => {
      if (statusFilter !== 'all' && client.trang_thai !== statusFilter) return false;
      if (staffFilter !== 'all' && (client.nhan_vien || '').trim() !== staffFilter) return false;
      if (cycleFilter !== 'all' && client.ky_ke_khai !== cycleFilter) return false;
      if (tokenCodeFilter === 'has_code' && !(client.token_code || '').trim()) return false;
      if (tokenCodeFilter === 'missing_code' && Boolean((client.token_code || '').trim())) return false;
      if (driveFilter === 'has_drive' && !(client.drive_link || '').trim()) return false;
      if (driveFilter === 'no_drive' && Boolean((client.drive_link || '').trim())) return false;
      if (tokenLocationFilter !== 'all') {
        const loc = (client.token_noi_giu || '').trim();
        if (tokenLocationFilter === '__empty__') {
          if (loc) return false;
        } else if (loc !== tokenLocationFilter) {
          return false;
        }
      }
      if (normalizedSearch) {
        const hay = removeVietnameseTones(
          `${client.mst} ${client.token_code || ''} ${client.token_noi_giu || ''} ${client.token_serial || ''} ${client.ten_cty} ${client.ten_khach} ${client.sdt} ${client.email} ${client.nhan_vien} ${client.token_nha_cung_cap}`.toLowerCase()
        );
        if (!hay.includes(normalizedSearch)) return false;
      }
      return true;
    });

    if (sortBy === 'default') return list;
    return [...list].sort(compareClientsBySort);
  }, [
    enrichedClients,
    statusFilter,
    staffFilter,
    cycleFilter,
    tokenCodeFilter,
    tokenLocationFilter,
    driveFilter,
    normalizedSearch,
    sortBy,
    compareClientsBySort,
  ]);

  const hasClientFilters =
    statusFilter !== 'all' ||
    staffFilter !== 'all' ||
    cycleFilter !== 'all' ||
    tokenCodeFilter !== 'all' ||
    tokenLocationFilter !== 'all' ||
    driveFilter !== 'all' ||
    Boolean(normalizedSearch);

  // Faceted counts for Tab 1 dropdowns (each facet applies all other active filters)
  const clientFilterCounts = useMemo(() => {
    const status: Record<string, number> = { all: 0 };
    const tokenCode = { all: 0, has_code: 0, missing_code: 0 };
    const tokenLocation: Record<string, number> = { all: 0, __empty__: 0 };
    const drive = { all: 0, has_drive: 0, no_drive: 0 };
    const cycle: Record<string, number> = { all: 0, Quý: 0, Tháng: 0 };
    const staff: Record<string, number> = { all: 0 };

    for (const { client } of enrichedClients) {
      if (normalizedSearch) {
        const hay = removeVietnameseTones(
          `${client.mst} ${client.token_code || ''} ${client.token_noi_giu || ''} ${client.token_serial || ''} ${client.ten_cty} ${client.ten_khach} ${client.sdt} ${client.email} ${client.nhan_vien} ${client.token_nha_cung_cap}`.toLowerCase()
        );
        if (!hay.includes(normalizedSearch)) continue;
      }

      const loc = (client.token_noi_giu || '').trim();
      const hasCode = Boolean((client.token_code || '').trim());
      const hasDrive = Boolean((client.drive_link || '').trim());
      const staffName = (client.nhan_vien || '').trim();

      const matchStatus = statusFilter === 'all' || client.trang_thai === statusFilter;
      const matchStaff = staffFilter === 'all' || staffName === staffFilter;
      const matchCycle = cycleFilter === 'all' || client.ky_ke_khai === cycleFilter;
      const matchTokenCode =
        tokenCodeFilter === 'all' ||
        (tokenCodeFilter === 'has_code' ? hasCode : !hasCode);
      const matchDrive =
        driveFilter === 'all' || (driveFilter === 'has_drive' ? hasDrive : !hasDrive);
      const matchLocation =
        tokenLocationFilter === 'all' ||
        (tokenLocationFilter === '__empty__' ? !loc : loc === tokenLocationFilter);

      if (matchStaff && matchCycle && matchTokenCode && matchDrive && matchLocation) {
        status.all += 1;
        status[client.trang_thai] = (status[client.trang_thai] || 0) + 1;
      }
      if (matchStatus && matchStaff && matchCycle && matchDrive && matchLocation) {
        tokenCode.all += 1;
        if (hasCode) tokenCode.has_code += 1;
        else tokenCode.missing_code += 1;
      }
      if (matchStatus && matchStaff && matchCycle && matchTokenCode && matchDrive) {
        tokenLocation.all += 1;
        if (loc) tokenLocation[loc] = (tokenLocation[loc] || 0) + 1;
        else tokenLocation.__empty__ += 1;
      }
      if (matchStatus && matchStaff && matchCycle && matchTokenCode && matchLocation) {
        drive.all += 1;
        if (hasDrive) drive.has_drive += 1;
        else drive.no_drive += 1;
      }
      if (matchStatus && matchStaff && matchTokenCode && matchDrive && matchLocation) {
        cycle.all += 1;
        if (client.ky_ke_khai) cycle[client.ky_ke_khai] = (cycle[client.ky_ke_khai] || 0) + 1;
      }
      if (matchStatus && matchCycle && matchTokenCode && matchDrive && matchLocation) {
        staff.all += 1;
        if (staffName) staff[staffName] = (staff[staffName] || 0) + 1;
      }
    }

    return { status, tokenCode, tokenLocation, drive, cycle, staff };
  }, [
    enrichedClients,
    statusFilter,
    staffFilter,
    cycleFilter,
    tokenCodeFilter,
    tokenLocationFilter,
    driveFilter,
    normalizedSearch,
  ]);

  // Selection helpers for bulk delete
  const selectableFilteredClients = useMemo(
    () => filteredClients.map((x) => x.client).filter((c) => Boolean(c.docId)),
    [filteredClients]
  );

  const selectedClients = useMemo(
    () => clients.filter((c) => Boolean(c.docId && selectedClientIds[c.docId])),
    [clients, selectedClientIds]
  );

  const allFilteredClientsSelected =
    selectableFilteredClients.length > 0 &&
    selectableFilteredClients.every((c) => Boolean(selectedClientIds[c.docId!]));

  const toggleSelectAllFilteredClients = () => {
    setSelectedClientIds((prev) => {
      const next = { ...prev };
      if (allFilteredClientsSelected) {
        selectableFilteredClients.forEach((c) => {
          delete next[c.docId!];
        });
      } else {
        selectableFilteredClients.forEach((c) => {
          next[c.docId!] = true;
        });
      }
      return next;
    });
  };

  const toggleSelectClient = (docId: string) => {
    setSelectedClientIds((prev) => {
      const next = { ...prev };
      if (next[docId]) delete next[docId];
      else next[docId] = true;
      return next;
    });
  };

  // Flattened web accounts for Tab 2
  const flattenedAccounts = useMemo<FlattenedAccountRow[]>(() => {
    const rows: FlattenedAccountRow[] = [];
    for (const client of clients) {
      for (const account of client.web_accounts || []) {
        if (webGroupFilter !== 'all' && account.nhom !== webGroupFilter) continue;
        if (normalizedSearch) {
          const hay = removeVietnameseTones(
            `${client.mst} ${client.ten_cty} ${account.nhom} ${account.ten_trang} ${account.url} ${account.ten_dang_nhap} ${account.ghi_chu}`.toLowerCase()
          );
          if (!hay.includes(normalizedSearch)) continue;
        }
        rows.push({
          client,
          account,
          rowKey: `${client.docId || client.mst}_${account.id}`,
        });
      }
    }
    return rows;
  }, [clients, webGroupFilter, normalizedSearch]);

  const hasAccountFilters = webGroupFilter !== 'all' || Boolean(normalizedSearch);

  const webGroupCounts = useMemo(() => {
    const counts: Record<string, number> = { all: 0 };
    for (const client of clients) {
      for (const account of client.web_accounts || []) {
        if (normalizedSearch) {
          const hay = removeVietnameseTones(
            `${client.mst} ${client.ten_cty} ${account.nhom} ${account.ten_trang} ${account.url} ${account.ten_dang_nhap} ${account.ghi_chu}`.toLowerCase()
          );
          if (!hay.includes(normalizedSearch)) continue;
        }
        counts.all += 1;
        counts[account.nhom] = (counts[account.nhom] || 0) + 1;
      }
    }
    return counts;
  }, [clients, normalizedSearch]);

  // Selection helpers for bulk deleting web accounts in Tab 2
  const allAccountRowsMap = useMemo(() => {
    const map = new Map<string, FlattenedAccountRow>();
    for (const client of clients) {
      if (!client.docId) continue;
      for (const account of client.web_accounts || []) {
        const key = `${client.docId}_${account.id}`;
        map.set(key, { client, account, rowKey: key });
      }
    }
    return map;
  }, [clients]);

  const selectableFilteredAccountRows = useMemo(
    () => flattenedAccounts.filter((r) => Boolean(r.client.docId)),
    [flattenedAccounts]
  );

  const selectedAccountRows = useMemo(
    () =>
      Object.keys(selectedAccountKeys)
        .filter((k) => selectedAccountKeys[k])
        .map((k) => allAccountRowsMap.get(k))
        .filter((r): r is FlattenedAccountRow => Boolean(r)),
    [selectedAccountKeys, allAccountRowsMap]
  );

  const allFilteredAccountsSelected =
    selectableFilteredAccountRows.length > 0 &&
    selectableFilteredAccountRows.every((r) => Boolean(selectedAccountKeys[r.rowKey]));

  const toggleSelectAllFilteredAccounts = () => {
    setSelectedAccountKeys((prev) => {
      const next = { ...prev };
      if (allFilteredAccountsSelected) {
        selectableFilteredAccountRows.forEach((r) => {
          delete next[r.rowKey];
        });
      } else {
        selectableFilteredAccountRows.forEach((r) => {
          next[r.rowKey] = true;
        });
      }
      return next;
    });
  };

  const toggleSelectAccountRow = (rowKey: string) => {
    setSelectedAccountKeys((prev) => {
      const next = { ...prev };
      if (next[rowKey]) delete next[rowKey];
      else next[rowKey] = true;
      return next;
    });
  };

  // Compose credentials & Token (CKS) message helpers
  const composeClient = useMemo(
    () =>
      composeClientId
        ? clients.find((c) => (c.docId || c.mst) === composeClientId) || null
        : null,
    [clients, composeClientId]
  );

  const regenerateComposeMessage = (
    target: AccountingClient,
    incToken: boolean,
    incTokenPin: boolean,
    incWebPin: boolean,
    accSelection: Record<string, boolean>
  ) => {
    const selectedIds = (target.web_accounts || [])
      .filter((acc) => accSelection[acc.id] !== false)
      .map((acc) => acc.id);
    setComposeText(
      buildClientCredentialsMessage(target, tokenWarningDays, {
        includeToken: incToken,
        includeTokenPin: incTokenPin,
        includeWebPin: incWebPin,
        selectedAccountIds: selectedIds,
      })
    );
  };

  const openComposeCredentialsModal = (targetClient: AccountingClient) => {
    const id = targetClient.docId || targetClient.mst;
    const initAccSelection: Record<string, boolean> = {};
    (targetClient.web_accounts || []).forEach((acc) => {
      initAccSelection[acc.id] = true;
    });
    setComposeClientId(id);
    setComposeIncludeToken(true);
    setComposeIncludeTokenPin(true);
    setComposeIncludeWebPin(true);
    setComposeSelectedAccIds(initAccSelection);
    setComposeCopied(false);
    regenerateComposeMessage(targetClient, true, true, true, initAccSelection);
  };

  const handleSwitchComposeClient = (nextId: string) => {
    const nextClient = clients.find((c) => (c.docId || c.mst) === nextId);
    if (!nextClient) return;
    openComposeCredentialsModal(nextClient);
  };

  // Filtered & urgency-sorted tokens for Tab 3
  const filteredTokens = useMemo(() => {
    const levelRank: Record<TokenExpiryLevel, number> = {
      expired: 0,
      expiring_soon: 1,
      ok: 2,
      unknown: 3,
    };

    return enrichedClients
      .filter(({ client, tokenAlert }) => {
        if (tokenFilter === 'needs_attention' && !tokenAlert.needsAttention) return false;
        if (tokenFilter === 'expired' && tokenAlert.level !== 'expired') return false;
        if (tokenFilter === 'expiring_soon' && tokenAlert.level !== 'expiring_soon') return false;
        if (tokenFilter === 'ok' && tokenAlert.level !== 'ok') return false;
        if (tokenFilter === 'unknown' && tokenAlert.level !== 'unknown') return false;
        if (
          tokenProviderFilter !== 'all' &&
          (client.token_nha_cung_cap || '').trim() !== tokenProviderFilter
        ) {
          return false;
        }
        if (tokenCodeFilter === 'has_code' && !(client.token_code || '').trim()) return false;
        if (tokenCodeFilter === 'missing_code' && Boolean((client.token_code || '').trim())) {
          return false;
        }
        if (tokenLocationFilter !== 'all') {
          const loc = (client.token_noi_giu || '').trim();
          if (tokenLocationFilter === '__empty__') {
            if (loc) return false;
          } else if (loc !== tokenLocationFilter) {
            return false;
          }
        }
        if (normalizedSearch) {
          const hay = removeVietnameseTones(
            `${client.mst} ${client.token_code || ''} ${client.ten_cty} ${client.ten_khach} ${client.sdt} ${client.token_nha_cung_cap} ${client.token_serial} ${client.token_noi_giu}`.toLowerCase()
          );
          if (!hay.includes(normalizedSearch)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy !== 'default') {
          return compareClientsBySort(a, b);
        }
        const ra = levelRank[a.tokenAlert.level];
        const rb = levelRank[b.tokenAlert.level];
        if (ra !== rb) return ra - rb;
        const da = a.tokenAlert.daysUntilExpiry ?? 99999;
        const db = b.tokenAlert.daysUntilExpiry ?? 99999;
        return da - db;
      });
  }, [
    enrichedClients,
    tokenFilter,
    tokenProviderFilter,
    tokenCodeFilter,
    tokenLocationFilter,
    normalizedSearch,
    sortBy,
    compareClientsBySort,
  ]);

  const hasTokenFilters =
    tokenFilter !== 'all' ||
    tokenProviderFilter !== 'all' ||
    tokenCodeFilter !== 'all' ||
    tokenLocationFilter !== 'all' ||
    Boolean(normalizedSearch);

  const tokenFacetCounts = useMemo(() => {
    const status = {
      all: 0,
      needs_attention: 0,
      expired: 0,
      expiring_soon: 0,
      ok: 0,
      unknown: 0,
    };
    for (const { client, tokenAlert } of enrichedClients) {
      if (
        tokenProviderFilter !== 'all' &&
        (client.token_nha_cung_cap || '').trim() !== tokenProviderFilter
      ) {
        continue;
      }
      if (tokenCodeFilter === 'has_code' && !(client.token_code || '').trim()) continue;
      if (tokenCodeFilter === 'missing_code' && Boolean((client.token_code || '').trim())) {
        continue;
      }
      if (tokenLocationFilter !== 'all') {
        const loc = (client.token_noi_giu || '').trim();
        if (tokenLocationFilter === '__empty__') {
          if (loc) continue;
        } else if (loc !== tokenLocationFilter) {
          continue;
        }
      }
      if (normalizedSearch) {
        const hay = removeVietnameseTones(
          `${client.mst} ${client.token_code || ''} ${client.ten_cty} ${client.ten_khach} ${client.sdt} ${client.token_nha_cung_cap} ${client.token_serial} ${client.token_noi_giu}`.toLowerCase()
        );
        if (!hay.includes(normalizedSearch)) continue;
      }
      status.all += 1;
      if (tokenAlert.needsAttention) status.needs_attention += 1;
      status[tokenAlert.level] += 1;
    }
    return status;
  }, [
    enrichedClients,
    tokenProviderFilter,
    tokenCodeFilter,
    tokenLocationFilter,
    normalizedSearch,
  ]);

  const exportTargetClients = useMemo<AccountingClient[]>(() => {
    if (activeTab === 'tokens') {
      return filteredTokens.map((x) => x.client);
    }
    if (activeTab === 'accounts') {
      if (!hasAccountFilters) return clients;
      const byKey = new Map<string, AccountingClient>();
      for (const row of flattenedAccounts) {
        const key = row.client.docId || row.client.mst;
        const existing = byKey.get(key);
        if (!existing) {
          byKey.set(key, { ...row.client, web_accounts: [row.account] });
        } else {
          existing.web_accounts = [...(existing.web_accounts || []), row.account];
        }
      }
      return Array.from(byKey.values());
    }
    return filteredClients.map((x) => x.client);
  }, [activeTab, clients, filteredClients, filteredTokens, flattenedAccounts, hasAccountFilters]);

  const isExportFiltered =
    (activeTab === 'clients' && hasClientFilters) ||
    (activeTab === 'tokens' && hasTokenFilters) ||
    (activeTab === 'accounts' && hasAccountFilters);

  const handleSelectExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsParsingExcel(true);
    try {
      const parsed = await parseAccountingExcelFile(file, clients);
      setExcelPreviewResult(parsed);
    } catch (err) {
      onNotify(
        'Không thể đọc file Excel',
        'error',
        err instanceof Error ? err.message : 'Vui lòng kiểm tra lại định dạng tệp .xlsx / .xls / .csv.'
      );
    } finally {
      setIsParsingExcel(false);
    }
  };

  const openQuickRenew = (client: AccountingClient) => {
    setRenewTarget(client);
    setShowRenewPin(false);
    setRenewForm({
      token_code: client.token_code || '',
      token_nha_cung_cap: client.token_nha_cung_cap || '',
      token_serial: client.token_serial || '',
      token_pin: client.token_pin || '',
      token_ngay_cap: client.token_ngay_cap || getTodayIsoDate(),
      token_ngay_het_han: client.token_ngay_het_han || '',
      token_noi_giu: client.token_noi_giu || '',
      token_ghi_chu: client.token_ghi_chu || '',
    });
  };

  const startInlineEdit = (
    client: AccountingClient,
    field: 'token_code' | 'token_noi_giu'
  ) => {
    if (!client.docId) return;
    setInlineEdit({
      docId: client.docId,
      field,
      value: field === 'token_code' ? client.token_code || '' : client.token_noi_giu || '',
    });
  };

  const cancelInlineEdit = () => {
    if (isSavingInline) return;
    setInlineEdit(null);
  };

  const commitInlineEdit = async (client: AccountingClient) => {
    if (!inlineEdit || !client.docId || inlineEdit.docId !== client.docId) return;
    const trimmed = inlineEdit.value.trim();
    const prevValue =
      inlineEdit.field === 'token_code'
        ? (client.token_code || '').trim()
        : (client.token_noi_giu || '').trim();

    if (trimmed === prevValue) {
      setInlineEdit(null);
      return;
    }

    setIsSavingInline(true);
    try {
      await onQuickUpdateTokenDevice(
        client,
        inlineEdit.field === 'token_code'
          ? { token_code: trimmed }
          : { token_noi_giu: trimmed }
      );
      setInlineEdit(null);
    } catch {
      // Keep inline input open so user can retry; parent displays error toast
    } finally {
      setIsSavingInline(false);
    }
  };

  const handleSubmitRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewTarget) return;
    if (!renewForm.token_ngay_het_han) {
      onNotify('Vui lòng chọn ngày hết hạn mới của Token', 'warning');
      return;
    }
    setIsSavingRenew(true);
    try {
      await onQuickRenewToken(renewTarget, renewForm);
      setRenewTarget(null);
    } finally {
      setIsSavingRenew(false);
    }
  };

  const renderInlineTokenCode = (client: AccountingClient, keyPrefix: string) => {
    const rowId = client.docId || client.mst;
    const isEditing =
      Boolean(client.docId) &&
      inlineEdit?.docId === client.docId &&
      inlineEdit?.field === 'token_code';
    const normCode = (client.token_code || '').trim().toUpperCase();
    const isDup = Boolean(normCode) && duplicateTokenCodeSet.has(normCode);

    if (isEditing && inlineEdit) {
      return (
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={inlineEdit.value}
            maxLength={60}
            autoFocus
            disabled={isSavingInline}
            onChange={(e) =>
              setInlineEdit((prev) => (prev ? { ...prev, value: e.target.value } : null))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitInlineEdit(client);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelInlineEdit();
              }
            }}
            placeholder="VD: T01, A12..."
            className="w-24 px-1.5 py-0.5 text-xs font-mono bg-white border border-[#1D4ED8] rounded focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
          />
          <button
            type="button"
            disabled={isSavingInline}
            onClick={() => commitInlineEdit(client)}
            className="p-1 text-[#16A34A] hover:bg-[#F0FDF4] rounded"
            title="Lưu Mã số Token (Enter)"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={isSavingInline}
            onClick={cancelInlineEdit}
            className="p-1 text-[#64748B] hover:bg-[#F1F5F9] rounded"
            title="Hủy (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    if (client.token_code) {
      return (
        <div className="flex items-center gap-1 group">
          <button
            type="button"
            onClick={() => startInlineEdit(client, 'token_code')}
            title={
              isDup
                ? 'Cảnh báo: Mã số Token đang trùng với doanh nghiệp khác. Bấm để sửa nhanh'
                : 'Bấm để sửa nhanh Mã số Token'
            }
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-xs font-semibold tabular-nums transition-colors ${
              isDup
                ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#B45309] hover:border-[#F59E0B]'
                : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A] hover:border-[#1D4ED8] hover:text-[#1D4ED8]'
            }`}
          >
            {isDup ? (
              <AlertTriangle className="w-3 h-3 shrink-0 text-[#D97706]" />
            ) : (
              <Tag className="w-3 h-3 shrink-0 text-[#64748B]" />
            )}
            <span>{client.token_code}</span>
          </button>
          <button
            type="button"
            onClick={() => copyText(client.token_code, `${keyPrefix}-tcode-${rowId}`, 'Mã số Token')}
            className="text-[#94A3B8] hover:text-[#1D4ED8] opacity-70 group-hover:opacity-100"
            title="Sao chép Mã số Token"
          >
            {copiedKey === `${keyPrefix}-tcode-${rowId}` ? (
              <Check className="w-3 h-3 text-[#16A34A]" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => startInlineEdit(client, 'token_code')}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[#64748B] hover:text-[#1D4ED8] border border-dashed border-[#CBD5E1] hover:border-[#93C5FD] rounded transition-colors"
        title="Bấm để nhập nhanh Mã số dán lên USB Token"
      >
        <Plus className="w-3 h-3 shrink-0" />
        <span>Gắn mã</span>
      </button>
    );
  };

  const renderInlineTokenLocation = (client: AccountingClient) => {
    const isEditing =
      Boolean(client.docId) &&
      inlineEdit?.docId === client.docId &&
      inlineEdit?.field === 'token_noi_giu';
    const loc = (client.token_noi_giu || '').trim();
    const isClientHeld = removeVietnameseTones(loc.toLowerCase()).includes('khach');

    if (isEditing && inlineEdit) {
      return (
        <div className="flex items-center gap-1 mt-1">
          <input
            type="text"
            list="token-location-datalist"
            value={inlineEdit.value}
            maxLength={120}
            autoFocus
            disabled={isSavingInline}
            onChange={(e) =>
              setInlineEdit((prev) => (prev ? { ...prev, value: e.target.value } : null))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitInlineEdit(client);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelInlineEdit();
              }
            }}
            placeholder="Hộp 1, Bàn Lan, Khách giữ..."
            className="w-36 px-1.5 py-0.5 text-[11px] bg-white border border-[#1D4ED8] rounded focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
          />
          <button
            type="button"
            disabled={isSavingInline}
            onClick={() => commitInlineEdit(client)}
            className="p-0.5 text-[#16A34A] hover:bg-[#F0FDF4] rounded"
            title="Lưu Nơi cất Token (Enter)"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={isSavingInline}
            onClick={cancelInlineEdit}
            className="p-0.5 text-[#64748B] hover:bg-[#F1F5F9] rounded"
            title="Hủy (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => startInlineEdit(client, 'token_noi_giu')}
        title={
          loc
            ? `Nơi cất Token: ${loc} (bấm để đổi nhanh)`
            : 'Bấm để ghi nơi cất / vị trí USB Token'
        }
        className={`mt-1 inline-flex items-center gap-1 text-[11px] max-w-[165px] group text-left transition-colors ${
          loc
            ? isClientHeld
              ? 'text-[#B45309] hover:text-[#92400E] font-medium'
              : 'text-[#475569] hover:text-[#1D4ED8]'
            : 'text-[#94A3B8] hover:text-[#1D4ED8]'
        }`}
      >
        <MapPin className="w-3 h-3 shrink-0 opacity-75" />
        <span className="truncate">{loc || '+ Nơi cất'}</span>
        <Pencil className="w-2.5 h-2.5 shrink-0 opacity-0 group-hover:opacity-75" />
      </button>
    );
  };

  if (isLoading && clients.length === 0) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white border border-[#E2E8F0] rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-96 bg-white border border-[#E2E8F0] rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem-12px)] lg:h-[calc(100vh-4rem-12px)] flex flex-col gap-3">
      {/* Shared free-text Token storage location suggestions */}
      <datalist id="token-location-datalist">
        {tokenLocationSuggestions.map((loc) => (
          <option key={loc} value={loc} />
        ))}
      </datalist>

      {/* Hidden Excel File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        onChange={handleSelectExcelFile}
        className="hidden"
      />

      {/* Top KPI Strip */}
      <div className="shrink-0 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => setActiveTab('clients')}
          className={`text-left bg-white border rounded-xl p-4 transition-colors ${
            activeTab === 'clients' ? 'border-[#1D4ED8]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="text-xs font-medium text-[#64748B]">Doanh nghiệp Dịch vụ Kế toán</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
              {kpis.totalClients}
            </span>
            <span className="text-xs text-[#16A34A] font-medium tabular-nums">
              · {kpis.activeCount} đang phục vụ
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('accounts')}
          className={`text-left bg-white border rounded-xl p-4 transition-colors ${
            activeTab === 'accounts' ? 'border-[#1D4ED8]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="text-xs font-medium text-[#64748B]">Kho tài khoản trang web</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
              {kpis.totalAccounts}
            </span>
            <span className="text-xs text-[#64748B]">cổng đã lưu (ẩn mật khẩu mặc định)</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('tokens');
            setTokenFilter(kpis.tokenAttentionCount > 0 ? 'needs_attention' : 'all');
          }}
          className={`text-left border rounded-xl p-4 transition-colors ${
            kpis.tokenAttentionCount > 0
              ? 'bg-[#FFF1F2]/60 border-[#FECDD3] hover:border-[#FDA4AF]'
              : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium">
            <span className={kpis.tokenAttentionCount > 0 ? 'text-[#BE123C] font-semibold' : 'text-[#64748B]'}>
              Token (CKS) cần gia hạn (≤ {tokenWarningDays} ngày)
            </span>
            <KeyRound
              className={`w-3.5 h-3.5 ${
                kpis.tokenAttentionCount > 0 ? 'text-[#BE123C]' : 'text-[#94A3B8]'
              }`}
            />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                kpis.expiredCount > 0
                  ? 'text-[#DC2626]'
                  : kpis.expiringSoonCount > 0
                  ? 'text-[#D97706]'
                  : 'text-[#16A34A]'
              }`}
            >
              {kpis.tokenAttentionCount}
            </span>
            <span className="text-xs text-[#64748B] tabular-nums">
              {kpis.expiredCount} hết hạn · {kpis.expiringSoonCount} sắp hết hạn
            </span>
          </div>
        </button>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex flex-col justify-between">
          <div className="text-xs font-medium text-[#64748B]">
            Cập nhật hàng loạt từ Excel
          </div>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                downloadAccountingExcelTemplate();
                onNotify('Đã tải file Excel mẫu (2 sheet)', 'success');
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>File mẫu</span>
            </button>
            <button
              type="button"
              disabled={isParsingExcel}
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>{isParsingExcel ? 'Đang đọc...' : 'Nhập Excel'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Panel */}
      <div className="flex-1 min-h-[380px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Mode Tabs & Actions */}
        <div className="px-4 sm:px-5 pt-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFC]/70">
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('clients')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'clients'
                  ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white rounded-t-lg'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">
                Danh sách DN (
                {hasClientFilters
                  ? `${filteredClients.length}/${clients.length}`
                  : clients.length}
                )
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('accounts')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'accounts'
                  ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white rounded-t-lg'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">
                Kho tài khoản Web (
                {hasAccountFilters
                  ? `${flattenedAccounts.length}/${kpis.totalAccounts}`
                  : kpis.totalAccounts}
                )
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('tokens')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'tokens'
                  ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white rounded-t-lg'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">
                Thời hạn Token (
                {hasTokenFilters
                  ? `${filteredTokens.length}/${clients.length}`
                  : clients.length}
                )
              </span>
              {kpis.tokenAttentionCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] font-bold text-[#DC2626]">
                  · {kpis.tokenAttentionCount} cần gia hạn
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 pb-2.5 shrink-0">
            {clients.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    setShowBulkDeleteMenu((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DC2626] bg-[#FFF1F2] hover:bg-[#FFE4E6] border border-[#FECDD3] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  title="Xóa hàng loạt khách hàng kế toán nếu nhập nhầm dữ liệu"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Xóa hàng loạt</span>
                  <ChevronDown className="w-3 h-3 shrink-0" />
                </button>
                {showBulkDeleteMenu && (
                  <div className="absolute right-0 top-full mt-1 w-64 bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-20 py-1 text-xs">
                    {selectedClients.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowBulkDeleteMenu(false);
                          onBulkDelete(selectedClients, () => setSelectedClientIds({}));
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-[#FFF1F2] text-[#BE123C]"
                      >
                        <div className="font-semibold">
                          Xóa các DN đã tích chọn ({selectedClients.length})
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Chỉ xóa những dòng bạn đang đánh dấu
                        </div>
                      </button>
                    )}
                    {activeTab === 'clients' &&
                      selectableFilteredClients.length > 0 &&
                      selectableFilteredClients.length < clients.length && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowBulkDeleteMenu(false);
                            onBulkDelete(selectableFilteredClients, () => setSelectedClientIds({}));
                          }}
                          className="w-full text-left px-3.5 py-2 hover:bg-[#FFF1F2] text-[#BE123C] border-t border-[#F1F5F9] first:border-t-0"
                        >
                          <div className="font-semibold">
                            Xóa DN theo bộ lọc hiện tại ({selectableFilteredClients.length})
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            Xóa toàn bộ kết quả đang lọc ở bảng
                          </div>
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowBulkDeleteMenu(false);
                        onBulkDelete(clients, () => setSelectedClientIds({}));
                      }}
                      className="w-full text-left px-3.5 py-2 hover:bg-[#FFF1F2] text-[#DC2626] border-t border-[#F1F5F9] first:border-t-0"
                    >
                      <div className="font-semibold">
                        Xóa toàn bộ KH Kế toán ({clients.length} DN)
                      </div>
                      <div className="text-[11px] text-[#B91C1C]">
                        Dùng khi nhập nhầm file Excel để nhập lại sạch sẽ
                      </div>
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowBulkDeleteMenu(false);
                  setShowExportMenu((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                <span className="tabular-nums">
                  {isExportFiltered
                    ? `Xuất Excel (${exportTargetClients.length})`
                    : 'Xuất Excel'}
                </span>
                <ChevronDown className="w-3 h-3 shrink-0" />
              </button>
              {showExportMenu && (
                <div className="absolute right-0 top-full mt-1 w-64 bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-20 py-1 text-xs">
                  <div className="px-3.5 py-1.5 text-[11px] font-medium text-[#475569] bg-[#F8FAFC] border-b border-[#E2E8F0] tabular-nums">
                    {isExportFiltered
                      ? `Theo bộ lọc hiện tại: ${exportTargetClients.length}/${clients.length} DN`
                      : `Toàn bộ danh sách: ${exportTargetClients.length} DN`}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      if (exportTargetClients.length === 0) {
                        onNotify('Không có doanh nghiệp nào theo bộ lọc hiện tại để xuất Excel', 'warning');
                        return;
                      }
                      exportAccountingClientsExcel(exportTargetClients, tokenWarningDays, false);
                      onNotify(
                        `Đã xuất Excel ${exportTargetClients.length} DN (ẩn mật khẩu & mã PIN)`,
                        'success'
                      );
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-[#F8FAFC] text-[#0F172A]"
                  >
                    <div className="font-medium">Xuất an toàn (ẩn mật khẩu)</div>
                    <div className="text-[11px] text-[#64748B]">Che mật khẩu & PIN bằng ••••••••</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      if (exportTargetClients.length === 0) {
                        onNotify('Không có doanh nghiệp nào theo bộ lọc hiện tại để xuất Excel', 'warning');
                        return;
                      }
                      exportAccountingClientsExcel(exportTargetClients, tokenWarningDays, true);
                      onNotify(
                        `Đã xuất Excel ${exportTargetClients.length} DN đầy đủ kèm mật khẩu`,
                        'success'
                      );
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-[#FFFBEB] text-[#92400E] border-t border-[#F1F5F9]"
                  >
                    <div className="font-medium">Xuất đầy đủ (kèm mật khẩu & PIN)</div>
                    <div className="text-[11px] text-[#B45309]">Dùng để sao lưu hoặc chỉnh sửa rồi nhập lại</div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onAdd}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Thêm khách hàng</span>
            </button>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                activeTab === 'accounts'
                  ? 'Tìm theo MST, tên công ty, cổng web, tên đăng nhập...'
                  : activeTab === 'tokens'
                  ? 'Tìm theo MST, mã số Token, nơi cất, NCC, số serial...'
                  : 'Tìm theo MST, mã số Token, nơi cất, tên công ty, SĐT...'
              }
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
            />
          </div>

          {/* Tab-specific filters */}
          {activeTab === 'clients' && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className={`px-2.5 py-1.5 text-xs border rounded-lg ${
                  statusFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="all">
                  Mọi trạng thái ({clientFilterCounts.status.all})
                </option>
                {ACCOUNTING_CLIENT_STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt} ({clientFilterCounts.status[opt] || 0})
                  </option>
                ))}
              </select>

              <select
                value={tokenCodeFilter}
                onChange={(e) =>
                  setTokenCodeFilter(e.target.value as 'all' | 'has_code' | 'missing_code')
                }
                className={`px-2.5 py-1.5 text-xs border rounded-lg ${
                  tokenCodeFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="all">
                  Mọi Mã Token ({clientFilterCounts.tokenCode.all})
                </option>
                <option value="has_code">
                  Đã gắn mã Token ({clientFilterCounts.tokenCode.has_code})
                </option>
                <option value="missing_code">
                  Chưa gắn mã Token ({clientFilterCounts.tokenCode.missing_code})
                </option>
              </select>

              <select
                value={tokenLocationFilter}
                onChange={(e) => setTokenLocationFilter(e.target.value)}
                className={`px-2.5 py-1.5 text-xs border rounded-lg max-w-[195px] ${
                  tokenLocationFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="all">
                  Mọi nơi cất Token ({clientFilterCounts.tokenLocation.all})
                </option>
                {tokenLocationOptions.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc} ({clientFilterCounts.tokenLocation[loc] || 0})
                  </option>
                ))}
                <option value="__empty__">
                  Chưa ghi nơi cất ({clientFilterCounts.tokenLocation.__empty__})
                </option>
              </select>

              <select
                value={driveFilter}
                onChange={(e) =>
                  setDriveFilter(e.target.value as 'all' | 'has_drive' | 'no_drive')
                }
                className={`px-2.5 py-1.5 text-xs border rounded-lg ${
                  driveFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="all">
                  Mọi hồ sơ Drive ({clientFilterCounts.drive.all})
                </option>
                <option value="has_drive">
                  Đã gắn Drive dữ liệu ({clientFilterCounts.drive.has_drive})
                </option>
                <option value="no_drive">
                  Chưa gắn Drive ({clientFilterCounts.drive.no_drive})
                </option>
              </select>

              <select
                value={cycleFilter}
                onChange={(e) => setCycleFilter(e.target.value)}
                className={`px-2.5 py-1.5 text-xs border rounded-lg ${
                  cycleFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="all">
                  Mọi kỳ kê khai ({clientFilterCounts.cycle.all})
                </option>
                <option value="Quý">Theo Quý ({clientFilterCounts.cycle['Quý'] || 0})</option>
                <option value="Tháng">
                  Theo Tháng ({clientFilterCounts.cycle['Tháng'] || 0})
                </option>
              </select>

              {staffOptions.length > 0 && (
                <select
                  value={staffFilter}
                  onChange={(e) => setStaffFilter(e.target.value)}
                  className={`px-2.5 py-1.5 text-xs border rounded-lg ${
                    staffFilter !== 'all'
                      ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                      : 'bg-white border-[#E2E8F0] text-[#334155]'
                  }`}
                >
                  <option value="all">
                    Mọi nhân viên ({clientFilterCounts.staff.all})
                  </option>
                  {staffOptions.map((s) => (
                    <option key={s} value={s}>
                      {s} ({clientFilterCounts.staff[s] || 0})
                    </option>
                  ))}
                </select>
              )}

              <select
                value={sortDropdownValue}
                onChange={(e) => handleSortDropdownChange(e.target.value)}
                aria-label="Sắp xếp danh sách khách hàng kế toán"
                className={`px-2.5 py-1.5 text-xs font-medium border rounded-lg ${
                  sortBy !== 'default'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="default">Sắp xếp: Mặc định</option>
                <option value="mst:asc">MST: Nhỏ → Lớn</option>
                <option value="mst:desc">MST: Lớn → Nhỏ</option>
                <option value="token_code:asc">Mã Token: Nhỏ → Lớn</option>
                <option value="token_code:desc">Mã Token: Lớn → Nhỏ</option>
                <option value="token_expiry:asc">Hạn Token: Sớm → Muộn</option>
                <option value="token_expiry:desc">Hạn Token: Muộn → Sớm</option>
              </select>

              {hasClientFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setStaffFilter('all');
                    setCycleFilter('all');
                    setTokenCodeFilter('all');
                    setTokenLocationFilter('all');
                    setDriveFilter('all');
                    setSearchTerm('');
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-lg transition-colors whitespace-nowrap"
                >
                  Xóa lọc
                </button>
              )}
            </div>
          )}

          {activeTab === 'accounts' && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={webGroupFilter}
                onChange={(e) => setWebGroupFilter(e.target.value)}
                className={`px-2.5 py-1.5 text-xs border rounded-lg ${
                  webGroupFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="all">Mọi nhóm cổng ({webGroupCounts.all})</option>
                {ACCOUNTING_WEB_GROUP_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g} ({webGroupCounts[g] || 0})
                  </option>
                ))}
              </select>

              {clients.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const defaultClient =
                      flattenedAccounts[0]?.client ||
                      clients.find((c) => (c.web_accounts?.length || 0) > 0) ||
                      clients[0];
                    if (defaultClient) openComposeCredentialsModal(defaultClient);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
                  title="Soạn tin nhắn lấy toàn bộ link, tài khoản, mật khẩu các cổng và thời hạn Token (CKS) để gửi cho khách hàng"
                >
                  <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                  <span>Soạn tin nhắn gửi KH</span>
                </button>
              )}
            </div>
          )}

          {activeTab === 'tokens' && (
            <div className="flex flex-wrap items-center gap-2.5">
              {/* 30 / 45 days quick toggle */}
              <div className="inline-flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
                <span className="text-[11px] font-medium text-[#64748B] pl-2 pr-1 whitespace-nowrap">
                  Báo trước:
                </span>
                {TOKEN_WARNING_OPTIONS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => onChangeTokenWarningDays(days)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                      tokenWarningDays === days
                        ? 'bg-white text-[#1D4ED8] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {days} ngày
                  </button>
                ))}
              </div>

              <select
                value={tokenFilter}
                onChange={(e) => setTokenFilter(e.target.value as TokenStatusFilter)}
                className={`px-2.5 py-1.5 text-xs border rounded-lg ${
                  tokenFilter !== 'all'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] font-medium'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="all">Tất cả Token ({tokenFacetCounts.all})</option>
                <option value="needs_attention">
                  Cần gia hạn ({tokenFacetCounts.needs_attention})
                </option>
                <option value="expired">Đã hết hạn ({tokenFacetCounts.expired})</option>
                <option value="expiring_soon">
                  Sắp hết hạn ≤ {tokenWarningDays} ngày ({tokenFacetCounts.expiring_soon})
                </option>
                <option value="ok">Còn hạn an toàn ({tokenFacetCounts.ok})</option>
                <option value="unknown">Chưa có hạn ({tokenFacetCounts.unknown})</option>
              </select>

              <select
                value={tokenLocationFilter}
                onChange={(e) => setTokenLocationFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#334155] max-w-[180px]"
              >
                <option value="all">Mọi nơi cất Token</option>
                {tokenLocationOptions.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
                <option value="__empty__">Chưa ghi nơi cất</option>
              </select>

              <select
                value={tokenCodeFilter}
                onChange={(e) =>
                  setTokenCodeFilter(e.target.value as 'all' | 'has_code' | 'missing_code')
                }
                className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#334155]"
              >
                <option value="all">Mọi Mã Token</option>
                <option value="has_code">Đã gắn mã</option>
                <option value="missing_code">Chưa gắn mã</option>
              </select>

              {tokenProviderOptions.length > 0 && (
                <select
                  value={tokenProviderFilter}
                  onChange={(e) => setTokenProviderFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#334155]"
                >
                  <option value="all">Mọi nhà cung cấp</option>
                  {tokenProviderOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={sortDropdownValue}
                onChange={(e) => handleSortDropdownChange(e.target.value)}
                aria-label="Sắp xếp danh sách Token"
                className={`px-2.5 py-1.5 text-xs font-medium border rounded-lg ${
                  sortBy !== 'default'
                    ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                    : 'bg-white border-[#E2E8F0] text-[#334155]'
                }`}
              >
                <option value="default">Sắp xếp: Ưu tiên sắp hết hạn</option>
                <option value="mst:asc">MST: Nhỏ → Lớn</option>
                <option value="mst:desc">MST: Lớn → Nhỏ</option>
                <option value="token_code:asc">Mã Token: Nhỏ → Lớn</option>
                <option value="token_code:desc">Mã Token: Lớn → Nhỏ</option>
                <option value="token_expiry:asc">Hạn Token: Sớm → Muộn</option>
                <option value="token_expiry:desc">Hạn Token: Muộn → Sớm</option>
              </select>
            </div>
          )}
        </div>

        {/* ============================================================ */}
        {/* TAB 1: CLIENT DIRECTORY                                      */}
        {/* ============================================================ */}
        {activeTab === 'clients' && (
          <>
            {filteredClients.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <Building2 className="w-8 h-8 text-[#94A3B8] mx-auto mb-2.5" />
                <p className="text-sm font-medium text-[#0F172A]">
                  {clients.length === 0
                    ? 'Chưa có khách hàng Dịch vụ Kế toán nào'
                    : 'Không tìm thấy doanh nghiệp phù hợp bộ lọc'}
                </p>
                <p className="text-xs text-[#64748B] mt-1 mb-4">
                  {clients.length === 0
                    ? 'Bạn có thể thêm từng doanh nghiệp hoặc nhập nhanh toàn bộ danh sách + tài khoản web bằng file Excel.'
                    : 'Hãy thử xóa từ khóa tìm kiếm hoặc chuyển bộ lọc trạng thái.'}
                </p>
                {clients.length === 0 && (
                  <div className="inline-flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Nhập từ Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={onAdd}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm khách hàng đầu tiên</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {selectedClients.length > 0 && (
                  <div className="px-4 sm:px-5 py-2.5 bg-[#FFF1F2] border-b border-[#FECDD3] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[#BE123C]">
                      <span className="font-semibold">
                        Đã chọn <span className="font-mono tabular-nums">{selectedClients.length}</span> doanh nghiệp
                      </span>
                      {!allFilteredClientsSelected && selectableFilteredClients.length > selectedClients.length && (
                        <button
                          type="button"
                          onClick={toggleSelectAllFilteredClients}
                          className="text-[#1D4ED8] hover:underline font-medium"
                        >
                          Chọn tất cả {selectableFilteredClients.length} DN đang lọc
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedClientIds({})}
                        className="px-2.5 py-1 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                      >
                        Bỏ chọn
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onBulkDelete(selectedClients, () => setSelectedClientIds({}))
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Xóa {selectedClients.length} DN đã chọn</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                        <th className="py-2.5 pl-4 pr-1 w-8 text-center">
                          <input
                            type="checkbox"
                            checked={allFilteredClientsSelected}
                            onChange={toggleSelectAllFilteredClients}
                            aria-label="Chọn tất cả doanh nghiệp đang hiển thị"
                            className="accent-[#1D4ED8] cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-1 w-8" />
                        <th className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleSort('mst')}
                            className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-[#1D4ED8] ${
                              sortBy === 'mst' ? 'text-[#1D4ED8]' : ''
                            }`}
                            title="Sắp xếp theo MST (nhỏ → lớn / lớn → nhỏ)"
                          >
                            <span>MST</span>
                            {sortBy === 'mst' ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                              )
                            ) : (
                              <ArrowUpDown className="w-3 h-3 shrink-0 opacity-60" />
                            )}
                          </button>
                        </th>
                        <th className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleSort('token_code')}
                            className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-[#1D4ED8] ${
                              sortBy === 'token_code' ? 'text-[#1D4ED8]' : ''
                            }`}
                            title="Sắp xếp theo Mã Token (nhỏ → lớn / lớn → nhỏ)"
                          >
                            <span>Mã &amp; Nơi cất Token</span>
                            {sortBy === 'token_code' ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                              )
                            ) : (
                              <ArrowUpDown className="w-3 h-3 shrink-0 opacity-60" />
                            )}
                          </button>
                        </th>
                        <th className="py-2.5 px-3">Doanh nghiệp</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Liên hệ / Phụ trách</th>
                        <th className="py-2.5 px-3 whitespace-nowrap text-right">Phí định kỳ</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleSort('token_expiry')}
                            className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-[#1D4ED8] ${
                              sortBy === 'token_expiry' ? 'text-[#1D4ED8]' : ''
                            }`}
                            title="Sắp xếp theo Hạn Token (sớm → muộn / muộn → sớm)"
                          >
                            <span>Hạn Token (CKS)</span>
                            {sortBy === 'token_expiry' ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                              )
                            ) : (
                              <ArrowUpDown className="w-3 h-3 shrink-0 opacity-60" />
                            )}
                          </button>
                        </th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Drive dữ liệu</th>
                        <th className="py-2.5 px-3 whitespace-nowrap text-right">TK Web</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] text-[13px]">
                      {filteredClients.map(({ client, tokenAlert }) => {
                        const rowId = client.docId || client.mst;
                        const isExpanded = Boolean(expandedClientIds[rowId]);
                        const isChecked = Boolean(client.docId && selectedClientIds[client.docId]);
                        const pinKey = `client-pin-${rowId}`;
                        const showPin = Boolean(revealedSecrets[pinKey]);

                        return (
                          <React.Fragment key={rowId}>
                            <tr
                              className={`transition-colors ${
                                isChecked
                                  ? 'bg-[#EFF6FF]/60'
                                  : isExpanded
                                  ? 'bg-[#F8FAFC]'
                                  : 'hover:bg-[#F8FAFC]/80'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-1 align-top text-center">
                                {client.docId && (
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectClient(client.docId!)}
                                    aria-label={`Chọn ${client.ten_cty}`}
                                    className="mt-1 accent-[#1D4ED8] cursor-pointer"
                                  />
                                )}
                              </td>
                              <td className="py-3 px-1 align-top">
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(rowId)}
                                  aria-label={isExpanded ? 'Thu gọn chi tiết' : 'Mở rộng chi tiết'}
                                  className="p-1 rounded text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </button>
                              </td>

                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
                                  {client.mst}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => copyText(client.mst, `mst-${rowId}`, 'MST')}
                                  className="text-[#94A3B8] hover:text-[#1D4ED8]"
                                  title="Sao chép MST"
                                >
                                  {copiedKey === `mst-${rowId}` ? (
                                    <Check className="w-3 h-3 text-[#16A34A]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                              <div
                                className={`text-[11px] font-medium mt-0.5 ${
                                  client.trang_thai === 'Đang phục vụ'
                                    ? 'text-[#16A34A]'
                                    : client.trang_thai === 'Tạm dừng'
                                    ? 'text-[#D97706]'
                                    : client.trang_thai === 'Đang giải thể'
                                    ? 'text-[#4338CA]'
                                    : client.trang_thai === 'Bỏ luôn'
                                    ? 'text-[#9F1239]'
                                    : 'text-[#64748B]'
                                }`}
                              >
                                {client.trang_thai}
                              </div>
                            </td>

                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              {renderInlineTokenCode(client, 'dir')}
                              <div>{renderInlineTokenLocation(client)}</div>
                            </td>

                            <td className="py-3 px-3 align-top max-w-[260px]">
                              <button
                                type="button"
                                onClick={() => toggleExpand(rowId)}
                                className="text-left font-semibold text-[#0F172A] hover:text-[#1D4ED8] leading-snug block"
                              >
                                {client.ten_cty}
                              </button>
                              <div className="text-[11px] text-[#64748B] mt-0.5">
                                Kê khai: <strong className="text-[#334155]">{client.ky_ke_khai}</strong>
                                {client.ghi_chu ? ` · ${client.ghi_chu}` : ''}
                              </div>
                              {(() => {
                                const nm = normalizeMst(client.mst);
                                const linked = linkedSuspensionMap.get(nm) || null;
                                const disp = dispositionMap.get(nm) || null;
                                const suspLine = formatClientSuspensionSummaryLine(client, linked, disp);
                                if (!suspLine.hasSuspensionInfo) return null;
                                const toneClass =
                                  suspLine.tone === 'rose'
                                    ? 'text-[#DC2626]'
                                    : suspLine.tone === 'amber'
                                    ? 'text-[#D97706]'
                                    : suspLine.tone === 'emerald'
                                    ? 'text-[#16A34A]'
                                    : suspLine.tone === 'indigo'
                                    ? 'text-[#4338CA]'
                                    : 'text-[#64748B]';
                                return (
                                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                    <span className={`font-medium tabular-nums ${toneClass}`}>
                                      {suspLine.label}
                                    </span>
                                    {suspLine.needsSyncToActive && onQuickResumeClient && client.docId && (
                                      <button
                                        type="button"
                                        disabled={resumingClientId === client.docId}
                                        onClick={async () => {
                                          const prof = resolveClientSuspensionProfile(client, linked);
                                          const resumeIso = prof.resumedDate
                                            ? dateToIso(prof.resumedDate)
                                            : prof.latestEffectiveEnd
                                            ? dateToIso(addDaysLocal(prof.latestEffectiveEnd, 1))
                                            : getTodayIsoDate();
                                          setResumingClientId(client.docId!);
                                          try {
                                            await onQuickResumeClient(client, resumeIso);
                                          } finally {
                                            setResumingClientId(null);
                                          }
                                        }}
                                        className="font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap disabled:opacity-50"
                                      >
                                        {resumingClientId === client.docId
                                          ? 'Đang cập nhật...'
                                          : '→ Hoạt động trở lại'}
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>

                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <div className="text-xs font-medium text-[#334155]">
                                {client.ten_khach || '—'}
                              </div>
                              <div className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5">
                                {[client.sdt, client.nhan_vien ? `NV: ${client.nhan_vien}` : '']
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </div>
                            </td>

                            <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                              <div className="font-mono tabular-nums font-semibold text-[#0F172A]">
                                {client.phi_dich_vu > 0 ? formatFee(client.phi_dich_vu) : '—'}
                              </div>
                              <div className="text-[11px] text-[#64748B]">
                                {client.phi_dich_vu > 0 ? `VNĐ / ${client.chu_ky_phi}` : client.chu_ky_phi}
                              </div>
                            </td>

                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              {tokenAlert.level === 'unknown' ? (
                                <button
                                  type="button"
                                  onClick={() => openQuickRenew(client)}
                                  className="text-xs text-[#64748B] hover:text-[#1D4ED8] underline decoration-dashed"
                                >
                                  Chưa cập nhật
                                </button>
                              ) : (
                                <div>
                                  <div
                                    className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${
                                      tokenAlert.level === 'expired'
                                        ? 'text-[#DC2626]'
                                        : tokenAlert.level === 'expiring_soon'
                                        ? 'text-[#B45309]'
                                        : 'text-[#15803D]'
                                    }`}
                                  >
                                    {tokenAlert.level === 'expired' ? (
                                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                    ) : tokenAlert.level === 'expiring_soon' ? (
                                      <BellRing className="w-3.5 h-3.5 shrink-0" />
                                    ) : (
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    <span className="font-mono">{tokenAlert.expiryDateLabel}</span>
                                  </div>
                                  <div className="text-[11px] text-[#64748B] mt-0.5">
                                    {tokenAlert.shortLabel}
                                    {client.token_nha_cung_cap ? ` · ${client.token_nha_cung_cap}` : ''}
                                  </div>
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              {client.drive_link && isSafeHttpUrl(client.drive_link) ? (
                                <div className="inline-flex items-center gap-1">
                                  <a
                                    href={client.drive_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={`Mở dữ liệu kế toán trên Google Drive: ${client.drive_link}`}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-semibold text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-md transition-colors"
                                  >
                                    <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                                    <span>Mở Drive</span>
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => openDriveEditModal(client)}
                                    title="Đổi hoặc gỡ link Google Drive dữ liệu"
                                    className="p-1 text-[#94A3B8] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openDriveEditModal(client)}
                                  title="Gắn link Google Drive lưu trữ dữ liệu kế toán"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#64748B] hover:text-[#1D4ED8] border border-dashed border-[#CBD5E1] hover:border-[#93C5FD] rounded-md transition-colors"
                                >
                                  <Cloud className="w-3 h-3 shrink-0" />
                                  <span>+ Gắn Drive</span>
                                </button>
                              )}
                            </td>

                            <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => toggleExpand(rowId)}
                                className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-[#1D4ED8] hover:underline tabular-nums"
                              >
                                <Globe className="w-3.5 h-3.5 shrink-0" />
                                <span>{client.web_accounts.length} cổng</span>
                              </button>
                            </td>

                            <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => onEdit(client, 'accounts')}
                                  title="Quản lý tài khoản web"
                                  className="px-2 py-1 text-xs font-medium text-[#334155] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                                >
                                  TK Web
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openQuickRenew(client)}
                                  title="Cập nhật / gia hạn Token"
                                  className="px-2 py-1 text-xs font-medium text-[#334155] hover:text-[#B45309] hover:bg-[#FFFBEB] rounded-md transition-colors"
                                >
                                  Token
                                </button>
                                {onOpenClosureModal && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenClosureModal(client)}
                                    title="Đóng hồ sơ / Giải thể / Bỏ luôn"
                                    aria-label="Đóng hồ sơ / Giải thể / Bỏ luôn"
                                    className="p-1.5 text-[#64748B] hover:text-[#4338CA] hover:bg-[#EEF2FF] rounded-md transition-colors"
                                  >
                                    <FileX2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onEdit(client, 'general')}
                                  aria-label="Chỉnh sửa"
                                  className="p-1.5 text-[#64748B] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDelete(client)}
                                  aria-label="Xóa"
                                  className="p-1.5 text-[#64748B] hover:text-[#DC2626] hover:bg-[#FFF1F2] rounded-md transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Expanded drawer: Drive archive + Token details + Web Accounts list */}
                          {isExpanded && (
                            <tr className="bg-[#F8FAFC]/80">
                              <td colSpan={11} className="px-6 py-4 border-t border-[#E2E8F0]">
                                <div className="space-y-4">
                                  {/* Google Drive Data Archive Strip */}
                                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0] text-xs">
                                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] shrink-0">
                                        <Cloud className="w-3.5 h-3.5 text-[#15803D]" />
                                        Google Drive dữ liệu kế toán:
                                      </span>
                                      {client.drive_link && isSafeHttpUrl(client.drive_link) ? (
                                        <a
                                          href={client.drive_link}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline font-mono text-[11.5px] truncate max-w-[420px]"
                                        >
                                          <span className="truncate">{client.drive_link}</span>
                                          <ExternalLink className="w-3 h-3 shrink-0" />
                                        </a>
                                      ) : (
                                        <span className="text-[#64748B]">Chưa gắn thư mục Google Drive</span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => openDriveEditModal(client)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#15803D] bg-white hover:bg-[#F0FDF4] border border-[#BBF7D0] rounded-md whitespace-nowrap"
                                    >
                                      <Cloud className="w-3.5 h-3.5" />
                                      <span>{client.drive_link ? 'Đổi link Drive' : 'Gắn link Drive'}</span>
                                    </button>
                                  </div>

                                  {/* Token Strip */}
                                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                                        <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
                                        Chữ ký số (Token):
                                      </span>
                                      <span className="text-[#334155]">
                                        Mã dán USB:{' '}
                                        <strong className="font-mono text-[#0F172A]">
                                          {client.token_code || '—'}
                                        </strong>
                                      </span>
                                      <span className="text-[#334155]">
                                        NCC: <strong>{client.token_nha_cung_cap || '—'}</strong>
                                      </span>
                                      <span className="text-[#334155] font-mono">
                                        Serial: {client.token_serial || '—'}
                                      </span>
                                      <span className="inline-flex items-center gap-1 text-[#334155]">
                                        PIN:{' '}
                                        <span className="font-mono font-semibold text-[#0F172A]">
                                          {client.token_pin
                                            ? showPin
                                              ? client.token_pin
                                              : '••••••••'
                                            : '—'}
                                        </span>
                                        {client.token_pin && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => toggleSecret(pinKey)}
                                              className="p-0.5 text-[#64748B] hover:text-[#0F172A]"
                                              title={showPin ? 'Ẩn PIN' : 'Hiện PIN'}
                                            >
                                              {showPin ? (
                                                <EyeOff className="w-3.5 h-3.5" />
                                              ) : (
                                                <Eye className="w-3.5 h-3.5" />
                                              )}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                copyText(client.token_pin, `copy-${pinKey}`, 'Mã PIN Token')
                                              }
                                              className="p-0.5 text-[#64748B] hover:text-[#1D4ED8]"
                                              title="Sao chép mã PIN"
                                            >
                                              {copiedKey === `copy-${pinKey}` ? (
                                                <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                              ) : (
                                                <Copy className="w-3.5 h-3.5" />
                                              )}
                                            </button>
                                          </>
                                        )}
                                      </span>
                                      <span className="text-[#64748B]">
                                        Nơi cất: <strong className="text-[#334155]">{client.token_noi_giu || 'Chưa ghi'}</strong>
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => openQuickRenew(client)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-md whitespace-nowrap"
                                    >
                                      <CalendarPlus className="w-3.5 h-3.5" />
                                      <span>Cập nhật / Gia hạn Token</span>
                                    </button>
                                  </div>

                                  {/* Web Accounts Table */}
                                  <div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                      <span className="text-xs font-semibold text-[#0F172A]">
                                        Danh sách tài khoản trang web ({client.web_accounts.length})
                                      </span>
                                      <div className="flex items-center gap-3">
                                        <button
                                          type="button"
                                          onClick={() => openComposeCredentialsModal(client)}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1] border border-[#99F6E4] rounded-md transition-colors whitespace-nowrap"
                                          title="Soạn tin nhắn tổng hợp link/user/pass các cổng và thời hạn Token (CKS) để gửi khách hàng"
                                        >
                                          <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                                          <span>Soạn tin gửi TK &amp; CKS</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => onEdit(client, 'accounts')}
                                          className="text-xs font-medium text-[#1D4ED8] hover:underline"
                                        >
                                          + Thêm / sửa tài khoản web
                                        </button>
                                      </div>
                                    </div>
                                    {client.web_accounts.length === 0 ? (
                                      <div className="text-xs text-[#64748B] py-3">
                                        Chưa lưu tài khoản trang web nào cho doanh nghiệp này.
                                      </div>
                                    ) : (
                                      <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-x-auto">
                                        <table className="w-full text-left border-collapse text-xs">
                                          <thead>
                                            <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                                              <th className="py-2 px-3 whitespace-nowrap">Nhóm cổng</th>
                                              <th className="py-2 px-3">Trang web</th>
                                              <th className="py-2 px-3 whitespace-nowrap">Tên đăng nhập</th>
                                              <th className="py-2 px-3 whitespace-nowrap">Mật khẩu</th>
                                              <th className="py-2 px-3 whitespace-nowrap">Mã PIN</th>
                                              <th className="py-2 px-3">Ghi chú</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-[#F1F5F9]">
                                            {client.web_accounts.map((acc) => {
                                              const sKey = `exp-${rowId}-${acc.id}`;
                                              const isVis = Boolean(revealedSecrets[sKey]);
                                              const safeUrl = isSafeHttpUrl(acc.url) ? acc.url : '';
                                              return (
                                                <tr key={acc.id} className="hover:bg-[#F8FAFC]">
                                                  <td className="py-2 px-3 font-medium text-[#334155] whitespace-nowrap">
                                                    {acc.nhom}
                                                  </td>
                                                  <td className="py-2 px-3">
                                                    <div className="flex items-center gap-1.5">
                                                      <span className="font-medium text-[#0F172A]">
                                                        {acc.ten_trang || acc.nhom}
                                                      </span>
                                                      {safeUrl && (
                                                        <a
                                                          href={safeUrl}
                                                          target="_blank"
                                                          rel="noopener noreferrer"
                                                          className="text-[#1D4ED8] hover:text-[#1E40AF]"
                                                          title={safeUrl}
                                                        >
                                                          <ExternalLink className="w-3 h-3" />
                                                        </a>
                                                      )}
                                                    </div>
                                                  </td>
                                                  <td className="py-2 px-3 font-mono whitespace-nowrap">
                                                    {acc.ten_dang_nhap ? (
                                                      <span className="inline-flex items-center gap-1.5">
                                                        <span>{acc.ten_dang_nhap}</span>
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            copyText(
                                                              acc.ten_dang_nhap,
                                                              `u-${sKey}`,
                                                              'Tên đăng nhập'
                                                            )
                                                          }
                                                          className="text-[#94A3B8] hover:text-[#1D4ED8]"
                                                          title="Chép tên đăng nhập"
                                                        >
                                                          {copiedKey === `u-${sKey}` ? (
                                                            <Check className="w-3 h-3 text-[#16A34A]" />
                                                          ) : (
                                                            <Copy className="w-3 h-3" />
                                                          )}
                                                        </button>
                                                      </span>
                                                    ) : (
                                                      '—'
                                                    )}
                                                  </td>
                                                  <td className="py-2 px-3 font-mono whitespace-nowrap">
                                                    {acc.mat_khau ? (
                                                      <span className="inline-flex items-center gap-1.5">
                                                        <span>
                                                          {isVis ? acc.mat_khau : '••••••••'}
                                                        </span>
                                                        <button
                                                          type="button"
                                                          onClick={() => toggleSecret(sKey)}
                                                          className="text-[#94A3B8] hover:text-[#0F172A]"
                                                          title={isVis ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                                        >
                                                          {isVis ? (
                                                            <EyeOff className="w-3.5 h-3.5" />
                                                          ) : (
                                                            <Eye className="w-3.5 h-3.5" />
                                                          )}
                                                        </button>
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            copyText(
                                                              acc.mat_khau,
                                                              `p-${sKey}`,
                                                              'Mật khẩu'
                                                            )
                                                          }
                                                          className="text-[#94A3B8] hover:text-[#1D4ED8]"
                                                          title="Chép mật khẩu"
                                                        >
                                                          {copiedKey === `p-${sKey}` ? (
                                                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                                          ) : (
                                                            <Copy className="w-3.5 h-3.5" />
                                                          )}
                                                        </button>
                                                      </span>
                                                    ) : (
                                                      '—'
                                                    )}
                                                  </td>
                                                  <td className="py-2 px-3 font-mono whitespace-nowrap">
                                                    {acc.ma_pin ? (
                                                      <span className="inline-flex items-center gap-1.5">
                                                        <span>{isVis ? acc.ma_pin : '••••••'}</span>
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            copyText(
                                                              acc.ma_pin,
                                                              `pin-${sKey}`,
                                                              'Mã PIN'
                                                            )
                                                          }
                                                          className="text-[#94A3B8] hover:text-[#1D4ED8]"
                                                          title="Chép mã PIN"
                                                        >
                                                          {copiedKey === `pin-${sKey}` ? (
                                                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                                          ) : (
                                                            <Copy className="w-3.5 h-3.5" />
                                                          )}
                                                        </button>
                                                      </span>
                                                    ) : (
                                                      '—'
                                                    )}
                                                  </td>
                                                  <td className="py-2 px-3 text-[#64748B]">
                                                    {acc.ghi_chu || '—'}
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </>
        )}

        {/* ============================================================ */}
        {/* TAB 2: CENTRALIZED WEB ACCOUNTS VAULT                        */}
        {/* ============================================================ */}
        {activeTab === 'accounts' && (
          <>
            {flattenedAccounts.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <Globe className="w-8 h-8 text-[#94A3B8] mx-auto mb-2.5" />
                <p className="text-sm font-medium text-[#0F172A]">
                  Chưa có tài khoản trang web nào khớp điều kiện tìm kiếm
                </p>
                <p className="text-xs text-[#64748B] mt-1">
                  Nhập từ Excel (sheet Tai_Khoan_Web) hoặc mở chi tiết doanh nghiệp để lưu tài khoản Thuế ĐT, Hóa đơn ĐT, BHXH...
                </p>
              </div>
            ) : (
              <>
                {selectedAccountRows.length > 0 && (
                  <div className="px-4 sm:px-5 py-2.5 bg-[#FFF1F2] border-b border-[#FECDD3] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[#BE123C]">
                      <span className="font-semibold">
                        Đã chọn{' '}
                        <span className="font-mono tabular-nums">
                          {selectedAccountRows.length}
                        </span>{' '}
                        tài khoản web
                      </span>
                      {!allFilteredAccountsSelected &&
                        selectableFilteredAccountRows.length > selectedAccountRows.length && (
                          <button
                            type="button"
                            onClick={toggleSelectAllFilteredAccounts}
                            className="text-[#1D4ED8] hover:underline font-medium"
                          >
                            Chọn tất cả {selectableFilteredAccountRows.length} tài khoản đang lọc
                          </button>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedAccountKeys({})}
                        className="px-2.5 py-1 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                      >
                        Bỏ chọn
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onBulkDeleteWebAccounts(
                            selectedAccountRows.map(({ client, account }) => ({
                              client,
                              account,
                            })),
                            () => setSelectedAccountKeys({})
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Xóa {selectedAccountRows.length} tài khoản đã chọn</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                        <th className="py-2.5 pl-4 pr-1 w-9 text-center">
                          <input
                            type="checkbox"
                            checked={allFilteredAccountsSelected}
                            onChange={toggleSelectAllFilteredAccounts}
                            aria-label="Chọn tất cả tài khoản web đang hiển thị"
                            className="accent-[#1D4ED8] cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-3 whitespace-nowrap">MST / Doanh nghiệp</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Nhóm cổng</th>
                        <th className="py-2.5 px-3">Trang web &amp; Đường dẫn</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Tên đăng nhập</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Mật khẩu</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Mã PIN</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] text-xs">
                      {flattenedAccounts.map(({ client, account, rowKey }) => {
                        const isVis = Boolean(revealedSecrets[rowKey]);
                        const safeUrl = isSafeHttpUrl(account.url) ? account.url : '';
                        const isChecked = Boolean(selectedAccountKeys[rowKey]);
                        return (
                          <tr
                            key={rowKey}
                            className={
                              isChecked ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'
                            }
                          >
                            <td className="py-3 pl-4 pr-1 text-center">
                              {client.docId && (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleSelectAccountRow(rowKey)}
                                  aria-label={`Chọn tài khoản ${account.ten_trang || account.nhom} của ${client.ten_cty}`}
                                  className="accent-[#1D4ED8] cursor-pointer"
                                />
                              )}
                            </td>
                            <td className="py-3 px-3 max-w-[260px]">
                              <div className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                                {client.mst}
                              </div>
                              <div className="text-[#0F172A] font-medium truncate" title={client.ten_cty}>
                                {client.ten_cty}
                              </div>
                            </td>
                            <td className="py-3 px-3 font-medium text-[#334155] whitespace-nowrap">
                              {account.nhom}
                            </td>
                            <td className="py-3 px-3 max-w-[240px]">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-[#0F172A] truncate">
                                  {account.ten_trang || account.nhom}
                                </span>
                                {safeUrl && (
                                  <a
                                    href={safeUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[#1D4ED8] hover:text-[#1E40AF] shrink-0"
                                    title={`Mở ${safeUrl}`}
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                )}
                              </div>
                              {account.ghi_chu && (
                                <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                                  {account.ghi_chu}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono whitespace-nowrap">
                              {account.ten_dang_nhap ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="text-[#0F172A]">{account.ten_dang_nhap}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyText(
                                        account.ten_dang_nhap,
                                        `vu-${rowKey}`,
                                        'Tên đăng nhập'
                                      )
                                    }
                                    className="p-1 text-[#94A3B8] hover:text-[#1D4ED8] rounded"
                                    title="Sao chép tên đăng nhập"
                                  >
                                    {copiedKey === `vu-${rowKey}` ? (
                                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono whitespace-nowrap">
                              {account.mat_khau ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="text-[#0F172A]">
                                    {isVis ? account.mat_khau : '••••••••'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleSecret(rowKey)}
                                    className="p-1 text-[#94A3B8] hover:text-[#0F172A] rounded"
                                    title={isVis ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                  >
                                    {isVis ? (
                                      <EyeOff className="w-3.5 h-3.5" />
                                    ) : (
                                      <Eye className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyText(account.mat_khau, `vp-${rowKey}`, 'Mật khẩu')
                                    }
                                    className="p-1 text-[#94A3B8] hover:text-[#1D4ED8] rounded"
                                    title="Sao chép mật khẩu"
                                  >
                                    {copiedKey === `vp-${rowKey}` ? (
                                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono whitespace-nowrap">
                              {account.ma_pin ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <span>{isVis ? account.ma_pin : '••••••'}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyText(account.ma_pin, `vpin-${rowKey}`, 'Mã PIN')
                                    }
                                    className="p-1 text-[#94A3B8] hover:text-[#1D4ED8] rounded"
                                    title="Sao chép mã PIN"
                                  >
                                    {copiedKey === `vpin-${rowKey}` ? (
                                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => openComposeCredentialsModal(client)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1] border border-[#99F6E4] rounded-md transition-colors whitespace-nowrap"
                                  title="Soạn tin nhắn lấy toàn bộ link/user/pass các cổng & thời hạn Token (CKS) của doanh nghiệp này"
                                >
                                  <MessageSquareText className="w-3 h-3 shrink-0" />
                                  <span>Soạn tin</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onEdit(client, 'accounts')}
                                  className="p-1.5 text-[#64748B] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md"
                                  title="Chỉnh sửa tài khoản của doanh nghiệp này"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}

        {/* ============================================================ */}
        {/* TAB 3: USB TOKEN EXPIRY TRACKER (30 / 45 DAYS)               */}
        {/* ============================================================ */}
        {activeTab === 'tokens' && (
          <>
            {/* Quick status filter bar */}
            <div className="px-4 sm:px-5 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-2 sm:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() =>
                  setTokenFilter((prev) => (prev === 'expired' ? 'all' : 'expired'))
                }
                className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                  tokenFilter === 'expired'
                    ? 'bg-[#FFF1F2] border-[#FDA4AF]'
                    : 'bg-white border-[#E2E8F0] hover:border-[#FECDD3]'
                }`}
              >
                <div className="text-[11px] font-medium text-[#BE123C]">Đã hết hạn Token</div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#DC2626]">
                  {kpis.expiredCount}
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setTokenFilter((prev) => (prev === 'expiring_soon' ? 'all' : 'expiring_soon'))
                }
                className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                  tokenFilter === 'expiring_soon'
                    ? 'bg-[#FFFBEB] border-[#FCD34D]'
                    : 'bg-white border-[#E2E8F0] hover:border-[#FDE68A]'
                }`}
              >
                <div className="text-[11px] font-medium text-[#B45309]">
                  Sắp hết hạn (≤ {tokenWarningDays} ngày)
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#D97706]">
                  {kpis.expiringSoonCount}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTokenFilter((prev) => (prev === 'ok' ? 'all' : 'ok'))}
                className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                  tokenFilter === 'ok'
                    ? 'bg-[#F0FDF4] border-[#86EFAC]'
                    : 'bg-white border-[#E2E8F0] hover:border-[#BBF7D0]'
                }`}
              >
                <div className="text-[11px] font-medium text-[#15803D]">Còn hạn an toàn</div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#16A34A]">
                  {kpis.okCount}
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setTokenFilter((prev) => (prev === 'unknown' ? 'all' : 'unknown'))
                }
                className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                  tokenFilter === 'unknown'
                    ? 'bg-[#F1F5F9] border-[#94A3B8]'
                    : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
                }`}
              >
                <div className="text-[11px] font-medium text-[#475569]">Chưa có ngày hết hạn</div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#475569]">
                  {kpis.unknownCount}
                </div>
              </button>
            </div>

            {filteredTokens.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <CheckCircle2 className="w-8 h-8 text-[#16A34A] mx-auto mb-2" />
                <p className="text-sm font-medium text-[#0F172A]">
                  Không có Token nào thuộc nhóm đang chọn
                </p>
                <p className="text-xs text-[#64748B] mt-1">
                  Đổi bộ lọc sang &ldquo;Tất cả Token&rdquo; hoặc điều chỉnh ngưỡng cảnh báo 30 / 45 ngày.
                </p>
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
                    <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                      <th className="py-2.5 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('mst')}
                          className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-[#1D4ED8] ${
                            sortBy === 'mst' ? 'text-[#1D4ED8]' : ''
                          }`}
                        >
                          <span>MST / Doanh nghiệp</span>
                          {sortBy === 'mst' ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 shrink-0 opacity-60" />
                          )}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('token_code')}
                          className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-[#1D4ED8] ${
                            sortBy === 'token_code' ? 'text-[#1D4ED8]' : ''
                          }`}
                        >
                          <span>Mã số Token</span>
                          {sortBy === 'token_code' ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 shrink-0 opacity-60" />
                          )}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">NCC &amp; Serial</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Mã PIN / Nơi cất</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('token_expiry')}
                          className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-[#1D4ED8] ${
                            sortBy === 'token_expiry' ? 'text-[#1D4ED8]' : ''
                          }`}
                        >
                          <span>Ngày hết hạn</span>
                          {sortBy === 'token_expiry' ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 shrink-0 opacity-60" />
                          )}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Trạng thái cảnh báo</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Thao tác nhanh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {filteredTokens.map(({ client, tokenAlert }) => {
                      const rowId = client.docId || client.mst;
                      const pinKey = `tok-pin-${rowId}`;
                      const showPin = Boolean(revealedSecrets[pinKey]);
                      const remindKey = `tok-msg-${rowId}`;
                      const rowTint =
                        tokenAlert.level === 'expired'
                          ? 'bg-[#FFF1F2]/40 hover:bg-[#FFF1F2]/65'
                          : tokenAlert.level === 'expiring_soon'
                          ? 'bg-[#FFFBEB]/45 hover:bg-[#FEF3C7]/45'
                          : 'hover:bg-[#F8FAFC]';

                      return (
                        <tr key={rowId} className={`transition-colors ${rowTint}`}>
                          <td className="py-3 px-4 max-w-[240px]">
                            <div className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                              {client.mst}
                            </div>
                            <div className="font-semibold text-[#0F172A] truncate" title={client.ten_cty}>
                              {client.ten_cty}
                            </div>
                            {(client.ten_khach || client.sdt) && (
                              <div className="text-[11px] text-[#64748B] truncate">
                                {[client.ten_khach, client.sdt].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap align-top">
                            {renderInlineTokenCode(client, 'tok')}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="font-medium text-[#0F172A]">
                              {client.token_nha_cung_cap || 'Chưa rõ NCC'}
                            </div>
                            <div className="text-[11px] font-mono text-[#64748B]">
                              {client.token_serial || '—'}
                            </div>
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5 font-mono text-[#0F172A]">
                              <span>
                                {client.token_pin ? (showPin ? client.token_pin : '••••••••') : '—'}
                              </span>
                              {client.token_pin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => toggleSecret(pinKey)}
                                    className="text-[#94A3B8] hover:text-[#0F172A]"
                                    title={showPin ? 'Ẩn PIN' : 'Hiện PIN'}
                                  >
                                    {showPin ? (
                                      <EyeOff className="w-3.5 h-3.5" />
                                    ) : (
                                      <Eye className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyText(client.token_pin, `cp-${pinKey}`, 'Mã PIN Token')
                                    }
                                    className="text-[#94A3B8] hover:text-[#1D4ED8]"
                                    title="Chép mã PIN"
                                  >
                                    {copiedKey === `cp-${pinKey}` ? (
                                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </>
                              )}
                            </div>
                            <div>{renderInlineTokenLocation(client)}</div>
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums">
                            <div className="font-semibold text-[#0F172A]">
                              {tokenAlert.expiryDateLabel || '—'}
                            </div>
                            {client.token_ngay_cap && (
                              <div className="text-[11px] text-[#64748B]">
                                Cấp: {formatDateDisplay(client.token_ngay_cap)}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <div
                              className={`inline-flex items-center gap-1.5 font-semibold tabular-nums ${
                                tokenAlert.level === 'expired'
                                  ? 'text-[#DC2626]'
                                  : tokenAlert.level === 'expiring_soon'
                                  ? 'text-[#B45309]'
                                  : tokenAlert.level === 'ok'
                                  ? 'text-[#15803D]'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              {tokenAlert.level === 'expired' ? (
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              ) : tokenAlert.level === 'expiring_soon' ? (
                                <BellRing className="w-3.5 h-3.5 shrink-0" />
                              ) : tokenAlert.level === 'ok' ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              ) : null}
                              <span>{tokenAlert.shortLabel}</span>
                            </div>
                            {client.token_ghi_chu && (
                              <div className="text-[11px] text-[#64748B] max-w-[200px] truncate mt-0.5">
                                {client.token_ghi_chu}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {tokenAlert.level !== 'unknown' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyText(
                                      buildTokenRenewalMessage(client, tokenAlert),
                                      remindKey,
                                      'tin nhắn nhắc gia hạn Token'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md transition-colors whitespace-nowrap"
                                  title="Sao chép tin nhắn nhắc khách hàng gia hạn Token qua Zalo/SMS"
                                >
                                  {copiedKey === remindKey ? (
                                    <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                                  ) : (
                                    <MessageSquareText className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                                  )}
                                  <span>{copiedKey === remindKey ? 'Đã chép' : 'Chép tin nhắc'}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => openQuickRenew(client)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap"
                              >
                                <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                                <span>Gia hạn</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* Excel Preview & Merge Modal */}
      <AccountingExcelImportModal
        isOpen={excelPreviewResult !== null}
        parseResult={excelPreviewResult}
        onClose={() => setExcelPreviewResult(null)}
        onConfirmImport={onImportExcel}
      />

      {/* Quick Token Renewal Modal */}
      {renewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                  Cập nhật / Gia hạn Chữ ký số (Token)
                </h3>
                <p className="text-xs text-[#64748B] truncate mt-0.5">
                  <span className="font-mono text-[#1D4ED8]">{renewTarget.mst}</span> ·{' '}
                  {renewTarget.ten_cty}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRenewTarget(null)}
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitRenew} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Mã số Token (nhãn dán USB)
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={renewForm.token_code}
                    onChange={(e) =>
                      setRenewForm((p) => ({ ...p, token_code: e.target.value }))
                    }
                    placeholder="VD: T01, VP-12, K1-08..."
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Nơi cất / giữ Token (tự do)
                  </label>
                  <input
                    type="text"
                    list="token-location-datalist"
                    maxLength={120}
                    value={renewForm.token_noi_giu}
                    onChange={(e) =>
                      setRenewForm((p) => ({
                        ...p,
                        token_noi_giu: e.target.value,
                      }))
                    }
                    placeholder="VD: Hộp 1 - Bàn Lan, Khách hàng giữ..."
                    className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Nhà cung cấp (CA)
                  </label>
                  <input
                    type="text"
                    list="quick-renew-providers"
                    value={renewForm.token_nha_cung_cap}
                    onChange={(e) =>
                      setRenewForm((p) => ({ ...p, token_nha_cung_cap: e.target.value }))
                    }
                    placeholder="Viettel-CA, VNPT-CA..."
                    className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                  />
                  <datalist id="quick-renew-providers">
                    {TOKEN_PROVIDER_SUGGESTIONS.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Số Serial chứng thư CA
                  </label>
                  <input
                    type="text"
                    value={renewForm.token_serial}
                    onChange={(e) =>
                      setRenewForm((p) => ({ ...p, token_serial: e.target.value }))
                    }
                    placeholder="VD: 5401-0123-ABCD"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Mã PIN Token
                </label>
                <div className="relative">
                  <input
                    type={showRenewPin ? 'text' : 'password'}
                    value={renewForm.token_pin}
                    onChange={(e) =>
                      setRenewForm((p) => ({ ...p, token_pin: e.target.value }))
                    }
                    className="w-full pl-3 pr-8 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRenewPin((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B]"
                  >
                    {showRenewPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-[#F1F5F9]">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Ngày cấp / gia hạn
                  </label>
                  <input
                    type="date"
                    value={renewForm.token_ngay_cap}
                    onChange={(e) =>
                      setRenewForm((p) => ({ ...p, token_ngay_cap: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Ngày hết hạn mới <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="date"
                    value={renewForm.token_ngay_het_han}
                    onChange={(e) =>
                      setRenewForm((p) => ({ ...p, token_ngay_het_han: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#64748B]">Gia hạn nhanh từ hạn hiện tại/hôm nay:</span>
                {[1, 2, 3].map((yrs) => (
                  <button
                    key={yrs}
                    type="button"
                    onClick={() =>
                      setRenewForm((p) => ({
                        ...p,
                        token_ngay_cap: getTodayIsoDate(),
                        token_ngay_het_han: addYearsToIsoDate(
                          renewTarget.token_ngay_het_han,
                          yrs
                        ),
                      }))
                    }
                    className="px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md whitespace-nowrap"
                  >
                    +{yrs} năm
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Ghi chú Token
                </label>
                <input
                  type="text"
                  value={renewForm.token_ghi_chu}
                  onChange={(e) =>
                    setRenewForm((p) => ({ ...p, token_ghi_chu: e.target.value }))
                  }
                  placeholder="VD: Đã gia hạn gói 3 năm ngày..."
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenewTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingRenew}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
                >
                  {isSavingRenew ? 'Đang lưu...' : 'Lưu gia hạn Token'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Google Drive Archive Link Modal */}
      {driveEditTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                  Gắn link Google Drive lưu trữ dữ liệu kế toán
                </h3>
                <p className="text-xs text-[#64748B] truncate mt-0.5">
                  <span className="font-mono text-[#1D4ED8]">{driveEditTarget.mst}</span> ·{' '}
                  {driveEditTarget.ten_cty}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDriveEditTarget(null)}
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitDriveLink} className="p-5 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-[#334155]">
                    Đường dẫn thư mục / tệp Google Drive
                  </label>
                  {driveLinkInput.trim() && isSafeHttpUrl(driveLinkInput.trim()) && (
                    <a
                      href={driveLinkInput.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline"
                    >
                      <span>Mở thử</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={driveLinkInput}
                    maxLength={1000}
                    autoFocus
                    onChange={(e) => setDriveLinkInput(e.target.value)}
                    placeholder="https://drive.google.com/drive/folders/..."
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={() => setDrivePickerOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span>Chọn từ Drive</span>
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-[#64748B]">
                  Dán trực tiếp link Google Drive chứa chứng từ, sổ sách, báo cáo thuế của doanh nghiệp hoặc bấm &ldquo;Chọn từ Drive&rdquo;.
                </p>
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
                {driveEditTarget.drive_link ? (
                  <button
                    type="button"
                    disabled={isSavingDriveLink}
                    onClick={async () => {
                      setIsSavingDriveLink(true);
                      try {
                        await onQuickUpdateDriveLink(driveEditTarget, '');
                        setDriveEditTarget(null);
                      } finally {
                        setIsSavingDriveLink(false);
                      }
                    }}
                    className="px-3 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FFF1F2] rounded-lg"
                  >
                    Gỡ link
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDriveEditTarget(null)}
                    className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingDriveLink}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
                  >
                    {isSavingDriveLink ? 'Đang lưu...' : 'Lưu link Drive'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Compose Credentials & Token (CKS) Message Modal */}
      {composeClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Soạn tin nhắn cung cấp thông tin cổng Web &amp; Token (CKS)
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5 truncate">
                  Tổng hợp link, tên đăng nhập, mật khẩu các cổng và thời hạn Chữ ký số để gửi khách hàng
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposeClientId(null)}
                aria-label="Đóng"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Company Switcher */}
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Chọn doanh nghiệp cần gửi thông tin
                </label>
                <select
                  value={composeClient.docId || composeClient.mst}
                  onChange={(e) => handleSwitchComposeClient(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                >
                  {clients.map((c) => {
                    const id = c.docId || c.mst;
                    return (
                      <option key={id} value={id}>
                        {c.mst} — {c.ten_cty} ({c.web_accounts?.length || 0} cổng web)
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Content Toggles */}
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-2.5">
                <div className="flex flex-wrap items-center gap-4 text-xs text-[#334155]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={composeIncludeToken}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setComposeIncludeToken(next);
                        regenerateComposeMessage(
                          composeClient,
                          next,
                          composeIncludeTokenPin,
                          composeIncludeWebPin,
                          composeSelectedAccIds
                        );
                      }}
                      className="accent-[#1D4ED8]"
                    />
                    <span className="font-medium">Kèm thời hạn Token (CKS)</span>
                  </label>

                  {composeIncludeToken && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={composeIncludeTokenPin}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setComposeIncludeTokenPin(next);
                          regenerateComposeMessage(
                            composeClient,
                            composeIncludeToken,
                            next,
                            composeIncludeWebPin,
                            composeSelectedAccIds
                          );
                        }}
                        className="accent-[#1D4ED8]"
                      />
                      <span>Kèm mã PIN Token</span>
                    </label>
                  )}

                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={composeIncludeWebPin}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setComposeIncludeWebPin(next);
                        regenerateComposeMessage(
                          composeClient,
                          composeIncludeToken,
                          composeIncludeTokenPin,
                          next,
                          composeSelectedAccIds
                        );
                      }}
                      className="accent-[#1D4ED8]"
                    />
                    <span>Kèm mã PIN cổng web</span>
                  </label>
                </div>

                {(composeClient.web_accounts || []).length > 0 && (
                  <div className="pt-2 border-t border-[#E2E8F0]">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                        Chọn các cổng web đưa vào tin nhắn ({composeClient.web_accounts.length} cổng)
                      </span>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            const next: Record<string, boolean> = {};
                            composeClient.web_accounts.forEach((a) => {
                              next[a.id] = true;
                            });
                            setComposeSelectedAccIds(next);
                            regenerateComposeMessage(
                              composeClient,
                              composeIncludeToken,
                              composeIncludeTokenPin,
                              composeIncludeWebPin,
                              next
                            );
                          }}
                          className="text-[#1D4ED8] hover:underline font-medium"
                        >
                          Chọn tất cả
                        </button>
                        <span className="text-[#CBD5E1]">|</span>
                        <button
                          type="button"
                          onClick={() => {
                            const next: Record<string, boolean> = {};
                            composeClient.web_accounts.forEach((a) => {
                              next[a.id] = false;
                            });
                            setComposeSelectedAccIds(next);
                            regenerateComposeMessage(
                              composeClient,
                              composeIncludeToken,
                              composeIncludeTokenPin,
                              composeIncludeWebPin,
                              next
                            );
                          }}
                          className="text-[#64748B] hover:underline"
                        >
                          Bỏ chọn
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {composeClient.web_accounts.map((acc) => {
                        const checked = composeSelectedAccIds[acc.id] !== false;
                        return (
                          <label
                            key={acc.id}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border cursor-pointer transition-colors ${
                              checked
                                ? 'bg-white border-[#93C5FD] text-[#1E3A8A]'
                                : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#64748B]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = {
                                  ...composeSelectedAccIds,
                                  [acc.id]: e.target.checked,
                                };
                                setComposeSelectedAccIds(next);
                                regenerateComposeMessage(
                                  composeClient,
                                  composeIncludeToken,
                                  composeIncludeTokenPin,
                                  composeIncludeWebPin,
                                  next
                                );
                              }}
                              className="accent-[#1D4ED8]"
                            />
                            <span>{acc.ten_trang || acc.nhom}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Editable Message Body */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-[#334155]">
                    Nội dung tin nhắn (có thể chỉnh sửa trước khi sao chép)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      regenerateComposeMessage(
                        composeClient,
                        composeIncludeToken,
                        composeIncludeTokenPin,
                        composeIncludeWebPin,
                        composeSelectedAccIds
                      )
                    }
                    className="text-[11px] font-medium text-[#1D4ED8] hover:underline"
                  >
                    Tạo lại từ dữ liệu gốc
                  </button>
                </div>
                <textarea
                  rows={14}
                  value={composeText}
                  onChange={(e) => setComposeText(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs font-mono leading-relaxed text-[#0F172A] bg-[#F8FAFC] focus:bg-white border border-[#E2E8F0] focus:border-[#1D4ED8] rounded-lg focus:outline-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
              <span className="text-[11px] text-[#64748B]">
                Dán trực tiếp vào Zalo hoặc Email để gửi khách hàng.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setComposeClientId(null)}
                  className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(composeText).then(() => {
                      setComposeCopied(true);
                      onNotify(
                        'Đã sao chép tin nhắn thông tin cổng Web & CKS',
                        'success',
                        `${composeClient.mst} · ${composeClient.ten_cty}`
                      );
                      window.setTimeout(() => setComposeCopied(false), 2000);
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap"
                >
                  {composeCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Đã sao chép tin nhắn</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Sao chép tin nhắn</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Google Drive Picker Modal */}
      <DrivePickerModal
        isOpen={drivePickerOpen}
        accessToken={driveAccessToken}
        driveAccountEmail={driveAccountEmail}
        isConnecting={isConnectingDrive}
        initialQuery={driveEditTarget?.mst || driveEditTarget?.ten_cty || ''}
        onConnectDrive={onConnectDrive}
        onDisconnectDrive={onDisconnectDrive}
        onTokenExpired={onDriveTokenExpired}
        onSelectLink={(url) => {
          setDriveLinkInput(url);
        }}
        onClose={() => setDrivePickerOpen(false)}
      />
    </div>
  );
};
