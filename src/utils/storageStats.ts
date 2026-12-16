import {
  AccountingClient,
  AccountingDebt,
  AccountingTaxFiling,
  AllowedMember,
  AuditLogRecord,
  BankTransaction,
  JobRecord,
  SavedEmailRecord,
  SmtpDevSettings,
  SuspensionRecord,
  ViewKey,
  VirtualMailbox,
} from '../types';
import { estimateBytes } from './smtpDevApi';

// Firebase Firestore free tier (Spark / Enterprise free tier): 1 GiB stored data
export const FIRESTORE_FREE_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GiB

// Firestore stores document path + field metadata + single-field index entries (~32B doc header + ~30% index overhead)
const DOC_BASE_OVERHEAD_BYTES = 96;
const INDEX_OVERHEAD_MULTIPLIER = 1.25;

function estimateDocBytes(record: unknown, pathLen = 40): number {
  const payload = estimateBytes(JSON.stringify(record));
  return Math.round((payload + pathLen + DOC_BASE_OVERHEAD_BYTES) * INDEX_OVERHEAD_MULTIPLIER);
}

export interface CollectionStorageStat {
  key:
    | 'savedEmails'
    | 'jobs'
    | 'suspensions'
    | 'accounting'
    | 'auditLogs'
    | 'virtualMailboxes'
    | 'membersAndSettings';
  label: string;
  description: string;
  count: number;
  bytes: number;
  sharePct: number;
  color: string;
  targetView: ViewKey;
}

export interface MailboxStorageBreakdown {
  address: string;
  companyName: string;
  count: number;
  bytes: number;
  sharePct: number;
  emails: SavedEmailRecord[];
}

export interface FirebaseStorageSummary {
  totalBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  usedPct: number;
  usedPctLabel: string;
  totalDocs: number;
  status: 'healthy' | 'warning' | 'critical';
  collections: CollectionStorageStat[];
  savedEmailsBytes: number;
  topSavedMailboxes: MailboxStorageBreakdown[];
}

export interface StorageStatsInput {
  jobs: JobRecord[];
  suspensions: SuspensionRecord[];
  accountingClients?: AccountingClient[];
  accountingTaxFilings?: AccountingTaxFiling[];
  accountingDebts?: AccountingDebt[];
  bankTransactions?: BankTransaction[];
  savedEmails: SavedEmailRecord[];
  virtualMailboxes: VirtualMailbox[];
  auditLogs: AuditLogRecord[];
  members: AllowedMember[];
  smtpSettings: SmtpDevSettings | null;
}

export function computeFirebaseStorageStats(
  input: StorageStatsInput
): FirebaseStorageSummary {
  const savedEmailsBytes = input.savedEmails.reduce((sum, item) => {
    const rawSize =
      item.sizeBytes && item.sizeBytes > 0
        ? item.sizeBytes
        : estimateBytes(
            `${item.subject}${item.textContent}${item.htmlContent}${item.note}`
          );
    return sum + Math.round((rawSize + 180) * 1.15);
  }, 0);

  const jobsBytes = input.jobs.reduce(
    (sum, item) => sum + estimateDocBytes(item, 36),
    0
  );

  const suspensionsBytes = input.suspensions.reduce(
    (sum, item) => sum + estimateDocBytes(item, 42),
    0
  );

  const accClients = input.accountingClients || [];
  const accFilings = input.accountingTaxFilings || [];
  const accDebts = input.accountingDebts || [];
  const bankTxs = input.bankTransactions || [];
  const accountingCount = accClients.length + accFilings.length + accDebts.length + bankTxs.length;
  const accountingBytes =
    accClients.reduce((sum, item) => sum + estimateDocBytes(item, 46), 0) +
    accFilings.reduce((sum, item) => sum + estimateDocBytes(item, 52), 0) +
    accDebts.reduce((sum, item) => sum + estimateDocBytes(item, 48), 0) +
    bankTxs.reduce((sum, item) => sum + estimateDocBytes(item, 54), 0);

  const auditLogsBytes = input.auditLogs.reduce(
    (sum, item) => sum + estimateDocBytes(item, 36),
    0
  );

  const mailboxesBytes = input.virtualMailboxes.reduce(
    (sum, item) => sum + estimateDocBytes(item, 54),
    0
  );

  const membersBytes = input.members.reduce(
    (sum, item) => sum + estimateDocBytes(item, 48),
    0
  );
  const settingsBytes = input.smtpSettings
    ? estimateDocBytes(input.smtpSettings, 32)
    : 0;
  const membersAndSettingsBytes = membersBytes + settingsBytes;
  const membersAndSettingsCount = input.members.length + (input.smtpSettings ? 1 : 0);

  const rawCollections: Omit<CollectionStorageStat, 'sharePct'>[] = [
    {
      key: 'savedEmails',
      label: 'Kho thư lưu vĩnh viễn',
      description: 'Nội dung email giữ quá 7 ngày (có thể xóa dọn)',
      count: input.savedEmails.length,
      bytes: savedEmailsBytes,
      color: '#1D4ED8',
      targetView: 'mail',
    },
    {
      key: 'jobs',
      label: 'Hồ sơ công việc',
      description: 'Danh sách công việc & khách hàng đang theo dõi',
      count: input.jobs.length,
      bytes: jobsBytes,
      color: '#0284C7',
      targetView: 'jobs',
    },
    {
      key: 'accounting',
      label: 'Dịch vụ Kế toán',
      description: 'Khách hàng kế toán, tài khoản web, kê khai & công nợ',
      count: accountingCount,
      bytes: accountingBytes,
      color: '#0F766E',
      targetView: 'accounting_clients',
    },
    {
      key: 'suspensions',
      label: 'Công ty tạm ngưng',
      description: 'Danh sách doanh nghiệp tạm ngưng kinh doanh',
      count: input.suspensions.length,
      bytes: suspensionsBytes,
      color: '#D97706',
      targetView: 'suspensions',
    },
    {
      key: 'auditLogs',
      label: 'Lịch sử thao tác',
      description: 'Nhật ký thay đổi (tối đa 100 bản ghi gần nhất)',
      count: input.auditLogs.length,
      bytes: auditLogsBytes,
      color: '#64748B',
      targetView: 'audit',
    },
    {
      key: 'virtualMailboxes',
      label: 'Danh bạ Mail ảo',
      description: 'Danh sách hòm thư dùng chung văn phòng',
      count: input.virtualMailboxes.length,
      bytes: mailboxesBytes,
      color: '#16A34A',
      targetView: 'mail',
    },
    {
      key: 'membersAndSettings',
      label: 'Thành viên & Cài đặt',
      description: 'Tài khoản truy cập & cấu hình kết nối mail',
      count: membersAndSettingsCount,
      bytes: membersAndSettingsBytes,
      color: '#7C3AED',
      targetView: 'members',
    },
  ];

  const totalBytes = rawCollections.reduce((sum, c) => sum + c.bytes, 0);
  const totalDocs = rawCollections.reduce((sum, c) => sum + c.count, 0);
  const quotaBytes = FIRESTORE_FREE_QUOTA_BYTES;
  const remainingBytes = Math.max(0, quotaBytes - totalBytes);
  const usedPct = (totalBytes / quotaBytes) * 100;

  let usedPctLabel = '0%';
  if (totalBytes > 0) {
    if (usedPct < 0.01) usedPctLabel = '< 0,01%';
    else if (usedPct < 1) usedPctLabel = `${usedPct.toFixed(2).replace('.', ',')}%`;
    else usedPctLabel = `${usedPct.toFixed(1).replace('.', ',')}%`;
  }

  const status: FirebaseStorageSummary['status'] =
    usedPct >= 90 ? 'critical' : usedPct >= 70 ? 'warning' : 'healthy';

  const collections: CollectionStorageStat[] = rawCollections
    .map((c) => ({
      ...c,
      sharePct: totalBytes > 0 ? Math.round((c.bytes / totalBytes) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  // Group saved emails by mailbox address so admins see which mailbox consumes most Firebase space
  const mbMap = new Map<string, MailboxStorageBreakdown>();
  input.savedEmails.forEach((email) => {
    const key = email.mailboxAddress.toLowerCase();
    const emailBytes =
      email.sizeBytes && email.sizeBytes > 0
        ? Math.round((email.sizeBytes + 180) * 1.15)
        : estimateDocBytes(email, 60);
    const existing = mbMap.get(key);
    if (existing) {
      existing.count += 1;
      existing.bytes += emailBytes;
      existing.emails.push(email);
      if (!existing.companyName && email.companyName) {
        existing.companyName = email.companyName;
      }
    } else {
      mbMap.set(key, {
        address: email.mailboxAddress,
        companyName: email.companyName || '',
        count: 1,
        bytes: emailBytes,
        sharePct: 0,
        emails: [email],
      });
    }
  });

  const topSavedMailboxes = Array.from(mbMap.values())
    .map((m) => ({
      ...m,
      sharePct:
        savedEmailsBytes > 0 ? Math.round((m.bytes / savedEmailsBytes) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    totalBytes,
    quotaBytes,
    remainingBytes,
    usedPct,
    usedPctLabel,
    totalDocs,
    status,
    collections,
    savedEmailsBytes,
    topSavedMailboxes,
  };
}
