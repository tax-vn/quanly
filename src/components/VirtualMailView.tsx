import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Forward,
  HardDrive,
  Inbox,
  KeyRound,
  Mail,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import {
  CompanyDirectoryEntry,
  MemberRole,
  SavedEmailRecord,
  SmtpAttachment,
  SmtpDevSettings,
  SmtpMessageSummary,
  ToastItem,
  VirtualMailbox,
} from '../types';
import { removeVietnameseTones } from '../utils/formatters';
import {
  deleteSmtpMessage,
  downloadSmtpAttachment,
  downloadSmtpMessageEml,
  extractOtpAndLinks,
  fetchAccountInboxId,
  fetchAccountMailboxes,
  fetchInboxMessages,
  fetchMessageDetail,
  fetchSmtpDomains,
  formatBytes,
  getOrCreateSmtpAccount,
  getSevenDayRetentionInfo,
  listSmtpAccounts,
  savedEmailToDocId,
  sendSmtpMessage,
  SendSmtpAttachmentInput,
} from '../utils/smtpDevApi';
import { sendBrevoEmail } from '../utils/brevoApi';
import { FirebaseStorageSummary } from '../utils/storageStats';
import {
  ComposeDraft,
  ComposeEmailModal,
  ConnectMailboxModal,
  SmtpSettingsModal,
  StorageCleanupModal,
} from './MailModals';

interface VirtualMailViewProps {
  smtpSettings: SmtpDevSettings | null;
  smtpSettingsLoaded: boolean;
  mailboxes: VirtualMailbox[];
  savedEmails: SavedEmailRecord[];
  storageStats: FirebaseStorageSummary;
  companyDirectory: CompanyDirectoryEntry[];
  userRole: MemberRole;
  onSaveSmtpSettings: (settings: {
    apiKey: string;
    brevoApiKey?: string;
    brevoProxyUrl?: string;
    defaultDomain: string;
    defaultPassword: string;
  }) => Promise<void>;
  onUpsertMailbox: (
    input: {
      address: string;
      accountId: string;
      inboxId: string;
      companyName?: string;
      note?: string;
      pinned?: boolean;
    },
    existing?: VirtualMailbox | null
  ) => Promise<string>;
  onTogglePinMailbox: (mailbox: VirtualMailbox, nextPinned: boolean) => Promise<void>;
  onDeleteMailbox: (mailbox: VirtualMailbox) => void;
  onSyncMailboxesBatch: (
    items: Array<{
      address: string;
      accountId: string;
      inboxId: string;
      companyName: string;
    }>
  ) => Promise<number>;
  onSaveEmailArchive: (input: {
    mailbox: VirtualMailbox;
    message: SmtpMessageSummary;
    otpCodes: string[];
    note?: string;
  }) => Promise<{ docId: string; sizeBytes: number }>;
  onUpdateSavedEmailNote: (savedEmail: SavedEmailRecord, nextNote: string) => Promise<void>;
  onDeleteSavedEmail: (savedEmail: SavedEmailRecord) => void;
  onBatchDeleteSavedEmails: (
    emails: SavedEmailRecord[],
    reasonLabel: string
  ) => Promise<{ deletedCount: number; freedBytes: number }>;
  onLogSentEmail: (input: {
    mailbox: VirtualMailbox;
    to: string[];
    subject: string;
    attachmentCount: number;
  }) => Promise<void>;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

type MailboxTab = 'live' | 'sent' | 'saved';
type AutoRefreshInterval = 0 | 15 | 30;

function formatShortDate(iso: string | number): string {
  if (!iso) return '—';
  const d = typeof iso === 'number' ? new Date(iso) : new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

function formatFullDateTime(iso: string | number): string {
  if (!iso) return '—';
  const d = typeof iso === 'number' ? new Date(iso) : new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function sanitizeEmailHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const blockedTags = 'script, iframe, object, embed, applet, base, meta, form, link, noscript';
    doc.querySelectorAll(blockedTags).forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if (
          (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') &&
          /^(javascript|vbscript|data\s*:\s*text\/html)/i.test(val.replace(/[\s\0-\x1f]+/g, ''))
        ) {
          el.removeAttribute(attr.name);
        } else if (name === 'srcdoc') {
          el.removeAttribute(attr.name);
        }
      }
      if (el.tagName.toLowerCase() === 'a') {
        el.setAttribute('rel', 'noopener noreferrer');
        el.setAttribute('target', '_blank');
      }
    });
    return doc.body ? doc.body.innerHTML : '';
  } catch {
    return rawHtml
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }
}

function buildSafeIframeSrcDoc(rawHtml: string): string {
  const safeBody = sanitizeEmailHtml(rawHtml);
  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline'; font-src https: data:;" />
<base target="_blank" />
<style>
  html, body {
    margin: 0;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 13.5px;
    line-height: 1.6;
    color: #0f172a;
    background: #ffffff;
    word-wrap: break-word;
    overflow-wrap: anywhere;
  }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; border-collapse: collapse; }
  a { color: #1d4ed8; }
</style>
</head>
<body>${safeBody}</body>
</html>`;
}

export const VirtualMailView: React.FC<VirtualMailViewProps> = ({
  smtpSettings,
  smtpSettingsLoaded,
  mailboxes,
  savedEmails,
  storageStats,
  companyDirectory,
  userRole,
  onSaveSmtpSettings,
  onUpsertMailbox,
  onTogglePinMailbox,
  onDeleteMailbox,
  onSyncMailboxesBatch,
  onSaveEmailArchive,
  onUpdateSavedEmailNote,
  onDeleteSavedEmail,
  onBatchDeleteSavedEmails,
  onLogSentEmail,
  onNotify,
}) => {
  // Modals
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [editingMailbox, setEditingMailbox] = useState<VirtualMailbox | null>(null);
  const [cleanupModalOpen, setCleanupModalOpen] = useState(false);
  const [cleanupModalTab, setCleanupModalTab] = useState<'stats' | 'cleanup'>('stats');
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDraft, setComposeDraft] = useState<ComposeDraft | null>(null);

  // Domains & Sync
  const [availableDomains, setAvailableDomains] = useState<string[]>(['dulieu.io.vn']);
  const [syncingAccounts, setSyncingAccounts] = useState(false);

  // Left Pane: Mailboxes
  const [mailboxSearch, setMailboxSearch] = useState('');
  const [selectedMailboxId, setSelectedMailboxId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Middle Pane: Messages & Tabs
  const [activeTab, setActiveTab] = useState<MailboxTab>('live');
  const [savedScope, setSavedScope] = useState<'current' | 'all'>('current');
  const [messageSearch, setMessageSearch] = useState('');
  const [liveMessages, setLiveMessages] = useState<SmtpMessageSummary[]>([]);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [sentMailboxIdByAccount, setSentMailboxIdByAccount] = useState<Record<string, string>>({});
  const [sentMessages, setSentMessages] = useState<SmtpMessageSummary[]>([]);
  const [loadingSent, setLoadingSent] = useState(false);
  const [sentError, setSentError] = useState<string | null>(null);
  const [autoRefreshSec, setAutoRefreshSec] = useState<AutoRefreshInterval>(0);
  const [countdownSec, setCountdownSec] = useState<number>(0);

  // Multi-select state for Saved Emails batch deletion
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedSavedIds, setSelectedSavedIds] = useState<Set<string>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);

  // Right Pane: Reader
  const [selectedLiveMessageId, setSelectedLiveMessageId] = useState<string | null>(null);
  const [liveMessageDetail, setLiveMessageDetail] = useState<SmtpMessageSummary | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [selectedSavedEmailId, setSelectedSavedEmailId] = useState<string | null>(null);
  const [readerMode, setReaderMode] = useState<'html' | 'text'>('html');
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [downloadingEml, setDownloadingEml] = useState(false);
  const [savingArchive, setSavingArchive] = useState(false);
  const [editingNoteDraft, setEditingNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const prevLiveTopIdRef = useRef<string | null>(null);

  const apiKey = smtpSettings?.apiKey || '';
  const brevoApiKey = smtpSettings?.brevoApiKey?.trim() || '';
  const brevoProxyUrl = smtpSettings?.brevoProxyUrl?.trim() || '';
  const defaultDomain = smtpSettings?.defaultDomain || 'dulieu.io.vn';
  const defaultPassword = smtpSettings?.defaultPassword || 'Misa1601*';

  // Fetch available domains once API key is ready
  useEffect(() => {
    if (!apiKey) return;
    let cancelled = false;
    fetchSmtpDomains(apiKey)
      .then((domains) => {
        if (!cancelled && domains.length > 0) {
          setAvailableDomains(domains);
        }
      })
      .catch(() => {
        // Keep fallback domain quietly
      });
    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  // Sorted & filtered shared mailboxes (pinned first, then updatedAt desc)
  const sortedMailboxes = useMemo(() => {
    return [...mailboxes].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
    });
  }, [mailboxes]);

  const filteredMailboxes = useMemo(() => {
    const q = removeVietnameseTones(mailboxSearch.trim().toLowerCase());
    if (!q) return sortedMailboxes;
    return sortedMailboxes.filter((mb) => {
      const hay = removeVietnameseTones(
        [mb.address, mb.prefix, mb.companyName, mb.note].join(' ').toLowerCase()
      );
      return hay.includes(q);
    });
  }, [sortedMailboxes, mailboxSearch]);

  // Keep a valid selected mailbox when list loads or changes
  useEffect(() => {
    if (sortedMailboxes.length === 0) {
      setSelectedMailboxId(null);
      return;
    }
    if (!selectedMailboxId || !sortedMailboxes.some((m) => m.docId === selectedMailboxId)) {
      setSelectedMailboxId(sortedMailboxes[0].docId);
    }
  }, [sortedMailboxes, selectedMailboxId]);

  const activeMailbox = useMemo(
    () => sortedMailboxes.find((m) => m.docId === selectedMailboxId) || null,
    [sortedMailboxes, selectedMailboxId]
  );

  // Saved email quick lookup map by docId + per-mailbox counts + total storage
  const savedEmailIdSet = useMemo(
    () => new Set(savedEmails.map((s) => s.docId)),
    [savedEmails]
  );

  const savedCountByAddress = useMemo(() => {
    const map = new Map<string, number>();
    savedEmails.forEach((item) => {
      const addr = item.mailboxAddress.toLowerCase();
      map.set(addr, (map.get(addr) || 0) + 1);
    });
    return map;
  }, [savedEmails]);

  const totalSavedBytes = useMemo(
    () => savedEmails.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
    [savedEmails]
  );

  // Copy helper with 2s feedback
  const handleCopyText = useCallback(
    async (text: string, key: string, toastTitle: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        onNotify(toastTitle, 'success', text);
        window.setTimeout(() => {
          setCopiedKey((curr) => (curr === key ? null : curr));
        }, 2000);
      } catch {
        onNotify('Không thể sao chép tự động', 'warning', text);
      }
    },
    [onNotify]
  );

  // Load inbox messages from SMTP.dev for active mailbox
  const loadInbox = useCallback(
    async (silent = false) => {
      if (!apiKey || !activeMailbox) {
        setLiveMessages([]);
        setInboxError(null);
        return;
      }

      if (!silent) {
        setLoadingInbox(true);
        setInboxError(null);
      }

      try {
        const list = await fetchInboxMessages(
          apiKey,
          activeMailbox.accountId,
          activeMailbox.inboxId
        );
        setLiveMessages(list);
        setInboxError(null);

        const newestId = list[0]?.id || null;
        if (silent && newestId && prevLiveTopIdRef.current && newestId !== prevLiveTopIdRef.current) {
          onNotify(
            'Có thư mới về!',
            'success',
            `${list[0].subject} (${activeMailbox.address})`
          );
        }
        prevLiveTopIdRef.current = newestId;
      } catch (err) {
        if (!silent) {
          setInboxError(
            err instanceof Error ? err.message : 'Không thể tải hộp thư từ SMTP.dev.'
          );
        }
      } finally {
        if (!silent) {
          setLoadingInbox(false);
        }
      }
    },
    [apiKey, activeMailbox, onNotify]
  );

  const currentSentId = activeMailbox
    ? sentMailboxIdByAccount[activeMailbox.accountId] || ''
    : '';
  const activeFolderId =
    activeTab === 'sent' ? currentSentId : activeMailbox?.inboxId || '';

  // Load Sent folder messages from SMTP.dev for active mailbox
  const loadSent = useCallback(
    async (silent = false) => {
      if (!apiKey || !activeMailbox) {
        setSentMessages([]);
        setSentError(null);
        return;
      }

      if (!silent) {
        setLoadingSent(true);
        setSentError(null);
      }

      try {
        let sentId = sentMailboxIdByAccount[activeMailbox.accountId];
        if (sentId === undefined) {
          const boxes = await fetchAccountMailboxes(apiKey, activeMailbox.accountId);
          sentId = boxes.sentId || '';
          setSentMailboxIdByAccount((prev) => ({
            ...prev,
            [activeMailbox.accountId]: sentId,
          }));
        }

        if (!sentId) {
          setSentMessages([]);
          setSentError(null);
          return;
        }

        const list = await fetchInboxMessages(apiKey, activeMailbox.accountId, sentId);
        setSentMessages(list);
        setSentError(null);
      } catch (err) {
        if (!silent) {
          setSentError(
            err instanceof Error
              ? err.message
              : 'Không thể tải danh sách thư đã gửi từ SMTP.dev.'
          );
        }
      } finally {
        if (!silent) {
          setLoadingSent(false);
        }
      }
    },
    [apiKey, activeMailbox, sentMailboxIdByAccount]
  );

  // Reload live inbox & reset sent list when switching active mailbox
  useEffect(() => {
    prevLiveTopIdRef.current = null;
    setSelectedLiveMessageId(null);
    setLiveMessageDetail(null);
    setSentMessages([]);
    setSentError(null);
    if (activeMailbox && apiKey) {
      loadInbox(false);
      loadSent(true);
    } else {
      setLiveMessages([]);
    }
  }, [activeMailbox?.docId, apiKey, loadInbox]);

  // Refresh Sent folder when switching onto the Sent tab
  useEffect(() => {
    if (activeTab === 'sent' && activeMailbox && apiKey) {
      loadSent(false);
    }
  }, [activeTab, activeMailbox?.docId, apiKey]);

  // Auto-refresh timer (15s / 30s) when waiting for OTP in Live tab
  useEffect(() => {
    if (!autoRefreshSec || activeTab !== 'live' || !activeMailbox || !apiKey) {
      setCountdownSec(0);
      return;
    }

    setCountdownSec(autoRefreshSec);
    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      setCountdownSec((prev) => {
        if (prev <= 1) {
          loadInbox(true);
          return autoRefreshSec;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [autoRefreshSec, activeTab, activeMailbox?.docId, apiKey, loadInbox]);

  // Hydrate full message detail when user selects a live or sent message
  useEffect(() => {
    if (!selectedLiveMessageId || !activeMailbox || !apiKey || !activeFolderId) {
      setLiveMessageDetail(null);
      return;
    }
    const sourceList = activeTab === 'sent' ? sentMessages : liveMessages;
    const summary = sourceList.find((m) => m.id === selectedLiveMessageId) || null;
    if (summary) {
      setLiveMessageDetail(summary);
    }

    let cancelled = false;
    setLoadingDetail(true);
    fetchMessageDetail(
      apiKey,
      activeMailbox.accountId,
      activeFolderId,
      selectedLiveMessageId
    )
      .then((detail) => {
        if (!cancelled) {
          setLiveMessageDetail(detail);
          setReaderMode(detail.html ? 'html' : 'text');
        }
      })
      .catch(() => {
        // Keep summary if detail fetch fails
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedLiveMessageId, activeMailbox?.docId, activeFolderId, activeTab, apiKey]);

  // Filtered live messages
  const filteredLiveMessages = useMemo(() => {
    const q = removeVietnameseTones(messageSearch.trim().toLowerCase());
    if (!q) return liveMessages;
    return liveMessages.filter((msg) => {
      const hay = removeVietnameseTones(
        [msg.fromName, msg.fromAddress, msg.subject, msg.intro, msg.text]
          .join(' ')
          .toLowerCase()
      );
      return hay.includes(q);
    });
  }, [liveMessages, messageSearch]);

  // Filtered sent messages
  const filteredSentMessages = useMemo(() => {
    const q = removeVietnameseTones(messageSearch.trim().toLowerCase());
    if (!q) return sentMessages;
    return sentMessages.filter((msg) => {
      const hay = removeVietnameseTones(
        [
          ...(msg.toAddresses || []),
          msg.fromName,
          msg.fromAddress,
          msg.subject,
          msg.intro,
          msg.text,
        ]
          .join(' ')
          .toLowerCase()
      );
      return hay.includes(q);
    });
  }, [sentMessages, messageSearch]);

  // Filtered saved emails
  const filteredSavedEmails = useMemo(() => {
    const q = removeVietnameseTones(messageSearch.trim().toLowerCase());
    return savedEmails.filter((item) => {
      if (
        savedScope === 'current' &&
        activeMailbox &&
        item.mailboxAddress.toLowerCase() !== activeMailbox.address.toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      const hay = removeVietnameseTones(
        [
          item.mailboxAddress,
          item.mst,
          item.companyName,
          item.fromName,
          item.fromAddress,
          item.subject,
          item.note,
          item.textContent.slice(0, 500),
        ]
          .join(' ')
          .toLowerCase()
      );
      return hay.includes(q);
    });
  }, [savedEmails, savedScope, activeMailbox, messageSearch]);

  // Clean up stale selections if savedEmails changes
  useEffect(() => {
    setSelectedSavedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (savedEmailIdSet.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [savedEmailIdSet]);

  const activeSavedEmail = useMemo(
    () => savedEmails.find((e) => e.docId === selectedSavedEmailId) || null,
    [savedEmails, selectedSavedEmailId]
  );

  useEffect(() => {
    if (activeSavedEmail) {
      setEditingNoteDraft(activeSavedEmail.note || '');
      setReaderMode(activeSavedEmail.htmlContent ? 'html' : 'text');
    } else {
      setEditingNoteDraft('');
    }
  }, [activeSavedEmail?.docId]);

  // Sync existing accounts from SMTP.dev -> Firestore shared directory
  const handleSyncFromSmtpDev = async () => {
    if (!apiKey) return;
    setSyncingAccounts(true);
    try {
      const remoteAccounts = await listSmtpAccounts(apiKey, 3);
      const existingAddrs = new Set(mailboxes.map((m) => m.address.toLowerCase()));
      const newOnes = remoteAccounts.filter(
        (acc) => !existingAddrs.has(acc.address.toLowerCase())
      );

      if (newOnes.length === 0) {
        onNotify(
          'Danh bạ đã đồng bộ đầy đủ',
          'info',
          `Tìm thấy ${remoteAccounts.length} hòm thư trên SMTP.dev và tất cả đều đã có trong danh bạ chung.`
        );
        return;
      }

      const toCreate: Array<{
        address: string;
        accountId: string;
        inboxId: string;
        companyName: string;
      }> = [];

      for (const acc of newOnes) {
        let inboxId = acc.inboxId;
        if (!inboxId) {
          try {
            inboxId = await fetchAccountInboxId(apiKey, acc.id);
          } catch {
            continue;
          }
        }
        if (!inboxId) continue;
        const prefix = acc.address.split('@')[0] || '';
        const matched = companyDirectory.find((c) => c.mst === prefix);
        toCreate.push({
          address: acc.address,
          accountId: acc.id,
          inboxId,
          companyName: matched?.ten_cty || '',
        });
      }

      if (toCreate.length > 0) {
        const added = await onSyncMailboxesBatch(toCreate);
        onNotify(
          'Đồng bộ SMTP.dev thành công',
          'success',
          `Đã kéo thêm ${added} hòm thư vào danh bạ dùng chung văn phòng.`
        );
      }
    } catch (err) {
      onNotify(
        'Không thể đồng bộ từ SMTP.dev',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setSyncingAccounts(false);
    }
  };

  // Connect or update mailbox modal submit
  const handleSubmitConnectMailbox = async (input: {
    prefix: string;
    domain: string;
    password: string;
    companyName: string;
    note: string;
    editingMailbox: VirtualMailbox | null;
  }) => {
    if (input.editingMailbox) {
      await onUpsertMailbox(
        {
          address: input.editingMailbox.address,
          accountId: input.editingMailbox.accountId,
          inboxId: input.editingMailbox.inboxId,
          companyName: input.companyName,
          note: input.note,
          pinned: input.editingMailbox.pinned,
        },
        input.editingMailbox
      );
      onNotify('Đã cập nhật nhãn hòm thư', 'success', input.editingMailbox.address);
      return;
    }

    const fullAddress = `${input.prefix}@${input.domain}`;
    const result = await getOrCreateSmtpAccount(apiKey, fullAddress, input.password);
    const existingMatch = mailboxes.find(
      (m) => m.address.toLowerCase() === result.address.toLowerCase()
    );

    const docId = await onUpsertMailbox(
      {
        address: result.address,
        accountId: result.accountId,
        inboxId: result.inboxId,
        companyName: input.companyName,
        note: input.note,
      },
      existingMatch || null
    );

    setSelectedMailboxId(docId);
    setActiveTab('live');
    onNotify(
      result.existed ? 'Đã kết nối hòm thư có sẵn' : 'Đã tạo hòm thư ảo mới',
      'success',
      result.address
    );
  };

  // Live reader extracted OTP & Links
  const liveExtracted = useMemo(() => {
    if (!liveMessageDetail) return { otpCodes: [], actionLinks: [] };
    return extractOtpAndLinks(
      liveMessageDetail.subject,
      liveMessageDetail.text || liveMessageDetail.intro,
      liveMessageDetail.html,
      activeMailbox?.prefix
    );
  }, [liveMessageDetail, activeMailbox?.prefix]);

  // Saved reader extracted Links (OTP already saved + re-check links)
  const savedExtracted = useMemo(() => {
    if (!activeSavedEmail) return { otpCodes: [], actionLinks: [] };
    const fresh = extractOtpAndLinks(
      activeSavedEmail.subject,
      activeSavedEmail.textContent,
      activeSavedEmail.htmlContent,
      activeSavedEmail.mst
    );
    const mergedCodes = Array.from(
      new Set([...(activeSavedEmail.otpCodes || []), ...fresh.otpCodes])
    );
    return { otpCodes: mergedCodes, actionLinks: fresh.actionLinks };
  }, [activeSavedEmail]);

  const currentLiveSavedDocId =
    activeMailbox && liveMessageDetail
      ? savedEmailToDocId(activeMailbox.address, liveMessageDetail.id)
      : null;
  const currentLiveSavedRecord = currentLiveSavedDocId
    ? savedEmails.find((e) => e.docId === currentLiveSavedDocId) || null
    : null;

  // Save current live email to Firebase permanently
  const handleArchiveCurrentLive = async () => {
    if (!activeMailbox || !liveMessageDetail) return;
    setSavingArchive(true);
    try {
      const { sizeBytes } = await onSaveEmailArchive({
        mailbox: activeMailbox,
        message: liveMessageDetail,
        otpCodes: liveExtracted.otpCodes,
      });
      onNotify(
        'Đã lưu thư vào kho Firebase',
        'success',
        `Sẽ không bị mất sau 7 ngày (${formatBytes(sizeBytes)}).`
      );
    } catch {
      onNotify('Không thể lưu thư vào kho', 'error');
    } finally {
      setSavingArchive(false);
    }
  };

  // Delete a temporary message directly on SMTP.dev (works for Inbox & Sent)
  const handleDeleteLiveMessage = async (msg: SmtpMessageSummary) => {
    if (!apiKey || !activeMailbox || !activeFolderId) return;
    try {
      await deleteSmtpMessage(apiKey, activeMailbox.accountId, activeFolderId, msg.id);
      if (activeTab === 'sent') {
        setSentMessages((prev) => prev.filter((m) => m.id !== msg.id));
      } else {
        setLiveMessages((prev) => prev.filter((m) => m.id !== msg.id));
      }
      if (selectedLiveMessageId === msg.id) {
        setSelectedLiveMessageId(null);
        setLiveMessageDetail(null);
      }
      onNotify(
        activeTab === 'sent' ? 'Đã xóa thư khỏi mục Đã gửi' : 'Đã xóa thư khỏi hộp thư tạm 7 ngày',
        'info',
        msg.subject
      );
    } catch (err) {
      onNotify(
        'Không thể xóa thư trên SMTP.dev',
        'error',
        err instanceof Error ? err.message : undefined
      );
    }
  };

  // Download attachment from SMTP.dev
  const handleDownloadAttachment = async (att: SmtpAttachment) => {
    if (!apiKey || !activeMailbox || !liveMessageDetail || !activeFolderId) return;
    setDownloadingAttId(att.id);
    try {
      await downloadSmtpAttachment(
        apiKey,
        activeMailbox.accountId,
        activeFolderId,
        liveMessageDetail.id,
        att
      );
      onNotify('Đã tải tệp đính kèm', 'success', att.filename);
    } catch (err) {
      onNotify(
        'Không thể tải tệp đính kèm',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setDownloadingAttId(null);
    }
  };

  // Download .eml
  const handleDownloadEml = async () => {
    if (!apiKey || !activeMailbox || !liveMessageDetail || !activeFolderId) return;
    setDownloadingEml(true);
    try {
      await downloadSmtpMessageEml(
        apiKey,
        activeMailbox.accountId,
        activeFolderId,
        liveMessageDetail.id,
        liveMessageDetail.subject
      );
      onNotify('Đã tải bản gốc .eml', 'success');
    } catch (err) {
      onNotify(
        'Không thể tải tệp .eml',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setDownloadingEml(false);
    }
  };

  // Compose / Reply / Forward helpers
  const openNewCompose = (mailbox?: VirtualMailbox | null) => {
    setComposeDraft({
      mode: 'new',
      fromMailboxId: (mailbox || activeMailbox)?.docId,
    });
    setComposeOpen(true);
  };

  const openReplyCompose = (params: {
    toAddress: string;
    fromLabel: string;
    subject: string;
    dateLabel: string;
    bodyText: string;
    mailboxId?: string;
  }) => {
    const cleanSub = params.subject.trim() || '(Không có tiêu đề)';
    const replySub = /^re:/i.test(cleanSub) ? cleanSub : `Re: ${cleanSub}`;
    const quoted = params.bodyText
      ? `\n\n--- Thư gốc ---\nTừ: ${params.fromLabel}\nThời gian: ${params.dateLabel}\n\n${params.bodyText.slice(0, 2000)}`
      : '';
    setComposeDraft({
      mode: 'reply',
      fromMailboxId: params.mailboxId || activeMailbox?.docId,
      to: params.toAddress,
      subject: replySub,
      body: quoted,
    });
    setComposeOpen(true);
  };

  const openForwardCompose = (params: {
    fromLabel: string;
    subject: string;
    dateLabel: string;
    bodyText: string;
    mailboxId?: string;
  }) => {
    const cleanSub = params.subject.trim() || '(Không có tiêu đề)';
    const fwdSub = /^fwd:/i.test(cleanSub) ? cleanSub : `Fwd: ${cleanSub}`;
    const body = `\n\n--- Thư chuyển tiếp ---\nTừ: ${params.fromLabel}\nThời gian: ${params.dateLabel}\nTiêu đề: ${cleanSub}\n\n${(params.bodyText || '').slice(0, 3000)}`;
    setComposeDraft({
      mode: 'forward',
      fromMailboxId: params.mailboxId || activeMailbox?.docId,
      to: '',
      subject: fwdSub,
      body,
    });
    setComposeOpen(true);
  };

  const handleSendEmail = async (input: {
    mailbox: VirtualMailbox;
    fromName: string;
    to: string[];
    cc: string[];
    bcc: string[];
    subject: string;
    text: string;
    attachments: SendSmtpAttachmentInput[];
    saveCopyToArchive: boolean;
  }) => {
    let sentMessageId = `sent_${Date.now()}`;

    if (brevoApiKey) {
      const res = await sendBrevoEmail(
        brevoApiKey,
        {
          fromAddress: input.mailbox.address,
          fromName: input.fromName || undefined,
          to: input.to.map((address) => ({ address })),
          cc: input.cc.map((address) => ({ address })),
          bcc: input.bcc.map((address) => ({ address })),
          subject: input.subject,
          text: input.text,
          attachments: input.attachments,
        },
        brevoProxyUrl
      );
      sentMessageId = res.messageId || sentMessageId;
    } else {
      await sendSmtpMessage(apiKey, {
        accountId: input.mailbox.accountId,
        fromAddress: input.mailbox.address,
        fromName: input.fromName || undefined,
        to: input.to.map((address) => ({ address })),
        cc: input.cc.map((address) => ({ address })),
        bcc: input.bcc.map((address) => ({ address })),
        subject: input.subject,
        text: input.text,
        attachments: input.attachments,
      });
    }

    await onLogSentEmail({
      mailbox: input.mailbox,
      to: input.to,
      subject: input.subject,
      attachmentCount: input.attachments.length,
    });

    if (input.saveCopyToArchive) {
      const syntheticMsg: SmtpMessageSummary = {
        id: sentMessageId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64),
        fromName: input.fromName || input.mailbox.companyName || input.mailbox.address,
        fromAddress: input.mailbox.address,
        toAddresses: input.to,
        subject: `[Đã gửi] ${input.subject}`,
        intro: input.text.slice(0, 200),
        text: `Người nhận: ${input.to.join(', ')}${input.cc.length ? `\nCC: ${input.cc.join(', ')}` : ''}\n\n${input.text}`,
        html: '',
        dateIso: new Date().toISOString(),
        seen: true,
        hasAttachments: input.attachments.length > 0,
        attachments: input.attachments.map((att, idx) => ({
          id: `att_${idx}`,
          filename: att.filename,
          contentType: att.contentType,
          size: Math.round((att.contentBase64.length * 3) / 4),
        })),
        size: input.text.length,
      };
      await onSaveEmailArchive({
        mailbox: input.mailbox,
        message: syntheticMsg,
        otpCodes: [],
        note: `Đã gửi qua ${brevoApiKey ? 'Brevo' : 'SMTP.dev'} tới ${input.to.join(', ')}`,
      });
    }

    onNotify(
      brevoApiKey ? 'Đã gửi email thật qua Brevo' : 'Đã gửi email nội bộ qua SMTP.dev',
      'success',
      `Từ ${input.mailbox.address} đến ${input.to.join(', ')}`
    );

    if (!brevoApiKey && activeMailbox && input.mailbox.docId === activeMailbox.docId) {
      window.setTimeout(() => {
        loadSent(true);
      }, 1500);
    }
  };

  // Multi-select helpers for Saved Emails
  const toggleSelectSavedId = (docId: string) => {
    setSelectedSavedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const allFilteredSavedSelected =
    filteredSavedEmails.length > 0 &&
    filteredSavedEmails.every((e) => selectedSavedIds.has(e.docId));

  const toggleSelectAllFilteredSaved = () => {
    if (allFilteredSavedSelected) {
      setSelectedSavedIds(new Set());
    } else {
      setSelectedSavedIds(new Set(filteredSavedEmails.map((e) => e.docId)));
    }
  };

  const selectedSavedItems = useMemo(
    () => savedEmails.filter((e) => selectedSavedIds.has(e.docId)),
    [savedEmails, selectedSavedIds]
  );

  const selectedSavedBytes = useMemo(
    () => selectedSavedItems.reduce((sum, e) => sum + (e.sizeBytes || 0), 0),
    [selectedSavedItems]
  );

  const handleBatchDeleteSelected = async () => {
    if (selectedSavedItems.length === 0) return;
    setBatchDeleting(true);
    try {
      const { deletedCount, freedBytes } = await onBatchDeleteSavedEmails(
        selectedSavedItems,
        'Xóa hàng loạt thư đã chọn'
      );
      setSelectedSavedIds(new Set());
      setSelectionMode(false);
      if (selectedSavedEmailId && selectedSavedIds.has(selectedSavedEmailId)) {
        setSelectedSavedEmailId(null);
      }
      onNotify(
        `Đã xóa ${deletedCount} thư khỏi kho lưu`,
        'success',
        `Giải phóng ${formatBytes(freedBytes)} bộ nhớ Firebase.`
      );
    } catch {
      onNotify('Không thể xóa hàng loạt thư đã chọn', 'error');
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleSaveArchivedNote = async () => {
    if (!activeSavedEmail) return;
    setSavingNote(true);
    try {
      await onUpdateSavedEmailNote(activeSavedEmail, editingNoteDraft);
      onNotify('Đã lưu ghi chú thư', 'success');
    } catch {
      onNotify('Không thể lưu ghi chú', 'error');
    } finally {
      setSavingNote(false);
    }
  };

  // --- Onboarding Gate if SMTP.dev API Key not yet configured in Firestore ---
  if (!smtpSettingsLoaded) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center">
        <div className="w-7 h-7 border-2 border-[#1D4ED8] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-[#64748B]">Đang tải cấu hình kết nối Mail ảo...</p>
      </div>
    );
  }

  if (!apiKey) {
    return (
      <>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-8 sm:p-10 max-w-2xl mx-auto text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center mx-auto">
            <Mail className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-base font-semibold text-[#0F172A]">
              Chưa thiết lập kết nối Mail ảo SMTP.dev
            </h2>
            <p className="text-[13px] text-[#475569] max-w-lg mx-auto leading-relaxed">
              Để bảo mật tuyệt đối và không lộ khóa API trên GitHub, khóa kết nối SMTP.dev được lưu riêng trong kho Firebase nội bộ của văn phòng.
            </p>
          </div>

          {userRole === 'admin' ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setSettingsModalOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
              >
                <KeyRound className="w-4 h-4" />
                <span>Cấu hình khóa API SMTP.dev (chỉ làm 1 lần)</span>
              </button>
              <p className="text-xs text-[#64748B]">
                Sau khi lưu, toàn bộ nhân viên được cấp quyền trong văn phòng sẽ dùng được ngay.
              </p>
            </div>
          ) : (
            <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <span>
                Vui lòng nhờ Quản trị viên mở mục <strong>Mail ảo → Cài đặt kết nối</strong> và dán khóa API SMTP.dev một lần.
              </span>
            </div>
          )}
        </div>

        <SmtpSettingsModal
          isOpen={settingsModalOpen}
          initialSettings={smtpSettings}
          onClose={() => setSettingsModalOpen(false)}
          onSave={onSaveSmtpSettings}
        />
      </>
    );
  }

  // --- Main 3-Column Professional Virtual Mail Workspace ---
  const renderLiveReader = () => {
    if (!activeMailbox) {
      return (
        <div className="h-full flex flex-col items-center justify-center p-8 text-center">
          <Mail className="w-9 h-9 text-[#CBD5E1] mb-3" />
          <p className="text-sm font-medium text-[#0F172A]">Chưa chọn hòm thư ảo</p>
          <p className="text-xs text-[#64748B] mt-1 max-w-xs">
            Tạo mới hoặc đồng bộ danh sách hòm thư từ SMTP.dev ở cột bên trái để bắt đầu đọc thư.
          </p>
        </div>
      );
    }

    if (!liveMessageDetail) {
      return (
        <div className="h-full flex flex-col items-center justify-center p-8 text-center">
          <Inbox className="w-9 h-9 text-[#CBD5E1] mb-3" />
          <p className="text-sm font-medium text-[#0F172A]">Chọn một bức thư để đọc chi tiết</p>
          <p className="text-xs text-[#64748B] mt-1 max-w-sm">
            Mã OTP sẽ tự động tách sẵn một chạm, tệp đính kèm PDF/XML có thể tải trực tiếp và thư quan trọng có thể bấm Lưu vĩnh viễn.
          </p>
        </div>
      );
    }

    const retention = getSevenDayRetentionInfo(liveMessageDetail.dateIso);

    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[#E2E8F0] space-y-3 shrink-0 bg-white">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="text-[15px] font-semibold text-[#0F172A] leading-snug break-words">
                {liveMessageDetail.subject}
              </h3>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
                <span className="font-medium text-[#334155]">
                  {liveMessageDetail.fromName || liveMessageDetail.fromAddress || 'Không rõ người gửi'}
                </span>
                {liveMessageDetail.fromName && liveMessageDetail.fromAddress && (
                  <span className="font-mono text-[11.5px]">&lt;{liveMessageDetail.fromAddress}&gt;</span>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatFullDateTime(liveMessageDetail.dateIso)}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-medium ${
                    retention.urgent ? 'text-[#D97706]' : 'text-[#64748B]'
                  }`}
                >
                  {retention.label}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {((activeTab === 'live' && liveMessageDetail.fromAddress) ||
                (activeTab === 'sent' &&
                  liveMessageDetail.toAddresses &&
                  liveMessageDetail.toAddresses.length > 0)) && (
                <button
                  type="button"
                  onClick={() =>
                    openReplyCompose({
                      toAddress:
                        activeTab === 'sent'
                          ? (liveMessageDetail.toAddresses || []).join(', ')
                          : liveMessageDetail.fromAddress,
                      fromLabel:
                        liveMessageDetail.fromName ||
                        liveMessageDetail.fromAddress ||
                        activeMailbox.address,
                      subject: liveMessageDetail.subject,
                      dateLabel: formatFullDateTime(liveMessageDetail.dateIso),
                      bodyText: liveMessageDetail.text || liveMessageDetail.intro,
                      mailboxId: activeMailbox.docId,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Reply className="w-3.5 h-3.5" />
                  <span>{activeTab === 'sent' ? 'Gửi tiếp' : 'Trả lời'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  openForwardCompose({
                    fromLabel:
                      liveMessageDetail.fromName ||
                      liveMessageDetail.fromAddress ||
                      activeMailbox.address,
                    subject: liveMessageDetail.subject,
                    dateLabel: formatFullDateTime(liveMessageDetail.dateIso),
                    bodyText: liveMessageDetail.text || liveMessageDetail.intro,
                    mailboxId: activeMailbox.docId,
                  })
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
              >
                <Forward className="w-3.5 h-3.5" />
                <span>Chuyển tiếp</span>
              </button>

              {currentLiveSavedRecord ? (
                <button
                  type="button"
                  onClick={() => onDeleteSavedEmail(currentLiveSavedRecord)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#16A34A] bg-[#F0FDF4] hover:bg-[#FEF2F2] hover:text-[#DC2626] border border-[#BBF7D0] hover:border-[#FECACA] rounded-lg transition-colors whitespace-nowrap"
                  title="Bấm để xóa khỏi kho lưu vĩnh viễn"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Đã lưu · Xóa kho</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={savingArchive || loadingDetail}
                  onClick={handleArchiveCurrentLive}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>{savingArchive ? 'Đang lưu...' : 'Lưu vĩnh viễn'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={downloadingEml}
                onClick={handleDownloadEml}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloadingEml ? 'Đang tải...' : '.EML'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleDeleteLiveMessage(liveMessageDetail)}
                title={
                  activeTab === 'sent'
                    ? 'Xóa thư khỏi mục Đã gửi'
                    : 'Xóa thư khỏi hộp thư tạm 7 ngày'
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa tạm</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#64748B]">
            <span>
              {activeTab === 'sent' ? 'Người nhận: ' : 'Đến: '}
              <span className="font-mono text-[#334155]">
                {activeTab === 'sent' &&
                liveMessageDetail.toAddresses &&
                liveMessageDetail.toAddresses.length > 0
                  ? liveMessageDetail.toAddresses.join(', ')
                  : activeMailbox.address}
              </span>
              {activeTab !== 'sent' && activeMailbox.companyName && (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>{activeMailbox.companyName}</span>
                </>
              )}
            </span>

            {liveMessageDetail.html && (
              <div className="inline-flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-lg">
                <button
                  type="button"
                  onClick={() => setReaderMode('html')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    readerMode === 'html'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  HTML an toàn
                </button>
                <button
                  type="button"
                  onClick={() => setReaderMode('text')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    readerMode === 'text'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  Văn bản thuần
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Smart OTP & Quick Links Bar */}
        {(liveExtracted.otpCodes.length > 0 || liveExtracted.actionLinks.length > 0) && (
          <div className="px-4 sm:px-5 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] space-y-2.5 shrink-0">
            {liveExtracted.otpCodes.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[#334155] mr-1">
                  Mã OTP / Xác thực phát hiện:
                </span>
                {liveExtracted.otpCodes.map((code) => {
                  const key = `otp-${code}`;
                  const isCopied = copiedKey === key;
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() =>
                        handleCopyText(code, key, `Đã sao chép mã ${code}`)
                      }
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-mono tabular-nums font-bold transition-colors ${
                        isCopied
                          ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#15803D]'
                          : 'bg-white border-[#BFDBFE] text-[#1D4ED8] hover:bg-[#EFF6FF]'
                      }`}
                    >
                      <span className="tracking-wider text-[13px]">{code}</span>
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {liveExtracted.actionLinks.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-[#64748B]">Liên kết nhanh:</span>
                {liveExtracted.actionLinks.map((lnk) => (
                  <a
                    key={lnk.url}
                    href={lnk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#CBD5E1] rounded-md transition-colors"
                  >
                    <span>{lnk.label}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Attachments Bar */}
        {liveMessageDetail.attachments.length > 0 && (
          <div className="px-4 sm:px-5 py-3 bg-white border-b border-[#E2E8F0] shrink-0">
            <div className="text-xs font-semibold text-[#334155] mb-2 flex items-center gap-1.5">
              <Paperclip className="w-3.5 h-3.5 text-[#64748B]" />
              <span>Tệp đính kèm ({liveMessageDetail.attachments.length})</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {liveMessageDetail.attachments.map((att) => (
                <button
                  key={att.id}
                  type="button"
                  disabled={downloadingAttId === att.id}
                  onClick={() => handleDownloadAttachment(att)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] hover:border-[#BFDBFE] text-xs transition-colors max-w-full"
                >
                  <FileText className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                  <span className="font-medium text-[#0F172A] truncate max-w-[200px]">
                    {att.filename}
                  </span>
                  {att.size > 0 && (
                    <span className="font-mono tabular-nums text-[11px] text-[#64748B] shrink-0">
                      {formatBytes(att.size)}
                    </span>
                  )}
                  <Download className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Message Body */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-white relative">
          {loadingDetail && (
            <div className="px-5 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#64748B] flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
              <span>Đang tải đầy đủ nội dung & tệp đính kèm...</span>
            </div>
          )}

          {readerMode === 'html' && liveMessageDetail.html ? (
            <iframe
              title="Nội dung HTML email"
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={buildSafeIframeSrcDoc(liveMessageDetail.html)}
              className="w-full h-full min-h-[380px] border-0 bg-white"
            />
          ) : (
            <div className="p-5 text-[13.5px] text-[#1E293B] whitespace-pre-wrap break-words leading-relaxed font-sans">
              {liveMessageDetail.text || liveMessageDetail.intro || 'Thư này không có nội dung văn bản.'}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderSavedReader = () => {
    if (!activeSavedEmail) {
      return (
        <div className="h-full flex flex-col items-center justify-center p-8 text-center">
          <Archive className="w-9 h-9 text-[#CBD5E1] mb-3" />
          <p className="text-sm font-medium text-[#0F172A]">
            Chọn một thư đã lưu để xem hoặc dọn dẹp
          </p>
          <p className="text-xs text-[#64748B] mt-1 max-w-sm">
            Các thư ở đây được giữ an toàn trên Firebase vượt quá 7 ngày. Bạn có thể xóa lẻ từng thư hoặc dùng nút Dọn dẹp bộ nhớ bất kỳ lúc nào.
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[#E2E8F0] space-y-3 shrink-0 bg-white">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="text-[15px] font-semibold text-[#0F172A] leading-snug break-words">
                {activeSavedEmail.subject}
              </h3>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
                <span className="font-medium text-[#334155]">
                  {activeSavedEmail.fromName || activeSavedEmail.fromAddress || 'Không rõ'}
                </span>
                {activeSavedEmail.fromName && activeSavedEmail.fromAddress && (
                  <span className="font-mono text-[11.5px]">
                    &lt;{activeSavedEmail.fromAddress}&gt;
                  </span>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Nhận: {formatFullDateTime(activeSavedEmail.receivedAtIso)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-[#16A34A] font-medium">
                  Dung lượng: {formatBytes(activeSavedEmail.sizeBytes)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {activeSavedEmail.fromAddress && mailboxes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const matchedMb = mailboxes.find(
                      (m) =>
                        m.address.toLowerCase() ===
                        activeSavedEmail.mailboxAddress.toLowerCase()
                    );
                    openReplyCompose({
                      toAddress: activeSavedEmail.fromAddress,
                      fromLabel:
                        activeSavedEmail.fromName || activeSavedEmail.fromAddress,
                      subject: activeSavedEmail.subject,
                      dateLabel: formatFullDateTime(activeSavedEmail.receivedAtIso),
                      bodyText: activeSavedEmail.textContent,
                      mailboxId: matchedMb?.docId,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Reply className="w-3.5 h-3.5" />
                  <span>Trả lời</span>
                </button>
              )}

              {mailboxes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const matchedMb = mailboxes.find(
                      (m) =>
                        m.address.toLowerCase() ===
                        activeSavedEmail.mailboxAddress.toLowerCase()
                    );
                    openForwardCompose({
                      fromLabel:
                        activeSavedEmail.fromName ||
                        activeSavedEmail.fromAddress ||
                        activeSavedEmail.mailboxAddress,
                      subject: activeSavedEmail.subject,
                      dateLabel: formatFullDateTime(activeSavedEmail.receivedAtIso),
                      bodyText: activeSavedEmail.textContent,
                      mailboxId: matchedMb?.docId,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Forward className="w-3.5 h-3.5" />
                  <span>Chuyển tiếp</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onDeleteSavedEmail(activeSavedEmail)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-lg transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa khỏi kho lưu</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#64748B]">
            <span>
              Hòm thư:{' '}
              <span className="font-mono text-[#1D4ED8]">{activeSavedEmail.mailboxAddress}</span>
              {activeSavedEmail.companyName && (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>{activeSavedEmail.companyName}</span>
                </>
              )}
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span>
                Lưu bởi {activeSavedEmail.savedByName} ({formatShortDate(activeSavedEmail.savedAtMs)})
              </span>
            </span>

            {activeSavedEmail.htmlContent && (
              <div className="inline-flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-lg">
                <button
                  type="button"
                  onClick={() => setReaderMode('html')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    readerMode === 'html'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  HTML an toàn
                </button>
                <button
                  type="button"
                  onClick={() => setReaderMode('text')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    readerMode === 'text'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  Văn bản thuần
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Saved Note Bar */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center gap-2 shrink-0">
          <span className="text-xs font-medium text-[#475569] shrink-0">Ghi chú lưu trữ:</span>
          <input
            type="text"
            value={editingNoteDraft}
            onChange={(e) => setEditingNoteDraft(e.target.value)}
            placeholder="Thêm ghi chú (ví dụ: Đã kê khai quý 3, đã giao khách...)"
            className="flex-1 min-w-[200px] px-2.5 py-1 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
          />
          {editingNoteDraft.trim() !== (activeSavedEmail.note || '').trim() && (
            <button
              type="button"
              disabled={savingNote}
              onClick={handleSaveArchivedNote}
              className="px-3 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap"
            >
              {savingNote ? 'Đang lưu...' : 'Lưu ghi chú'}
            </button>
          )}
        </div>

        {/* OTP & Links on Saved Email */}
        {(savedExtracted.otpCodes.length > 0 || savedExtracted.actionLinks.length > 0) && (
          <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-[#E2E8F0] flex flex-wrap items-center gap-2 shrink-0">
            {savedExtracted.otpCodes.map((code) => {
              const key = `saved-otp-${code}`;
              const isCopied = copiedKey === key;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleCopyText(code, key, `Đã sao chép mã ${code}`)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono tabular-nums font-semibold transition-colors ${
                    isCopied
                      ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#15803D]'
                      : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#1D4ED8] hover:bg-[#EFF6FF]'
                  }`}
                >
                  <span>{code}</span>
                  {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                </button>
              );
            })}
            {savedExtracted.actionLinks.map((lnk) => (
              <a
                key={lnk.url}
                href={lnk.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                <span>{lnk.label}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            ))}
          </div>
        )}

        {/* Attachment metadata recorded at save time */}
        {activeSavedEmail.attachmentNames.length > 0 && (
          <div className="px-4 sm:px-5 py-2.5 bg-white border-b border-[#E2E8F0] text-xs text-[#475569] shrink-0">
            <span className="font-semibold text-[#334155] mr-2">
              Tệp đính kèm gốc ({activeSavedEmail.attachmentNames.length}):
            </span>
            <span>{activeSavedEmail.attachmentNames.join(' · ')}</span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-white">
          {readerMode === 'html' && activeSavedEmail.htmlContent ? (
            <iframe
              title="Nội dung HTML email đã lưu"
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={buildSafeIframeSrcDoc(activeSavedEmail.htmlContent)}
              className="w-full h-full min-h-[380px] border-0 bg-white"
            />
          ) : (
            <div className="p-5 text-[13.5px] text-[#1E293B] whitespace-pre-wrap break-words leading-relaxed font-sans">
              {activeSavedEmail.textContent || 'Không có nội dung văn bản.'}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Action & Storage Utility Strip */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#475569]">
          <span className="font-semibold text-[#0F172A]">Mail ảo SMTP.dev</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {mailboxes.length} hòm thư chung
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            Kho Firebase: {formatBytes(storageStats.totalBytes)} / 1 GB ({storageStats.usedPctLabel}) · {savedEmails.length} thư đã lưu ({formatBytes(totalSavedBytes)})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={mailboxes.length === 0}
            onClick={() => openNewCompose(activeMailbox)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Soạn thư</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingMailbox(null);
              setConnectModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tạo / Kết nối hòm thư</span>
          </button>

          <button
            type="button"
            disabled={syncingAccounts}
            onClick={handleSyncFromSmtpDev}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingAccounts ? 'animate-spin' : ''}`} />
            <span>{syncingAccounts ? 'Đang đồng bộ...' : 'Đồng bộ SMTP.dev'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCleanupModalTab('stats');
              setCleanupModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Thống kê bộ nhớ</span>
          </button>

          {savedEmails.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setCleanupModalTab('cleanup');
                setCleanupModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-lg transition-colors whitespace-nowrap"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Dọn dẹp bộ nhớ</span>
            </button>
          )}

          {userRole === 'admin' && (
            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Cài đặt</span>
            </button>
          )}
        </div>
      </div>

      {/* 3-Column Professional Mail Workspace */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 lg:h-[calc(100vh-176px)] min-h-[620px]">
        {/* COLUMN 1: Shared Office Mailbox Directory */}
        <section
          aria-label="Danh bạ hòm thư chung"
          className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#E2E8F0] flex flex-col min-h-0 max-h-[300px] lg:max-h-none"
        >
          <div className="p-3 border-b border-[#E2E8F0] space-y-2 shrink-0 bg-[#F8FAFC]/60">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={mailboxSearch}
                onChange={(e) => setMailboxSearch(e.target.value)}
                placeholder="Tìm MST, tên công ty, mail..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#F1F5F9]">
            {filteredMailboxes.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <Mail className="w-7 h-7 text-[#CBD5E1] mx-auto" />
                <p className="text-xs font-medium text-[#334155]">
                  {mailboxes.length === 0
                    ? 'Chưa có hòm thư ảo nào'
                    : 'Không tìm thấy hòm thư phù hợp'}
                </p>
                {mailboxes.length === 0 && (
                  <p className="text-[11.5px] text-[#64748B]">
                    Bấm "Tạo / Kết nối hòm thư" hoặc "Đồng bộ SMTP.dev" ở phía trên.
                  </p>
                )}
              </div>
            ) : (
              filteredMailboxes.map((mb) => {
                const isSelected = mb.docId === selectedMailboxId;
                const savedCount = savedCountByAddress.get(mb.address.toLowerCase()) || 0;
                const copyId = `mb-${mb.docId}`;
                const isCopied = copiedKey === copyId;

                return (
                  <div
                    key={mb.docId}
                    onClick={() => setSelectedMailboxId(mb.docId)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedMailboxId(mb.docId);
                      }
                    }}
                    className={`px-3 py-2.5 cursor-pointer transition-colors group ${
                      isSelected ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div
                          className={`font-mono text-xs truncate ${
                            isSelected
                              ? 'font-semibold text-[#1D4ED8]'
                              : 'font-medium text-[#0F172A]'
                          }`}
                          title={mb.address}
                        >
                          {mb.address}
                        </div>
                        {mb.companyName && (
                          <div
                            className="text-[11.5px] text-[#475569] truncate mt-0.5"
                            title={mb.companyName}
                          >
                            {mb.companyName}
                          </div>
                        )}
                        <div className="text-[11px] text-[#94A3B8] flex items-center gap-1.5 mt-0.5">
                          {mb.pinned && (
                            <span className="text-[#D97706] font-medium">Đã ghim</span>
                          )}
                          {mb.pinned && savedCount > 0 && <span aria-hidden="true">·</span>}
                          {savedCount > 0 && (
                            <span className="font-mono tabular-nums text-[#16A34A]">
                              {savedCount} đã lưu
                            </span>
                          )}
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-0.5 shrink-0 opacity-85 group-hover:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText(mb.address, copyId, 'Đã sao chép địa chỉ email')
                          }
                          title="Chép địa chỉ email"
                          className="p-1 rounded text-[#64748B] hover:text-[#1D4ED8] hover:bg-white"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onTogglePinMailbox(mb, !mb.pinned)}
                          title={mb.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                          className={`p-1 rounded hover:bg-white ${
                            mb.pinned
                              ? 'text-[#D97706]'
                              : 'text-[#94A3B8] hover:text-[#475569]'
                          }`}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMailbox(mb);
                            setConnectModalOpen(true);
                          }}
                          title="Sửa tên công ty / ghi chú"
                          className="p-1 rounded text-[#94A3B8] hover:text-[#0F172A] hover:bg-white"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMailbox(mb)}
                          title="Xóa khỏi danh bạ dùng chung"
                          className="p-1 rounded text-[#94A3B8] hover:text-[#DC2626] hover:bg-white"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* COLUMN 2: Message List (7-Day Live Inbox OR Permanently Saved Archive) */}
        <section
          aria-label="Danh sách thư"
          className="lg:col-span-4 xl:col-span-3 border-b lg:border-b-0 lg:border-r border-[#E2E8F0] flex flex-col min-h-0 max-h-[380px] lg:max-h-none"
        >
          {/* Tabs + Search + Controls */}
          <div className="p-3 border-b border-[#E2E8F0] space-y-2.5 shrink-0 bg-[#F8FAFC]/60">
            {/* 3-Way Segmented Switch: Inbox (7-day), Sent, Saved Permanent */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#E2E8F0]/70 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('live');
                  setSelectedLiveMessageId(null);
                  setLiveMessageDetail(null);
                  setSelectionMode(false);
                  setSelectedSavedIds(new Set());
                }}
                className={`px-2 py-1.5 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'live'
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Đến ({liveMessages.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('sent');
                  setSelectedLiveMessageId(null);
                  setLiveMessageDetail(null);
                  setSelectionMode(false);
                  setSelectedSavedIds(new Set());
                }}
                className={`px-2 py-1.5 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'sent'
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Đã gửi ({sentMessages.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('saved')}
                className={`px-2 py-1.5 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === 'saved'
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Đã lưu ({savedEmails.length})
              </button>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={messageSearch}
                onChange={(e) => setMessageSearch(e.target.value)}
                placeholder="Tìm tiêu đề, người gửi, nội dung..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            {/* Contextual Controls */}
            {activeTab === 'live' ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-[#64748B] mr-0.5 whitespace-nowrap">
                    Tự tải:
                  </span>
                  {([0, 15, 30] as AutoRefreshInterval[]).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setAutoRefreshSec(sec)}
                      className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded transition-colors ${
                        autoRefreshSec === sec
                          ? 'bg-[#1D4ED8] text-white font-semibold'
                          : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {sec === 0 ? 'Tắt' : `${sec}s`}
                    </button>
                  ))}
                  {autoRefreshSec > 0 && countdownSec > 0 && (
                    <span className="text-[11px] font-mono tabular-nums text-[#1D4ED8] ml-1">
                      {countdownSec}s
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={loadingInbox || !activeMailbox}
                  onClick={() => loadInbox(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingInbox ? 'animate-spin' : ''}`} />
                  <span>Làm mới</span>
                </button>
              </div>
            ) : activeTab === 'sent' ? (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={!activeMailbox}
                  onClick={() => openNewCompose(activeMailbox)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="w-3 h-3" />
                  <span>Soạn thư mới</span>
                </button>

                <button
                  type="button"
                  disabled={loadingSent || !activeMailbox}
                  onClick={() => loadSent(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingSent ? 'animate-spin' : ''}`} />
                  <span>Làm mới</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSavedScope('current')}
                      className={`px-2 py-0.5 rounded transition-colors ${
                        savedScope === 'current'
                          ? 'bg-[#0F172A] text-white font-medium'
                          : 'bg-white text-[#475569] border border-[#E2E8F0]'
                      }`}
                    >
                      Hòm thư này
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavedScope('all')}
                      className={`px-2 py-0.5 rounded transition-colors ${
                        savedScope === 'all'
                          ? 'bg-[#0F172A] text-white font-medium'
                          : 'bg-white text-[#475569] border border-[#E2E8F0]'
                      }`}
                    >
                      Tất cả ({savedEmails.length})
                    </button>
                  </div>

                  {filteredSavedEmails.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectionMode((prev) => !prev);
                        setSelectedSavedIds(new Set());
                      }}
                      className={`text-[11.5px] font-medium px-2 py-0.5 rounded transition-colors ${
                        selectionMode
                          ? 'text-[#DC2626] bg-[#FEF2F2]'
                          : 'text-[#1D4ED8] hover:bg-[#EFF6FF]'
                      }`}
                    >
                      {selectionMode ? 'Xong' : 'Chọn xóa nhiều'}
                    </button>
                  )}
                </div>

                {selectionMode && filteredSavedEmails.length > 0 && (
                  <div className="p-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={toggleSelectAllFilteredSaved}
                      className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#7F1D1D]"
                    >
                      {allFilteredSavedSelected ? (
                        <CheckSquare className="w-3.5 h-3.5 text-[#DC2626]" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-[#991B1B]" />
                      )}
                      <span>Chọn tất cả ({filteredSavedEmails.length})</span>
                    </button>

                    <button
                      type="button"
                      disabled={selectedSavedItems.length === 0 || batchDeleting}
                      onClick={handleBatchDeleteSelected}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 rounded-md transition-colors font-mono tabular-nums whitespace-nowrap"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>
                        {batchDeleting
                          ? 'Đang xóa...'
                          : `Xóa ${selectedSavedItems.length} (${formatBytes(selectedSavedBytes)})`}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Scrollable Message Rows */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#E2E8F0]">
            {activeTab === 'live' ? (
              inboxError ? (
                <div className="p-5 text-center space-y-2.5">
                  <p className="text-xs text-[#B91C1C] leading-relaxed">{inboxError}</p>
                  <button
                    type="button"
                    onClick={() => loadInbox(false)}
                    className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] rounded-lg hover:bg-[#DBEAFE]"
                  >
                    Thử tải lại
                  </button>
                </div>
              ) : loadingInbox && liveMessages.length === 0 ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <div key={idx} className="p-3.5 space-y-2 animate-pulse">
                    <div className="flex justify-between">
                      <div className="h-3 bg-[#F1F5F9] rounded w-28" />
                      <div className="h-3 bg-[#F1F5F9] rounded w-10" />
                    </div>
                    <div className="h-3.5 bg-[#F1F5F9] rounded w-4/5" />
                    <div className="h-2.5 bg-[#F1F5F9] rounded w-3/5" />
                  </div>
                ))
              ) : filteredLiveMessages.length === 0 ? (
                <div className="p-8 text-center space-y-1.5">
                  <Inbox className="w-7 h-7 text-[#CBD5E1] mx-auto" />
                  <p className="text-xs font-medium text-[#334155]">
                    {liveMessages.length === 0
                      ? 'Hộp thư 7 ngày hiện đang trống'
                      : 'Không có thư phù hợp bộ lọc'}
                  </p>
                  <p className="text-[11.5px] text-[#64748B]">
                    {liveMessages.length === 0
                      ? 'Bật "Tự tải 15s" khi bạn đang chờ mã OTP gửi về.'
                      : 'Thử xóa từ khóa tìm kiếm để xem lại toàn bộ.'}
                  </p>
                </div>
              ) : (
                filteredLiveMessages.map((msg) => {
                  const isSelected = msg.id === selectedLiveMessageId;
                  const archivedDocId = activeMailbox
                    ? savedEmailToDocId(activeMailbox.address, msg.id)
                    : '';
                  const isAlreadySaved = Boolean(
                    archivedDocId && savedEmailIdSet.has(archivedDocId)
                  );

                  return (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => setSelectedLiveMessageId(msg.id)}
                      className={`w-full text-left px-3.5 py-3 transition-colors space-y-1 ${
                        isSelected ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0F172A] truncate">
                          {msg.fromName || msg.fromAddress || 'Không rõ'}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-[#64748B] shrink-0">
                          {formatShortDate(msg.dateIso)}
                        </span>
                      </div>

                      <div
                        className={`text-[12.5px] truncate ${
                          isSelected ? 'text-[#1D4ED8] font-semibold' : 'text-[#1E293B] font-medium'
                        }`}
                      >
                        {msg.subject}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#64748B]">
                        <span className="truncate">
                          {msg.intro || msg.text || 'Bấm để xem nội dung chi tiết'}
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {msg.hasAttachments && (
                            <Paperclip className="w-3 h-3 text-[#475569]" aria-label="Có tệp đính kèm" />
                          )}
                          {isAlreadySaved && (
                            <span className="text-[10.5px] font-medium text-[#16A34A]">
                              Đã lưu
                            </span>
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })
              )
            ) : activeTab === 'sent' ? (
              sentError ? (
                <div className="p-5 text-center space-y-2.5">
                  <p className="text-xs text-[#B91C1C] leading-relaxed">{sentError}</p>
                  <button
                    type="button"
                    onClick={() => loadSent(false)}
                    className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] rounded-lg hover:bg-[#DBEAFE]"
                  >
                    Thử tải lại
                  </button>
                </div>
              ) : loadingSent && sentMessages.length === 0 ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="p-3.5 space-y-2 animate-pulse">
                    <div className="flex justify-between">
                      <div className="h-3 bg-[#F1F5F9] rounded w-28" />
                      <div className="h-3 bg-[#F1F5F9] rounded w-10" />
                    </div>
                    <div className="h-3.5 bg-[#F1F5F9] rounded w-4/5" />
                    <div className="h-2.5 bg-[#F1F5F9] rounded w-3/5" />
                  </div>
                ))
              ) : filteredSentMessages.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <Send className="w-7 h-7 text-[#CBD5E1] mx-auto" />
                  <p className="text-xs font-medium text-[#334155]">
                    {sentMessages.length === 0
                      ? 'Chưa có thư nào được gửi đi'
                      : 'Không có thư đã gửi phù hợp bộ lọc'}
                  </p>
                  <p className="text-[11.5px] text-[#64748B]">
                    {sentMessages.length === 0
                      ? 'Bấm "Soạn thư" để gửi email đi từ địa chỉ mail ảo này.'
                      : 'Thử xóa từ khóa tìm kiếm để xem lại toàn bộ.'}
                  </p>
                </div>
              ) : (
                filteredSentMessages.map((msg) => {
                  const isSelected = msg.id === selectedLiveMessageId;
                  const recipientsText =
                    msg.toAddresses && msg.toAddresses.length > 0
                      ? `Đến: ${msg.toAddresses.join(', ')}`
                      : msg.fromAddress || 'Thư đã gửi';

                  return (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => setSelectedLiveMessageId(msg.id)}
                      className={`w-full text-left px-3.5 py-3 transition-colors space-y-1 ${
                        isSelected ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0F172A] truncate">
                          {recipientsText}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-[#64748B] shrink-0">
                          {formatShortDate(msg.dateIso)}
                        </span>
                      </div>

                      <div
                        className={`text-[12.5px] truncate ${
                          isSelected ? 'text-[#1D4ED8] font-semibold' : 'text-[#1E293B] font-medium'
                        }`}
                      >
                        {msg.subject}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#64748B]">
                        <span className="truncate">
                          {msg.intro || msg.text || 'Bấm để xem nội dung đã gửi'}
                        </span>
                        {msg.hasAttachments && (
                          <Paperclip className="w-3 h-3 text-[#475569] shrink-0" aria-label="Có tệp đính kèm" />
                        )}
                      </div>
                    </button>
                  );
                })
              )
            ) : filteredSavedEmails.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <Archive className="w-7 h-7 text-[#CBD5E1] mx-auto" />
                <p className="text-xs font-medium text-[#334155]">
                  {savedEmails.length === 0
                    ? 'Chưa có thư nào trong kho lưu trữ'
                    : 'Không có thư đã lưu thuộc bộ lọc này'}
                </p>
                <p className="text-[11.5px] text-[#64748B]">
                  Mở thư ở tab Hộp thư 7 ngày rồi bấm "Lưu vĩnh viễn" để giữ lại lâu dài.
                </p>
              </div>
            ) : (
              filteredSavedEmails.map((item) => {
                const isSelected = item.docId === selectedSavedEmailId;
                const isChecked = selectedSavedIds.has(item.docId);

                return (
                  <div
                    key={item.docId}
                    onClick={() => {
                      if (selectionMode) {
                        toggleSelectSavedId(item.docId);
                      } else {
                        setSelectedSavedEmailId(item.docId);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (selectionMode) toggleSelectSavedId(item.docId);
                        else setSelectedSavedEmailId(item.docId);
                      }
                    }}
                    className={`px-3.5 py-3 cursor-pointer transition-colors flex items-start gap-2.5 ${
                      isSelected && !selectionMode
                        ? 'bg-[#EFF6FF]'
                        : isChecked
                          ? 'bg-[#FEF2F2]/60'
                          : 'hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {selectionMode && (
                      <div className="pt-0.5 shrink-0">
                        {isChecked ? (
                          <CheckSquare className="w-4 h-4 text-[#DC2626]" />
                        ) : (
                          <Square className="w-4 h-4 text-[#94A3B8]" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0F172A] truncate">
                          {item.fromName || item.fromAddress || 'Không rõ'}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-[#64748B] shrink-0">
                          {formatShortDate(item.receivedAtIso || item.savedAtMs)}
                        </span>
                      </div>

                      <div
                        className={`text-[12.5px] truncate ${
                          isSelected && !selectionMode
                            ? 'text-[#1D4ED8] font-semibold'
                            : 'text-[#1E293B] font-medium'
                        }`}
                      >
                        {item.subject}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                        <span className="font-mono truncate">{item.mailboxAddress}</span>
                        <span className="font-mono tabular-nums shrink-0">
                          {formatBytes(item.sizeBytes)}
                        </span>
                      </div>

                      {item.note && (
                        <div className="text-[11px] text-[#475569] truncate">
                          Ghi chú: {item.note}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* COLUMN 3: Detail Mail Reader */}
        <section
          aria-label="Khung đọc thư chi tiết"
          className="lg:col-span-5 xl:col-span-6 flex flex-col min-h-0 bg-white"
        >
          {activeTab === 'saved' ? renderSavedReader() : renderLiveReader()}
        </section>
      </div>

      {/* Modals */}
      <ComposeEmailModal
        isOpen={composeOpen}
        mailboxes={sortedMailboxes}
        activeMailbox={activeMailbox}
        draft={composeDraft}
        hasBrevoKey={Boolean(brevoApiKey)}
        canOpenSettings={userRole === 'admin'}
        onOpenSettings={() => setSettingsModalOpen(true)}
        onClose={() => {
          setComposeOpen(false);
          setComposeDraft(null);
        }}
        onSend={handleSendEmail}
      />

      <SmtpSettingsModal
        isOpen={settingsModalOpen}
        initialSettings={smtpSettings}
        onClose={() => setSettingsModalOpen(false)}
        onSave={onSaveSmtpSettings}
      />

      <ConnectMailboxModal
        isOpen={connectModalOpen}
        editingMailbox={editingMailbox}
        availableDomains={availableDomains}
        defaultDomain={defaultDomain}
        defaultPassword={defaultPassword}
        companyDirectory={companyDirectory}
        onClose={() => {
          setConnectModalOpen(false);
          setEditingMailbox(null);
        }}
        onSubmitConnect={handleSubmitConnectMailbox}
      />

      <StorageCleanupModal
        isOpen={cleanupModalOpen}
        savedEmails={savedEmails}
        activeMailbox={activeMailbox}
        storageStats={storageStats}
        initialTab={cleanupModalTab}
        onClose={() => setCleanupModalOpen(false)}
        onConfirmCleanup={async (items, reason) => {
          const { deletedCount, freedBytes } = await onBatchDeleteSavedEmails(items, reason);
          if (selectedSavedEmailId && items.some((i) => i.docId === selectedSavedEmailId)) {
            setSelectedSavedEmailId(null);
          }
          onNotify(
            `Đã dọn sạch ${deletedCount} thư khỏi Firebase`,
            'success',
            `Giải phóng ${formatBytes(freedBytes)} bộ nhớ hệ thống.`
          );
        }}
      />
    </div>
  );
};
