import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AccountingClient,
  AccountingClientStatus,
  AccountingDebt,
  AccountingDebtStatus,
  AccountingFilingCycle,
  AccountingTaxFiling,
  AccountingTaxItem,
  AccountingWebAccount,
  AccountingWebAccountGroup,
  AuditAction,
  AuditModule,
  JobProgress,
  JobRecord,
  MemberRole,
  SavedEmailRecord,
  SmtpMessageSummary,
  SuspensionRecord,
  TaxFilingPeriodType,
  TaxFilingStatus,
  TokenHolderType,
  VirtualMailbox,
} from '../types';
import {
  db,
  emailToMemberId,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { formatFee, getEffectiveProgress, isDebtProgress, parseFee } from './formatters';
import {
  estimateBytes,
  formatBytes,
  mailboxAddressToDocId,
  savedEmailToDocId,
} from './smtpDevApi';
import {
  accountingDebtDocId,
  clientMstToDocId,
  createWebAccountId,
  DebtImportMode,
  mergeWebAccountsList,
  normalizeMst,
  ParsedDebtCompanySummary,
  ParsedDebtItemDraft,
  ParsedExcelClientDraft,
  taxFilingDocId,
} from './accountingHelpers';

function clampStr(value: unknown, maxLen: number): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, maxLen);
}

function clampFee(value: unknown): number {
  const num = parseFee(value);
  if (num < 0) return 0;
  if (num > 1_000_000_000_000) return 1_000_000_000_000;
  return num;
}

function generateSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now()}_${rand}`;
}

function getActorInfo(user: User) {
  const email = (user.email || '').trim().toLowerCase().slice(0, 200);
  const name = (user.displayName || email.split('@')[0] || 'Nhân viên')
    .trim()
    .slice(0, 120);
  return {
    uid: user.uid.slice(0, 128),
    email,
    name,
  };
}

function sanitizeJobLinks(entry: JobRecord): Array<{ label: string; url: string }> {
  const result: Array<{ label: string; url: string }> = [];
  const seen = new Set<string>();

  if (Array.isArray(entry.links_hs)) {
    for (const item of entry.links_hs) {
      const url = clampStr(item?.url, 1000);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      result.push({
        label: clampStr(item?.label, 160),
        url,
      });
      if (result.length >= 10) break;
    }
  }

  const fallbackPrimary = clampStr(entry.link_hs, 1000);
  if (fallbackPrimary && !seen.has(fallbackPrimary) && result.length < 10) {
    result.unshift({ label: '', url: fallbackPrimary });
  }

  return result;
}

function sanitizeJobCore(entry: JobRecord) {
  const links = sanitizeJobLinks(entry);
  return {
    mst: clampStr(entry.mst, 40) || 'CHUA_CO_MST',
    ten_cty: clampStr(entry.ten_cty, 300) || 'Chưa đặt tên',
    ten_khach: clampStr(entry.ten_khach, 160),
    fone: clampStr(entry.fone, 50),
    nhan_vien: clampStr(entry.nhan_vien, 120),
    loai_hs: clampStr(entry.loai_hs, 160),
    phi: clampFee(entry.phi),
    ngay_nhan: clampStr(entry.ngay_nhan, 32),
    ngay_kt: clampStr(entry.ngay_kt, 32),
    noi_dung: clampStr(entry.noi_dung, 2000),
    link_hs: links[0]?.url || '',
    links_hs: links,
    ghi_chu: clampStr(entry.ghi_chu, 1000),
    tien_do: getEffectiveProgress(entry),
    da_thu: clampFee(entry.da_thu),
    ngay_thu: clampStr(entry.ngay_thu, 32),
    ghi_chu_no: clampStr(entry.ghi_chu_no, 500),
  };
}

function sanitizeSuspensionCore(entry: SuspensionRecord) {
  return {
    id: clampStr(entry.id, 60),
    box: clampStr(entry.box, 60),
    mst: clampStr(entry.mst, 40) || 'CHUA_CO_MST',
    ten_cty: clampStr(entry.ten_cty, 300) || 'Chưa đặt tên',
    khach: clampStr(entry.khach, 160),
    sdt: clampStr(entry.sdt, 50),
    ngay: clampStr(entry.ngay, 32),
    phi: clampFee(entry.phi),
    ghichu: clampStr(entry.ghichu, 1000),
    trangthai: clampStr(entry.trangthai, 160),
  };
}

export async function writeAuditLog(
  user: User,
  payload: {
    action: AuditAction;
    module: AuditModule;
    mst?: string;
    ten_cty?: string;
    summary: string;
  }
): Promise<void> {
  const actor = getActorInfo(user);
  const logId = generateSafeId('log');
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      action: payload.action,
      module: payload.module,
      mst: clampStr(payload.mst, 40),
      ten_cty: clampStr(payload.ten_cty, 300),
      summary: clampStr(payload.summary, 500) || 'Thao tác hệ thống',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- JOBS CRUD ---
export async function createJobDoc(user: User, entry: JobRecord): Promise<void> {
  const actor = getActorInfo(user);
  const core = sanitizeJobCore(entry);
  const docId = generateSafeId('job');
  const path = `jobs/${docId}`;
  try {
    await setDoc(doc(db, 'jobs', docId), {
      ...core,
      createdByUid: actor.uid,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await writeAuditLog(user, {
    action: 'create',
    module: 'jobs',
    mst: core.mst,
    ten_cty: core.ten_cty,
    summary: `Thêm hồ sơ công việc (${core.loai_hs || 'Chung'})`,
  });
}

export async function updateJobDoc(
  user: User,
  docId: string,
  entry: JobRecord
): Promise<void> {
  const actor = getActorInfo(user);
  const core = sanitizeJobCore(entry);
  const path = `jobs/${docId}`;
  try {
    await updateDoc(doc(db, 'jobs', docId), {
      ...core,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'jobs',
    mst: core.mst,
    ten_cty: core.ten_cty,
    summary: `Cập nhật thông tin hồ sơ (${core.loai_hs || 'Chung'})`,
  });
}

export async function updateJobProgressDoc(
  user: User,
  job: JobRecord,
  nextProgress: JobProgress
): Promise<void> {
  if (!job.docId) return;
  const actor = getActorInfo(user);
  const path = `jobs/${job.docId}`;
  try {
    await updateDoc(doc(db, 'jobs', job.docId), {
      tien_do: nextProgress,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'progress',
    module: 'jobs',
    mst: job.mst,
    ten_cty: job.ten_cty,
    summary: `Chuyển tiến độ sang "${nextProgress}"`,
  });
}

export async function recordJobPaymentDoc(
  user: User,
  job: JobRecord,
  input: {
    da_thu: number;
    ngay_thu: string;
    ghi_chu_no: string;
    nextProgress: JobProgress;
    addedAmount: number;
  }
): Promise<void> {
  if (!job.docId) return;
  const actor = getActorInfo(user);
  const path = `jobs/${job.docId}`;
  const cleanPaid = clampFee(input.da_thu);
  const cleanDate = clampStr(input.ngay_thu, 32);
  const cleanNote = clampStr(input.ghi_chu_no, 500);
  const totalFee = clampFee(job.phi);
  const remaining = Math.max(0, totalFee - cleanPaid);

  try {
    await updateDoc(doc(db, 'jobs', job.docId), {
      da_thu: cleanPaid,
      ngay_thu: cleanDate,
      ghi_chu_no: cleanNote,
      tien_do: input.nextProgress,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  let summary = '';
  if (!isDebtProgress(input.nextProgress)) {
    summary =
      input.addedAmount > 0
        ? `Thu đủ công nợ +${formatFee(input.addedAmount)} đ (tổng thu ${formatFee(cleanPaid)} đ) → ${input.nextProgress}`
        : `Tất toán công nợ (${formatFee(cleanPaid)} đ) → ${input.nextProgress}`;
  } else if (input.addedAmount > 0) {
    summary = `Thu một phần công nợ +${formatFee(input.addedAmount)} đ (đã thu ${formatFee(cleanPaid)} đ, còn nợ ${formatFee(remaining)} đ)`;
  } else {
    summary = cleanNote
      ? `Cập nhật ghi chú công nợ: ${cleanNote}`
      : 'Cập nhật thông tin theo dõi công nợ';
  }

  await writeAuditLog(user, {
    action: 'progress',
    module: 'jobs',
    mst: job.mst,
    ten_cty: job.ten_cty,
    summary,
  });
}

export async function deleteJobDoc(user: User, job: JobRecord): Promise<void> {
  if (!job.docId) return;
  const path = `jobs/${job.docId}`;
  try {
    await deleteDoc(doc(db, 'jobs', job.docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'jobs',
    mst: job.mst,
    ten_cty: job.ten_cty,
    summary: `Xóa hồ sơ công việc (${job.loai_hs || 'Chung'})`,
  });
}

export async function importJobsToFirestore(
  user: User,
  imported: JobRecord[],
  mode: 'append' | 'overwrite',
  existingJobs: JobRecord[],
  filename: string
): Promise<void> {
  const actor = getActorInfo(user);
  const CHUNK_SIZE = 400;

  try {
    if (mode === 'overwrite' && existingJobs.length > 0) {
      for (let i = 0; i < existingJobs.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        existingJobs.slice(i, i + CHUNK_SIZE).forEach((item) => {
          if (item.docId) {
            batch.delete(doc(db, 'jobs', item.docId));
          }
        });
        await batch.commit();
      }
    }

    for (let i = 0; i < imported.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      imported.slice(i, i + CHUNK_SIZE).forEach((raw) => {
        const core = sanitizeJobCore(raw);
        const docId = generateSafeId('job');
        batch.set(doc(db, 'jobs', docId), {
          ...core,
          createdByUid: actor.uid,
          updatedByUid: actor.uid,
          updatedByEmail: actor.email,
          updatedByName: actor.name,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'jobs');
  }

  await writeAuditLog(user, {
    action: 'import',
    module: 'jobs',
    mst: '',
    ten_cty: filename,
    summary: `Import ${mode === 'overwrite' ? 'ghi đè' : 'cộng dồn'} ${imported.length} hồ sơ công việc từ tệp ${filename}`,
  });
}

// --- SUSPENSIONS CRUD ---
export async function createSuspensionDoc(
  user: User,
  entry: SuspensionRecord
): Promise<void> {
  const actor = getActorInfo(user);
  const core = sanitizeSuspensionCore(entry);
  const docId = generateSafeId('susp');
  const path = `suspensions/${docId}`;
  try {
    await setDoc(doc(db, 'suspensions', docId), {
      ...core,
      createdByUid: actor.uid,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await writeAuditLog(user, {
    action: 'create',
    module: 'suspensions',
    mst: core.mst,
    ten_cty: core.ten_cty,
    summary: `Thêm công ty tạm ngưng (${core.trangthai || 'Chưa rõ trạng thái'})`,
  });
}

export async function updateSuspensionDoc(
  user: User,
  docId: string,
  entry: SuspensionRecord
): Promise<void> {
  const actor = getActorInfo(user);
  const core = sanitizeSuspensionCore(entry);
  const path = `suspensions/${docId}`;
  try {
    await updateDoc(doc(db, 'suspensions', docId), {
      ...core,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'suspensions',
    mst: core.mst,
    ten_cty: core.ten_cty,
    summary: `Cập nhật công ty tạm ngưng (${core.trangthai || 'Chưa rõ trạng thái'})`,
  });
}

export async function deleteSuspensionDoc(
  user: User,
  item: SuspensionRecord
): Promise<void> {
  if (!item.docId) return;
  const path = `suspensions/${item.docId}`;
  try {
    await deleteDoc(doc(db, 'suspensions', item.docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'suspensions',
    mst: item.mst,
    ten_cty: item.ten_cty,
    summary: `Xóa công ty tạm ngưng khỏi danh sách`,
  });
}

export async function importSuspensionsToFirestore(
  user: User,
  imported: SuspensionRecord[],
  mode: 'append' | 'overwrite',
  existingItems: SuspensionRecord[],
  filename: string
): Promise<void> {
  const actor = getActorInfo(user);
  const CHUNK_SIZE = 400;

  try {
    if (mode === 'overwrite' && existingItems.length > 0) {
      for (let i = 0; i < existingItems.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        existingItems.slice(i, i + CHUNK_SIZE).forEach((item) => {
          if (item.docId) {
            batch.delete(doc(db, 'suspensions', item.docId));
          }
        });
        await batch.commit();
      }
    }

    for (let i = 0; i < imported.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      imported.slice(i, i + CHUNK_SIZE).forEach((raw) => {
        const core = sanitizeSuspensionCore(raw);
        const docId = generateSafeId('susp');
        batch.set(doc(db, 'suspensions', docId), {
          ...core,
          createdByUid: actor.uid,
          updatedByUid: actor.uid,
          updatedByEmail: actor.email,
          updatedByName: actor.name,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'suspensions');
  }

  await writeAuditLog(user, {
    action: 'import',
    module: 'suspensions',
    mst: '',
    ten_cty: filename,
    summary: `Import ${mode === 'overwrite' ? 'ghi đè' : 'cộng dồn'} ${imported.length} công ty tạm ngưng từ tệp ${filename}`,
  });
}

// --- ALLOWED MEMBERS (ADMIN ONLY) ---
export async function addAllowedMemberDoc(
  user: User,
  email: string,
  displayName: string,
  role: MemberRole
): Promise<void> {
  const actor = getActorInfo(user);
  const cleanEmail = email.trim().toLowerCase().slice(0, 200);
  const cleanName = displayName.trim().slice(0, 120);
  const memberId = emailToMemberId(cleanEmail);
  const path = `allowedMembers/${memberId}`;

  try {
    await setDoc(doc(db, 'allowedMembers', memberId), {
      email: cleanEmail,
      displayName: cleanName || cleanEmail.split('@')[0],
      role,
      addedByUid: actor.uid,
      addedByEmail: actor.email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await writeAuditLog(user, {
    action: 'member_add',
    module: 'members',
    mst: '',
    ten_cty: cleanEmail,
    summary: `Cấp quyền ${role === 'admin' ? 'Quản trị viên' : 'Nhân viên'} cho ${cleanName || cleanEmail}`,
  });
}

export async function updateAllowedMemberDoc(
  user: User,
  memberId: string,
  email: string,
  displayName: string,
  role: MemberRole
): Promise<void> {
  const path = `allowedMembers/${memberId}`;
  try {
    await updateDoc(doc(db, 'allowedMembers', memberId), {
      displayName: displayName.trim().slice(0, 120),
      role,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'members',
    mst: '',
    ten_cty: email,
    summary: `Cập nhật quyền thành ${role === 'admin' ? 'Quản trị viên' : 'Nhân viên'} cho ${email}`,
  });
}

export async function removeAllowedMemberDoc(
  user: User,
  memberId: string,
  email: string
): Promise<void> {
  const path = `allowedMembers/${memberId}`;
  try {
    await deleteDoc(doc(db, 'allowedMembers', memberId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog(user, {
    action: 'member_remove',
    module: 'members',
    mst: '',
    ten_cty: email,
    summary: `Thu hồi quyền truy cập của ${email}`,
  });
}

// --- VIRTUAL MAIL: SMTP.DEV SETTINGS (ADMIN WRITE / OFFICE MEMBER READ) ---
export async function saveSmtpDevSettingsDoc(
  user: User,
  settings: {
    apiKey: string;
    brevoApiKey?: string;
    brevoProxyUrl?: string;
    defaultDomain: string;
    defaultPassword: string;
  }
): Promise<void> {
  const actor = getActorInfo(user);
  const path = 'appSettings/smtpDev';
  const cleanApiKey = clampStr(settings.apiKey, 256);
  const cleanBrevoKey = clampStr(settings.brevoApiKey || '', 256);
  const cleanBrevoProxyUrl = clampStr(settings.brevoProxyUrl || '', 300).replace(/\/+$/, '');
  const cleanDomain = clampStr(settings.defaultDomain, 120).toLowerCase() || 'dulieu.io.vn';
  const cleanPassword = clampStr(settings.defaultPassword, 120) || 'Misa1601*';

  try {
    await setDoc(doc(db, 'appSettings', 'smtpDev'), {
      apiKey: cleanApiKey,
      brevoApiKey: cleanBrevoKey,
      brevoProxyUrl: cleanBrevoProxyUrl,
      defaultDomain: cleanDomain,
      defaultPassword: cleanPassword,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'mail',
    mst: '',
    ten_cty: cleanDomain,
    summary: cleanBrevoKey
      ? `Cập nhật kết nối SMTP.dev & Brevo gửi mail thật (tên miền: ${cleanDomain})`
      : `Cập nhật cấu hình kết nối SMTP.dev (tên miền mặc định: ${cleanDomain})`,
  });
}

// --- VIRTUAL MAIL: SHARED OFFICE MAILBOXES ---
export async function upsertVirtualMailboxDoc(
  user: User,
  input: {
    address: string;
    accountId: string;
    inboxId: string;
    companyName?: string;
    note?: string;
    pinned?: boolean;
  },
  existing?: VirtualMailbox | null
): Promise<string> {
  const actor = getActorInfo(user);
  const cleanAddress = clampStr(input.address, 200).toLowerCase();
  const [rawPrefix = cleanAddress, rawDomain = 'dulieu.io.vn'] = cleanAddress.split('@');
  const docId = existing?.docId || mailboxAddressToDocId(cleanAddress);
  const path = `virtualMailboxes/${docId}`;

  const cleanCompany = clampStr(input.companyName ?? existing?.companyName ?? '', 300);
  const cleanNote = clampStr(input.note ?? existing?.note ?? '', 500);
  const cleanPinned = typeof input.pinned === 'boolean' ? input.pinned : Boolean(existing?.pinned);

  try {
    if (existing) {
      await updateDoc(doc(db, 'virtualMailboxes', docId), {
        accountId: clampStr(input.accountId, 128),
        inboxId: clampStr(input.inboxId, 128),
        companyName: cleanCompany,
        note: cleanNote,
        pinned: cleanPinned,
        updatedByUid: actor.uid,
        updatedByEmail: actor.email,
        updatedByName: actor.name,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'virtualMailboxes', docId), {
        address: cleanAddress,
        prefix: clampStr(rawPrefix, 120) || 'mail',
        domain: clampStr(rawDomain, 120) || 'dulieu.io.vn',
        accountId: clampStr(input.accountId, 128),
        inboxId: clampStr(input.inboxId, 128),
        companyName: cleanCompany,
        note: cleanNote,
        pinned: cleanPinned,
        createdByUid: actor.uid,
        updatedByUid: actor.uid,
        updatedByEmail: actor.email,
        updatedByName: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      existing ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }

  await writeAuditLog(user, {
    action: existing ? 'update' : 'create',
    module: 'mail',
    mst: clampStr(rawPrefix, 40),
    ten_cty: cleanCompany || cleanAddress,
    summary: existing
      ? `Cập nhật thông tin hòm thư ảo ${cleanAddress}`
      : `Kết nối hòm thư ảo dùng chung ${cleanAddress}`,
  });

  return docId;
}

export async function toggleVirtualMailboxPinDoc(
  user: User,
  mailbox: VirtualMailbox,
  nextPinned: boolean
): Promise<void> {
  const actor = getActorInfo(user);
  const path = `virtualMailboxes/${mailbox.docId}`;
  try {
    await updateDoc(doc(db, 'virtualMailboxes', mailbox.docId), {
      pinned: nextPinned,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVirtualMailboxDoc(
  user: User,
  mailbox: VirtualMailbox
): Promise<void> {
  const path = `virtualMailboxes/${mailbox.docId}`;
  try {
    await deleteDoc(doc(db, 'virtualMailboxes', mailbox.docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'mail',
    mst: clampStr(mailbox.prefix, 40),
    ten_cty: mailbox.companyName || mailbox.address,
    summary: `Xóa hòm thư ${mailbox.address} khỏi danh bạ dùng chung`,
  });
}

export async function syncVirtualMailboxesBatch(
  user: User,
  items: Array<{
    address: string;
    accountId: string;
    inboxId: string;
    companyName: string;
  }>
): Promise<number> {
  if (items.length === 0) return 0;
  const actor = getActorInfo(user);
  const CHUNK_SIZE = 350;

  try {
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      items.slice(i, i + CHUNK_SIZE).forEach((item) => {
        const cleanAddress = clampStr(item.address, 200).toLowerCase();
        const [rawPrefix = cleanAddress, rawDomain = 'dulieu.io.vn'] =
          cleanAddress.split('@');
        const docId = mailboxAddressToDocId(cleanAddress);
        batch.set(doc(db, 'virtualMailboxes', docId), {
          address: cleanAddress,
          prefix: clampStr(rawPrefix, 120) || 'mail',
          domain: clampStr(rawDomain, 120) || 'dulieu.io.vn',
          accountId: clampStr(item.accountId, 128),
          inboxId: clampStr(item.inboxId, 128),
          companyName: clampStr(item.companyName, 300),
          note: '',
          pinned: false,
          createdByUid: actor.uid,
          updatedByUid: actor.uid,
          updatedByEmail: actor.email,
          updatedByName: actor.name,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'virtualMailboxes');
  }

  await writeAuditLog(user, {
    action: 'import',
    module: 'mail',
    mst: '',
    ten_cty: 'SMTP.dev',
    summary: `Đồng bộ thêm ${items.length} hòm thư từ SMTP.dev vào danh bạ chung`,
  });

  return items.length;
}

// --- VIRTUAL MAIL: PERMANENTLY SAVED EMAILS + STORAGE CLEANUP ---
export async function saveEmailArchiveDoc(
  user: User,
  input: {
    mailbox: VirtualMailbox;
    message: SmtpMessageSummary;
    otpCodes: string[];
    note?: string;
  }
): Promise<{ docId: string; sizeBytes: number }> {
  const actor = getActorInfo(user);
  const docId = savedEmailToDocId(input.mailbox.address, input.message.id);
  const path = `savedEmails/${docId}`;

  const cleanText = (input.message.text || input.message.intro || '').slice(0, 50000);
  const cleanHtml = (input.message.html || '').slice(0, 150000);
  const cleanOtpCodes = input.otpCodes
    .map((c) => clampStr(c, 32))
    .filter(Boolean)
    .slice(0, 10);
  const cleanAttachmentNames = input.message.attachments
    .map((att) =>
      clampStr(
        `${att.filename}${att.size > 0 ? ` (${formatBytes(att.size)})` : ''}`,
        250
      )
    )
    .filter(Boolean)
    .slice(0, 20);
  const cleanNote = clampStr(input.note || '', 500);
  const cleanSubject = clampStr(input.message.subject || '(Không có tiêu đề)', 500);

  const estimatedBytes = Math.min(
    300000,
    estimateBytes(cleanText) +
      estimateBytes(cleanHtml) +
      estimateBytes(cleanSubject) +
      estimateBytes(cleanNote) +
      estimateBytes(cleanAttachmentNames.join(' ')) +
      512
  );

  try {
    await setDoc(doc(db, 'savedEmails', docId), {
      smtpMessageId: clampStr(input.message.id, 128) || 'msg',
      mailboxAddress: clampStr(input.mailbox.address, 200).toLowerCase(),
      mst: clampStr(input.mailbox.prefix, 40),
      companyName: clampStr(input.mailbox.companyName, 300),
      fromName: clampStr(input.message.fromName, 200),
      fromAddress: clampStr(input.message.fromAddress, 200),
      subject: cleanSubject,
      receivedAtIso: clampStr(input.message.dateIso, 64),
      textContent: cleanText,
      htmlContent: cleanHtml,
      otpCodes: cleanOtpCodes,
      attachmentNames: cleanAttachmentNames,
      note: cleanNote,
      sizeBytes: estimatedBytes,
      savedByUid: actor.uid,
      savedByEmail: actor.email,
      savedByName: actor.name,
      savedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await writeAuditLog(user, {
    action: 'create',
    module: 'mail',
    mst: clampStr(input.mailbox.prefix, 40),
    ten_cty: input.mailbox.companyName || input.mailbox.address,
    summary: `Lưu vĩnh viễn thư "${cleanSubject.slice(0, 120)}" (${formatBytes(estimatedBytes)})`,
  });

  return { docId, sizeBytes: estimatedBytes };
}

export async function updateSavedEmailNoteDoc(
  user: User,
  savedEmail: SavedEmailRecord,
  nextNote: string
): Promise<void> {
  const path = `savedEmails/${savedEmail.docId}`;
  const cleanNote = clampStr(nextNote, 500);
  const nextSize = Math.min(
    300000,
    Math.max(
      512,
      savedEmail.sizeBytes - estimateBytes(savedEmail.note) + estimateBytes(cleanNote)
    )
  );
  try {
    await updateDoc(doc(db, 'savedEmails', savedEmail.docId), {
      note: cleanNote,
      sizeBytes: nextSize,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSavedEmailDoc(
  user: User,
  savedEmail: SavedEmailRecord
): Promise<void> {
  const path = `savedEmails/${savedEmail.docId}`;
  try {
    await deleteDoc(doc(db, 'savedEmails', savedEmail.docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'mail',
    mst: clampStr(savedEmail.mst, 40),
    ten_cty: savedEmail.companyName || savedEmail.mailboxAddress,
    summary: `Xóa thư đã lưu "${savedEmail.subject.slice(0, 120)}" (giải phóng ${formatBytes(savedEmail.sizeBytes)})`,
  });
}

export async function deleteSavedEmailsBatch(
  user: User,
  emails: SavedEmailRecord[],
  reasonLabel: string
): Promise<{ deletedCount: number; freedBytes: number }> {
  if (emails.length === 0) return { deletedCount: 0, freedBytes: 0 };
  const CHUNK_SIZE = 400;
  const freedBytes = emails.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);

  try {
    for (let i = 0; i < emails.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      emails.slice(i, i + CHUNK_SIZE).forEach((item) => {
        batch.delete(doc(db, 'savedEmails', item.docId));
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'savedEmails');
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'mail',
    mst: '',
    ten_cty: 'Kho thư đã lưu',
    summary: `${reasonLabel}: đã xóa ${emails.length} thư (giải phóng ${formatBytes(freedBytes)})`,
  });

  return { deletedCount: emails.length, freedBytes };
}

export async function logSentEmailAudit(
  user: User,
  input: {
    mailbox: VirtualMailbox;
    to: string[];
    subject: string;
    attachmentCount: number;
  }
): Promise<void> {
  const recipientPreview = input.to.slice(0, 3).join(', ');
  const extra = input.to.length > 3 ? ` (+${input.to.length - 3})` : '';
  const attInfo =
    input.attachmentCount > 0 ? ` · ${input.attachmentCount} tệp đính kèm` : '';
  await writeAuditLog(user, {
    action: 'create',
    module: 'mail',
    mst: clampStr(input.mailbox.prefix, 40),
    ten_cty: input.mailbox.companyName || input.mailbox.address,
    summary: `Gửi email từ ${input.mailbox.address} đến ${recipientPreview}${extra} — "${clampStr(input.subject, 120)}"${attInfo}`,
  });
}

// =========================================================================
// ACCOUNTING SERVICES CHANNEL (Clients, Token, Web Portals, Tax, Debts)
// =========================================================================
const VALID_WEB_GROUPS: AccountingWebAccountGroup[] = [
  'Thuế điện tử',
  'Hóa đơn điện tử',
  'BHXH',
  'Ngân hàng',
  'Chữ ký số / Token',
  'Khác',
];

const VALID_CLIENT_STATUSES: AccountingClientStatus[] = [
  'Đang phục vụ',
  'Tạm dừng',
  'Ngừng dịch vụ',
];

const VALID_TAX_STATUSES: TaxFilingStatus[] = [
  'chua_lam',
  'dang_lam',
  'cho_ky',
  'da_nop',
  'khong_phat_sinh',
];

function sanitizeWebAccounts(list: unknown): AccountingWebAccount[] {
  if (!Array.isArray(list)) return [];
  const result: AccountingWebAccount[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<AccountingWebAccount>;
    const nhom: AccountingWebAccountGroup = VALID_WEB_GROUPS.includes(
      item.nhom as AccountingWebAccountGroup
    )
      ? (item.nhom as AccountingWebAccountGroup)
      : 'Khác';
    result.push({
      id: clampStr(item.id, 64) || createWebAccountId(),
      nhom,
      ten_trang: clampStr(item.ten_trang, 160),
      url: clampStr(item.url, 500),
      ten_dang_nhap: clampStr(item.ten_dang_nhap, 160),
      mat_khau: clampStr(item.mat_khau, 200),
      ma_pin: clampStr(item.ma_pin, 64),
      ghi_chu: clampStr(item.ghi_chu, 500),
    });
    if (result.length >= 20) break;
  }
  return result;
}

function sanitizeCustomTaxTypes(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of list) {
    const clean = clampStr(raw, 80);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    result.push(clean);
    if (result.length >= 10) break;
  }
  return result;
}

function sanitizeAccountingClientCore(entry: AccountingClient) {
  const trangThai: AccountingClientStatus = VALID_CLIENT_STATUSES.includes(entry.trang_thai)
    ? entry.trang_thai
    : 'Đang phục vụ';
  const kyKeKhai: AccountingFilingCycle = entry.ky_ke_khai === 'Tháng' ? 'Tháng' : 'Quý';
  const chuKyPhi: AccountingFilingCycle = entry.chu_ky_phi === 'Tháng' ? 'Tháng' : 'Quý';
  const tokenHolder = clampStr(entry.token_noi_giu, 120);

  return {
    mst: clampStr(entry.mst, 40) || 'CHUA_CO_MST',
    ten_cty: clampStr(entry.ten_cty, 300) || 'Chưa đặt tên',
    ten_khach: clampStr(entry.ten_khach, 160),
    sdt: clampStr(entry.sdt, 50),
    email: clampStr(entry.email, 200),
    dia_chi: clampStr(entry.dia_chi, 300),
    nhan_vien: clampStr(entry.nhan_vien, 120),
    trang_thai: trangThai,
    ngay_bat_dau: clampStr(entry.ngay_bat_dau, 32),
    ky_ke_khai: kyKeKhai,
    chu_ky_phi: chuKyPhi,
    phi_dich_vu: clampFee(entry.phi_dich_vu),
    custom_tax_types: sanitizeCustomTaxTypes(entry.custom_tax_types),
    ghi_chu: clampStr(entry.ghi_chu, 1000),
    drive_link: clampStr(entry.drive_link, 1000),
    token_code: clampStr(entry.token_code, 60),
    token_nha_cung_cap: clampStr(entry.token_nha_cung_cap, 120),
    token_serial: clampStr(entry.token_serial, 120),
    token_pin: clampStr(entry.token_pin, 64),
    token_ngay_cap: clampStr(entry.token_ngay_cap, 32),
    token_ngay_het_han: clampStr(entry.token_ngay_het_han, 32),
    token_noi_giu: tokenHolder,
    token_ghi_chu: clampStr(entry.token_ghi_chu, 500),
    web_accounts: sanitizeWebAccounts(entry.web_accounts),
  };
}

export async function createAccountingClientDoc(
  user: User,
  entry: AccountingClient,
  existingClients: AccountingClient[]
): Promise<string> {
  const actor = getActorInfo(user);
  const core = sanitizeAccountingClientCore(entry);
  const nm = normalizeMst(core.mst);
  const duplicate = existingClients.find((c) => normalizeMst(c.mst) === nm);
  const docId = duplicate ? generateSafeId('acc') : clientMstToDocId(core.mst);
  const path = `accountingClients/${docId}`;

  try {
    await setDoc(doc(db, 'accountingClients', docId), {
      ...core,
      createdByUid: actor.uid,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await writeAuditLog(user, {
    action: 'create',
    module: 'accounting',
    mst: core.mst,
    ten_cty: core.ten_cty,
    summary: `Thêm khách hàng kế toán (kỳ ${core.ky_ke_khai}, phí ${formatFee(core.phi_dich_vu)} đ, ${core.web_accounts.length} TK web)`,
  });

  return docId;
}

export async function updateAccountingClientDoc(
  user: User,
  docId: string,
  entry: AccountingClient
): Promise<void> {
  const actor = getActorInfo(user);
  const core = sanitizeAccountingClientCore(entry);
  const path = `accountingClients/${docId}`;

  try {
    await updateDoc(doc(db, 'accountingClients', docId), {
      ...core,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'accounting',
    mst: core.mst,
    ten_cty: core.ten_cty,
    summary: `Cập nhật hồ sơ khách hàng kế toán (${core.web_accounts.length} TK web${core.token_ngay_het_han ? `, hạn Token ${core.token_ngay_het_han}` : ''})`,
  });
}

export async function quickRenewClientTokenDoc(
  user: User,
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
): Promise<void> {
  if (!client.docId) return;
  const actor = getActorInfo(user);
  const path = `accountingClients/${client.docId}`;
  const cleanCode = clampStr(input.token_code, 60);
  const cleanHolder = clampStr(input.token_noi_giu, 120);
  const cleanExpiry = clampStr(input.token_ngay_het_han, 32);

  try {
    await updateDoc(doc(db, 'accountingClients', client.docId), {
      token_code: cleanCode,
      token_nha_cung_cap: clampStr(input.token_nha_cung_cap, 120),
      token_serial: clampStr(input.token_serial, 120),
      token_pin: clampStr(input.token_pin, 64),
      token_ngay_cap: clampStr(input.token_ngay_cap, 32),
      token_ngay_het_han: cleanExpiry,
      token_noi_giu: cleanHolder,
      token_ghi_chu: clampStr(input.token_ghi_chu, 500),
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'accounting',
    mst: client.mst,
    ten_cty: client.ten_cty,
    summary: `Cập nhật / gia hạn Chữ ký số (Token${cleanCode ? ` #${cleanCode}` : ''}) đến ${cleanExpiry || 'chưa rõ'}`,
  });
}

export async function quickUpdateClientTokenDeviceDoc(
  user: User,
  client: AccountingClient,
  patch: {
    token_code?: string;
    token_noi_giu?: string;
  }
): Promise<void> {
  if (!client.docId) return;
  const actor = getActorInfo(user);
  const path = `accountingClients/${client.docId}`;
  const updatePayload: Record<string, unknown> = {
    updatedByUid: actor.uid,
    updatedByEmail: actor.email,
    updatedByName: actor.name,
    updatedAt: serverTimestamp(),
  };

  const summaryParts: string[] = [];
  if (patch.token_code !== undefined) {
    const cleanCode = clampStr(patch.token_code, 60);
    updatePayload.token_code = cleanCode;
    summaryParts.push(`Mã Token: ${cleanCode || '(trống)'}`);
  }
  if (patch.token_noi_giu !== undefined) {
    const cleanHolder = clampStr(patch.token_noi_giu, 120);
    updatePayload.token_noi_giu = cleanHolder;
    summaryParts.push(`Nơi cất: ${cleanHolder || '(trống)'}`);
  }

  if (summaryParts.length === 0) return;

  try {
    await updateDoc(doc(db, 'accountingClients', client.docId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'accounting',
    mst: client.mst,
    ten_cty: client.ten_cty,
    summary: `Cập nhật nhanh thiết bị Token (${summaryParts.join(' · ')})`,
  });
}

export async function quickUpdateClientDriveLinkDoc(
  user: User,
  client: AccountingClient,
  driveLink: string
): Promise<void> {
  if (!client.docId) return;
  const actor = getActorInfo(user);
  const path = `accountingClients/${client.docId}`;
  const cleanLink = clampStr(driveLink, 1000);

  try {
    await updateDoc(doc(db, 'accountingClients', client.docId), {
      drive_link: cleanLink,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'accounting',
    mst: client.mst,
    ten_cty: client.ten_cty,
    summary: cleanLink
      ? 'Gắn link Google Drive lưu trữ dữ liệu kế toán'
      : 'Gỡ link Google Drive lưu trữ dữ liệu kế toán',
  });
}

export async function deleteAccountingClientDoc(
  user: User,
  client: AccountingClient
): Promise<void> {
  if (!client.docId) return;
  const path = `accountingClients/${client.docId}`;
  try {
    await deleteDoc(doc(db, 'accountingClients', client.docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'accounting',
    mst: client.mst,
    ten_cty: client.ten_cty,
    summary: 'Xóa khách hàng khỏi danh bạ Dịch vụ Kế toán',
  });
}

export async function importAccountingClientsFromExcel(
  user: User,
  drafts: ParsedExcelClientDraft[],
  existingClients: AccountingClient[],
  webMergeMode: 'merge' | 'replace',
  filename: string
): Promise<{ created: number; updated: number }> {
  if (drafts.length === 0) return { created: 0, updated: 0 };
  const actor = getActorInfo(user);
  const existingByMst = new Map<string, AccountingClient>();
  existingClients.forEach((c) => {
    const nm = normalizeMst(c.mst);
    if (nm) existingByMst.set(nm, c);
  });

  let created = 0;
  let updated = 0;
  const CHUNK_SIZE = 200;
  const seenNewDocIds = new Set<string>();

  try {
    for (let i = 0; i < drafts.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      drafts.slice(i, i + CHUNK_SIZE).forEach((draft) => {
        const existing = existingByMst.get(draft.normalizedMst);
        const mergedAccounts = existing
          ? mergeWebAccountsList(
              existing.web_accounts || [],
              draft.web_accounts || [],
              webMergeMode
            )
          : sanitizeWebAccounts(draft.web_accounts);

        const core = sanitizeAccountingClientCore({
          mst: draft.mst || existing?.mst || '',
          ten_cty: draft.ten_cty || existing?.ten_cty || '',
          ten_khach: draft.ten_khach || existing?.ten_khach || '',
          sdt: draft.sdt || existing?.sdt || '',
          email: draft.email || existing?.email || '',
          dia_chi: draft.dia_chi || existing?.dia_chi || '',
          nhan_vien: draft.nhan_vien || existing?.nhan_vien || '',
          trang_thai: draft.trang_thai || existing?.trang_thai || 'Đang phục vụ',
          ngay_bat_dau: draft.ngay_bat_dau || existing?.ngay_bat_dau || '',
          ky_ke_khai: draft.ky_ke_khai || existing?.ky_ke_khai || 'Quý',
          chu_ky_phi: draft.chu_ky_phi || existing?.chu_ky_phi || 'Quý',
          phi_dich_vu:
            draft.phi_dich_vu > 0 ? draft.phi_dich_vu : existing?.phi_dich_vu || 0,
          custom_tax_types: existing?.custom_tax_types || [],
          ghi_chu: draft.ghi_chu || existing?.ghi_chu || '',
          drive_link: draft.drive_link || existing?.drive_link || '',
          token_code: draft.token_code || existing?.token_code || '',
          token_nha_cung_cap:
            draft.token_nha_cung_cap || existing?.token_nha_cung_cap || '',
          token_serial: draft.token_serial || existing?.token_serial || '',
          token_pin: draft.token_pin || existing?.token_pin || '',
          token_ngay_cap: draft.token_ngay_cap || existing?.token_ngay_cap || '',
          token_ngay_het_han:
            draft.token_ngay_het_han || existing?.token_ngay_het_han || '',
          token_noi_giu:
            draft.token_noi_giu || (existing ? existing.token_noi_giu || '' : 'Văn phòng giữ'),
          token_ghi_chu: draft.token_ghi_chu || existing?.token_ghi_chu || '',
          web_accounts: mergedAccounts,
        });

        if (existing?.docId) {
          batch.update(doc(db, 'accountingClients', existing.docId), {
            ...core,
            updatedByUid: actor.uid,
            updatedByEmail: actor.email,
            updatedByName: actor.name,
            updatedAt: serverTimestamp(),
          });
          updated += 1;
        } else {
          const docId = clientMstToDocId(core.mst);
          if (seenNewDocIds.has(docId)) return;
          seenNewDocIds.add(docId);
          batch.set(doc(db, 'accountingClients', docId), {
            ...core,
            createdByUid: actor.uid,
            updatedByUid: actor.uid,
            updatedByEmail: actor.email,
            updatedByName: actor.name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          created += 1;
        }
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'accountingClients');
  }

  await writeAuditLog(user, {
    action: 'import',
    module: 'accounting',
    mst: '',
    ten_cty: filename,
    summary: `Nhập Excel khách hàng kế toán từ "${filename}": thêm mới ${created} DN, cập nhật ${updated} DN`,
  });

  return { created, updated };
}

// --- ACCOUNTING TAX FILINGS ---
function sanitizeTaxItems(items: AccountingTaxItem[]): AccountingTaxItem[] {
  const result: AccountingTaxItem[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const code = clampStr(it.code, 60);
    const label = clampStr(it.label, 120);
    if (!code || !label || seen.has(code)) continue;
    seen.add(code);
    const status: TaxFilingStatus = VALID_TAX_STATUSES.includes(it.status)
      ? it.status
      : 'chua_lam';
    result.push({
      code,
      label,
      status,
      ngay_nop: clampStr(it.ngay_nop, 32),
      so_tien_thue: clampFee(it.so_tien_thue),
      ghi_chu: clampStr(it.ghi_chu, 500),
    });
    if (result.length >= 20) break;
  }
  return result;
}

export async function upsertAccountingTaxFilingDoc(
  user: User,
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
): Promise<string> {
  if (!payload.client.docId) return '';
  const actor = getActorInfo(user);
  const docId =
    existingFiling?.docId || taxFilingDocId(payload.client.docId, payload.periodKey);
  const path = `accountingTaxFilings/${docId}`;
  const cleanItems = sanitizeTaxItems(payload.items);

  try {
    if (existingFiling?.docId) {
      await updateDoc(doc(db, 'accountingTaxFilings', docId), {
        mst: clampStr(payload.client.mst, 40) || 'CHUA_CO_MST',
        ten_cty: clampStr(payload.client.ten_cty, 300) || 'Chưa đặt tên',
        nhan_vien: clampStr(payload.client.nhan_vien, 120),
        items: cleanItems,
        updatedByUid: actor.uid,
        updatedByEmail: actor.email,
        updatedByName: actor.name,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'accountingTaxFilings', docId), {
        clientId: payload.client.docId,
        mst: clampStr(payload.client.mst, 40) || 'CHUA_CO_MST',
        ten_cty: clampStr(payload.client.ten_cty, 300) || 'Chưa đặt tên',
        periodType: payload.periodType,
        periodKey: clampStr(payload.periodKey, 32),
        year: Math.min(2100, Math.max(2000, Math.round(payload.year))),
        periodNumber: Math.min(12, Math.max(0, Math.round(payload.periodNumber))),
        nhan_vien: clampStr(payload.client.nhan_vien, 120),
        items: cleanItems,
        createdByUid: actor.uid,
        updatedByUid: actor.uid,
        updatedByEmail: actor.email,
        updatedByName: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      existingFiling ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }

  if (payload.auditSummary) {
    await writeAuditLog(user, {
      action: 'progress',
      module: 'accounting',
      mst: payload.client.mst,
      ten_cty: payload.client.ten_cty,
      summary: payload.auditSummary,
    });
  }

  return docId;
}

// --- ACCOUNTING PERIODIC DEBTS ---
function computeDebtStatus(tongPhi: number, daThu: number): AccountingDebtStatus {
  if (daThu > tongPhi) return 'Ứng trước';
  if (tongPhi <= 0 || daThu === tongPhi) return 'Đã thu đủ';
  if (daThu > 0) return 'Thu một phần';
  return 'Chưa thu';
}

export async function generateAccountingDebtsBatch(
  user: User,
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
): Promise<number> {
  if (entries.length === 0) return 0;
  const actor = getActorInfo(user);
  // Firestore security rules limit exists()/get() calls to 20 per writeBatch.
  // Each accountingDebts create checks exists(/accountingClients/$(clientId)),
  // so cap each batch to 10 docs to stay safely below the 20-call limit.
  const CHUNK_SIZE = 10;

  try {
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      entries.slice(i, i + CHUNK_SIZE).forEach((item) => {
        if (!item.client.docId) return;
        const docId = accountingDebtDocId(item.client.docId, item.periodKey);
        const phiDinhKy = clampFee(item.phi_dinh_ky);
        const phiPhatSinh = clampFee(item.phi_phat_sinh || 0);
        const tongPhi = clampFee(phiDinhKy + phiPhatSinh);
        batch.set(doc(db, 'accountingDebts', docId), {
          clientId: item.client.docId,
          mst: clampStr(item.client.mst, 40) || 'CHUA_CO_MST',
          ten_cty: clampStr(item.client.ten_cty, 300) || 'Chưa đặt tên',
          ten_khach: clampStr(item.client.ten_khach, 160),
          sdt: clampStr(item.client.sdt, 50),
          nhan_vien: clampStr(item.client.nhan_vien, 120),
          periodType: item.periodType,
          periodKey: clampStr(item.periodKey, 32),
          periodLabel: clampStr(item.periodLabel, 80),
          han_thu: clampStr(item.han_thu, 32),
          phi_dinh_ky: phiDinhKy,
          phi_phat_sinh: phiPhatSinh,
          tong_phi: tongPhi,
          da_thu: 0,
          ngay_thu: '',
          trang_thai: computeDebtStatus(tongPhi, 0),
          ghi_chu: clampStr(item.ghi_chu || '', 500),
          createdByUid: actor.uid,
          updatedByUid: actor.uid,
          updatedByEmail: actor.email,
          updatedByName: actor.name,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'accountingDebts');
  }

  await writeAuditLog(user, {
    action: 'create',
    module: 'accounting',
    mst: '',
    ten_cty: periodLabel,
    summary: `Khởi tạo sổ công nợ kế toán kỳ ${periodLabel} cho ${entries.length} doanh nghiệp`,
  });

  return entries.length;
}

export async function saveAccountingDebtDoc(
  user: User,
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
): Promise<string> {
  if (!payload.client.docId) return '';
  const actor = getActorInfo(user);
  const phiDinhKy = clampFee(payload.phi_dinh_ky);
  const phiPhatSinh = clampFee(payload.phi_phat_sinh);
  const tongPhi = clampFee(phiDinhKy + phiPhatSinh);
  const daThu = clampFee(payload.da_thu);
  const trangThai = computeDebtStatus(tongPhi, daThu);
  const cleanInvoiceLink = clampStr(payload.invoice_link, 1000);

  const docId =
    existingDebt?.docId || accountingDebtDocId(payload.client.docId, payload.periodKey);
  const path = `accountingDebts/${docId}`;

  try {
    if (existingDebt?.docId) {
      await updateDoc(doc(db, 'accountingDebts', docId), {
        mst: clampStr(payload.client.mst, 40) || 'CHUA_CO_MST',
        ten_cty: clampStr(payload.client.ten_cty, 300) || 'Chưa đặt tên',
        ten_khach: clampStr(payload.client.ten_khach, 160),
        sdt: clampStr(payload.client.sdt, 50),
        nhan_vien: clampStr(payload.client.nhan_vien, 120),
        periodLabel: clampStr(payload.periodLabel, 80),
        han_thu: clampStr(payload.han_thu, 32),
        phi_dinh_ky: phiDinhKy,
        phi_phat_sinh: phiPhatSinh,
        tong_phi: tongPhi,
        da_thu: daThu,
        ngay_thu: clampStr(payload.ngay_thu, 32),
        trang_thai: trangThai,
        ghi_chu: clampStr(payload.ghi_chu, 500),
        invoice_link: cleanInvoiceLink,
        updatedByUid: actor.uid,
        updatedByEmail: actor.email,
        updatedByName: actor.name,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'accountingDebts', docId), {
        clientId: payload.client.docId,
        mst: clampStr(payload.client.mst, 40) || 'CHUA_CO_MST',
        ten_cty: clampStr(payload.client.ten_cty, 300) || 'Chưa đặt tên',
        ten_khach: clampStr(payload.client.ten_khach, 160),
        sdt: clampStr(payload.client.sdt, 50),
        nhan_vien: clampStr(payload.client.nhan_vien, 120),
        periodType: payload.periodType,
        periodKey: clampStr(payload.periodKey, 32),
        periodLabel: clampStr(payload.periodLabel, 80),
        han_thu: clampStr(payload.han_thu, 32),
        phi_dinh_ky: phiDinhKy,
        phi_phat_sinh: phiPhatSinh,
        tong_phi: tongPhi,
        da_thu: daThu,
        ngay_thu: clampStr(payload.ngay_thu, 32),
        trang_thai: trangThai,
        ghi_chu: clampStr(payload.ghi_chu, 500),
        invoice_link: cleanInvoiceLink,
        createdByUid: actor.uid,
        updatedByUid: actor.uid,
        updatedByEmail: actor.email,
        updatedByName: actor.name,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      existingDebt ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }

  const advanceAmt = Math.max(0, daThu - tongPhi);
  await writeAuditLog(user, {
    action: existingDebt ? 'update' : 'create',
    module: 'accounting',
    mst: payload.client.mst,
    ten_cty: payload.client.ten_cty,
    summary:
      advanceAmt > 0
        ? existingDebt
          ? `Cập nhật ứng trước kế toán ${payload.periodLabel} (khách ứng trước ${formatFee(advanceAmt)} đ)`
          : `Ghi nhận khách ứng trước phí dịch vụ ${payload.periodLabel} (${formatFee(advanceAmt)} đ)`
        : existingDebt
        ? `Cập nhật công nợ kế toán ${payload.periodLabel} (tổng ${formatFee(tongPhi)} đ)`
        : `Tạo khoản công nợ kế toán ${payload.periodLabel} (${formatFee(tongPhi)} đ)`,
  });

  return docId;
}

export async function recordAccountingDebtPaymentDoc(
  user: User,
  debt: AccountingDebt,
  input: {
    da_thu: number;
    ngay_thu: string;
    ghi_chu: string;
    addedAmount: number;
    invoice_link?: string;
  }
): Promise<void> {
  if (!debt.docId) return;
  const actor = getActorInfo(user);
  const path = `accountingDebts/${debt.docId}`;
  const tongPhi = clampFee(debt.tong_phi);
  const cleanPaid = clampFee(input.da_thu);
  const nextStatus = computeDebtStatus(tongPhi, cleanPaid);
  const remaining = tongPhi - cleanPaid;

  const updateData: Record<string, unknown> = {
    da_thu: cleanPaid,
    ngay_thu: clampStr(input.ngay_thu, 32),
    trang_thai: nextStatus,
    ghi_chu: clampStr(input.ghi_chu, 500),
    updatedByUid: actor.uid,
    updatedByEmail: actor.email,
    updatedByName: actor.name,
    updatedAt: serverTimestamp(),
  };
  if (input.invoice_link !== undefined) {
    updateData.invoice_link = clampStr(input.invoice_link, 1000);
  }

  try {
    await updateDoc(doc(db, 'accountingDebts', debt.docId), updateData);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const summary =
    remaining < 0
      ? `Thu tiền & ghi nhận ứng trước ${debt.periodLabel} (+${formatFee(input.addedAmount)} đ, dư ứng trước ${formatFee(Math.abs(remaining))} đ)`
      : nextStatus === 'Đã thu đủ'
      ? `Thu đủ công nợ kế toán ${debt.periodLabel} (+${formatFee(input.addedAmount)} đ, tổng ${formatFee(cleanPaid)} đ)`
      : input.addedAmount > 0
      ? `Thu một phần công nợ kế toán ${debt.periodLabel} +${formatFee(input.addedAmount)} đ (còn nợ ${formatFee(remaining)} đ)`
      : `Cập nhật ghi chú công nợ kế toán ${debt.periodLabel}`;

  await writeAuditLog(user, {
    action: 'progress',
    module: 'accounting',
    mst: debt.mst,
    ten_cty: debt.ten_cty,
    summary,
  });
}

export async function quickUpdateAccountingDebtInvoiceLinkDoc(
  user: User,
  debt: AccountingDebt,
  invoiceLink: string
): Promise<void> {
  if (!debt.docId) return;
  const actor = getActorInfo(user);
  const path = `accountingDebts/${debt.docId}`;
  const cleanLink = clampStr(invoiceLink, 1000);

  try {
    await updateDoc(doc(db, 'accountingDebts', debt.docId), {
      invoice_link: cleanLink,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email,
      updatedByName: actor.name,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await writeAuditLog(user, {
    action: 'update',
    module: 'accounting',
    mst: debt.mst,
    ten_cty: debt.ten_cty,
    summary: cleanLink
      ? `Gắn link bản chụp hóa đơn Google Drive (${debt.periodLabel})`
      : `Gỡ link bản chụp hóa đơn (${debt.periodLabel})`,
  });
}

export async function deleteAccountingDebtDoc(
  user: User,
  debt: AccountingDebt
): Promise<void> {
  if (!debt.docId) return;
  const path = `accountingDebts/${debt.docId}`;
  try {
    await deleteDoc(doc(db, 'accountingDebts', debt.docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'accounting',
    mst: debt.mst,
    ten_cty: debt.ten_cty,
    summary: `Xóa khoản công nợ kế toán ${debt.periodLabel}`,
  });
}

export async function deleteAccountingClientsBatch(
  user: User,
  clientsToDelete: AccountingClient[],
  options?: {
    relatedDebts?: AccountingDebt[];
    relatedTaxFilings?: AccountingTaxFiling[];
  }
): Promise<{
  deletedClients: number;
  deletedDebts: number;
  deletedFilings: number;
}> {
  const validClients = clientsToDelete.filter((c) => Boolean(c.docId));
  if (validClients.length === 0) {
    return { deletedClients: 0, deletedDebts: 0, deletedFilings: 0 };
  }

  const clientIds = new Set(validClients.map((c) => c.docId!));
  const debtsToDelete = (options?.relatedDebts || []).filter(
    (d) => Boolean(d.docId) && clientIds.has(d.clientId)
  );
  const filingsToDelete = (options?.relatedTaxFilings || []).filter(
    (f) => Boolean(f.docId) && clientIds.has(f.clientId)
  );

  const CHUNK_SIZE = 300;

  try {
    // Delete linked accountingDebts first
    for (let i = 0; i < debtsToDelete.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      debtsToDelete.slice(i, i + CHUNK_SIZE).forEach((d) => {
        batch.delete(doc(db, 'accountingDebts', d.docId!));
      });
      await batch.commit();
    }

    // Delete linked accountingTaxFilings
    for (let i = 0; i < filingsToDelete.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      filingsToDelete.slice(i, i + CHUNK_SIZE).forEach((f) => {
        batch.delete(doc(db, 'accountingTaxFilings', f.docId!));
      });
      await batch.commit();
    }

    // Delete accountingClients
    for (let i = 0; i < validClients.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      validClients.slice(i, i + CHUNK_SIZE).forEach((c) => {
        batch.delete(doc(db, 'accountingClients', c.docId!));
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'accountingClients');
  }

  const extraParts = [
    debtsToDelete.length > 0 ? `${debtsToDelete.length} khoản công nợ` : '',
    filingsToDelete.length > 0 ? `${filingsToDelete.length} kỳ kê khai` : '',
  ].filter(Boolean);

  await writeAuditLog(user, {
    action: 'delete',
    module: 'accounting',
    mst: '',
    ten_cty: `Xóa hàng loạt (${validClients.length} DN)`,
    summary: `Xóa hàng loạt ${validClients.length} khách hàng kế toán${
      extraParts.length > 0 ? ` kèm ${extraParts.join(' và ')}` : ''
    }`,
  });

  return {
    deletedClients: validClients.length,
    deletedDebts: debtsToDelete.length,
    deletedFilings: filingsToDelete.length,
  };
}

export async function deleteAccountingDebtsBatch(
  user: User,
  debtsToDelete: AccountingDebt[],
  reasonLabel?: string
): Promise<number> {
  const validDebts = debtsToDelete.filter((d) => Boolean(d.docId));
  if (validDebts.length === 0) return 0;
  const CHUNK_SIZE = 300;

  try {
    for (let i = 0; i < validDebts.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      validDebts.slice(i, i + CHUNK_SIZE).forEach((d) => {
        batch.delete(doc(db, 'accountingDebts', d.docId!));
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'accountingDebts');
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'accounting',
    mst: '',
    ten_cty: `Xóa hàng loạt (${validDebts.length} khoản)`,
    summary: `${reasonLabel || 'Xóa hàng loạt công nợ kế toán'}: đã xóa ${validDebts.length} khoản`,
  });

  return validDebts.length;
}

export async function deleteJobsBatch(
  user: User,
  jobsToDelete: JobRecord[]
): Promise<number> {
  const validJobs = jobsToDelete.filter((j) => Boolean(j.docId));
  if (validJobs.length === 0) return 0;
  const CHUNK_SIZE = 300;

  try {
    for (let i = 0; i < validJobs.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      validJobs.slice(i, i + CHUNK_SIZE).forEach((j) => {
        batch.delete(doc(db, 'jobs', j.docId!));
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'jobs');
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'jobs',
    mst: '',
    ten_cty: `Xóa hàng loạt (${validJobs.length} hồ sơ)`,
    summary: `Xóa hàng loạt ${validJobs.length} hồ sơ công việc & khách hàng`,
  });

  return validJobs.length;
}

export async function deleteSuspensionsBatch(
  user: User,
  itemsToDelete: SuspensionRecord[]
): Promise<number> {
  const validItems = itemsToDelete.filter((s) => Boolean(s.docId));
  if (validItems.length === 0) return 0;
  const CHUNK_SIZE = 300;

  try {
    for (let i = 0; i < validItems.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      validItems.slice(i, i + CHUNK_SIZE).forEach((s) => {
        batch.delete(doc(db, 'suspensions', s.docId!));
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'suspensions');
  }

  await writeAuditLog(user, {
    action: 'delete',
    module: 'suspensions',
    mst: '',
    ten_cty: `Xóa hàng loạt (${validItems.length} DN)`,
    summary: `Xóa hàng loạt ${validItems.length} hồ sơ công ty tạm ngưng`,
  });

  return validItems.length;
}

export interface ImportAccountingDebtsResult {
  createdClients: number;
  createdDebts: number;
  updatedDebts: number;
  settledDebts: number;
  totalRemaining: number;
  totalAdvance: number;
}

export async function importAccountingDebtsFromExcel(
  user: User,
  params: {
    selectedCompanies: ParsedDebtCompanySummary[];
    allExcelCompanies: ParsedDebtCompanySummary[];
    importMode: DebtImportMode;
    consolidatedLabel?: string;
    autoCreateMissingClients: boolean;
    settlePaidImportedDebts: boolean;
    existingClients: AccountingClient[];
    existingDebts: AccountingDebt[];
    filename: string;
    onProgress?: (label: string) => void;
  }
): Promise<ImportAccountingDebtsResult> {
  const actor = getActorInfo(user);
  const CLIENT_CHUNK_SIZE = 200;
  // Firestore Security Rules allow max 20 get()/exists() calls per writeBatch.
  // Each accountingDebts create calls exists(/accountingClients/$(clientId)).
  // Keep distinct clientIds per batch <= 10 (plus <= 2 allowedMembers lookups = 12 <= 20).
  const MAX_DISTINCT_CREATE_CLIENTS_PER_BATCH = 10;
  const MAX_DEBT_OPS_PER_BATCH = 100;

  const clientByNormMst = new Map<string, AccountingClient>();
  params.existingClients.forEach((c) => {
    const nm = normalizeMst(c.mst);
    if (nm && c.docId) clientByNormMst.set(nm, c);
  });

  const existingDebtByDocId = new Map<string, AccountingDebt>();
  params.existingDebts.forEach((d) => {
    if (d.docId) existingDebtByDocId.set(d.docId, d);
  });

  // Step 1: Identify & batch-create missing accountingClients FIRST so Firestore
  // exists(/accountingClients/$(clientId)) rule passes atomically on Step 2.
  const clientsToCreate: Array<{ docId: string; company: ParsedDebtCompanySummary }> = [];
  const plannedClientDocIds = new Set<string>();
  const resolvedClientIdByMst = new Map<string, string>();
  const resolvedMetaByMst = new Map<
    string,
    { mst: string; ten_cty: string; ten_khach: string; sdt: string; nhan_vien: string }
  >();

  for (const company of params.selectedCompanies) {
    const existing = clientByNormMst.get(company.normalizedMst);
    if (existing?.docId) {
      resolvedClientIdByMst.set(company.normalizedMst, existing.docId);
      resolvedMetaByMst.set(company.normalizedMst, {
        mst: existing.mst || company.mst,
        ten_cty: existing.ten_cty || company.ten_cty,
        ten_khach: existing.ten_khach || company.ten_khach,
        sdt: existing.sdt || company.sdt,
        nhan_vien: existing.nhan_vien || company.nhan_vien,
      });
    } else if (params.autoCreateMissingClients && company.netBalance !== 0) {
      const newClientId = clientMstToDocId(company.mst);
      if (!plannedClientDocIds.has(newClientId)) {
        plannedClientDocIds.add(newClientId);
        clientsToCreate.push({ docId: newClientId, company });
      }
      resolvedClientIdByMst.set(company.normalizedMst, newClientId);
      resolvedMetaByMst.set(company.normalizedMst, {
        mst: company.mst,
        ten_cty: company.ten_cty,
        ten_khach: company.ten_khach,
        sdt: company.sdt,
        nhan_vien: company.nhan_vien,
      });
    }
  }

  let createdClients = 0;
  if (clientsToCreate.length > 0) {
    const totalClientBatches = Math.ceil(clientsToCreate.length / CLIENT_CHUNK_SIZE);
    try {
      for (let i = 0; i < clientsToCreate.length; i += CLIENT_CHUNK_SIZE) {
        const batchNum = Math.floor(i / CLIENT_CHUNK_SIZE) + 1;
        params.onProgress?.(
          `Đang tạo khách hàng kế toán (${batchNum}/${totalClientBatches})...`
        );
        const batch = writeBatch(db);
        clientsToCreate.slice(i, i + CLIENT_CHUNK_SIZE).forEach(({ docId, company }) => {
          const core = sanitizeAccountingClientCore({
            mst: company.mst,
            ten_cty: company.ten_cty,
            ten_khach: company.ten_khach,
            sdt: company.sdt,
            email: '',
            dia_chi: '',
            nhan_vien: company.nhan_vien,
            trang_thai: 'Đang phục vụ',
            ngay_bat_dau: '',
            ky_ke_khai: 'Quý',
            chu_ky_phi: 'Quý',
            phi_dich_vu: 0,
            custom_tax_types: [],
            ghi_chu: `Tự động tạo từ file công nợ Excel (${params.filename})`,
            token_code: '',
            token_nha_cung_cap: '',
            token_serial: '',
            token_pin: '',
            token_ngay_cap: '',
            token_ngay_het_han: '',
            token_noi_giu: 'Văn phòng giữ',
            token_ghi_chu: '',
            web_accounts: [],
          });
          batch.set(doc(db, 'accountingClients', docId), {
            ...core,
            createdByUid: actor.uid,
            updatedByUid: actor.uid,
            updatedByEmail: actor.email,
            updatedByName: actor.name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          createdClients += 1;
        });
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'accountingClients');
    }
  }

  // Step 2: Build deduplicated debt upserts (create or update)
  type DebtWriteOp =
    | { type: 'create'; docId: string; clientId: string; payload: Record<string, unknown> }
    | { type: 'update'; docId: string; clientId: string; payload: Record<string, unknown> };

  const debtOpsMap = new Map<string, DebtWriteOp>();
  const activeUpsertedDocIds = new Set<string>();
  let createdDebts = 0;
  let updatedDebts = 0;
  let settledDebts = 0;
  let totalRemaining = 0;
  let totalAdvance = 0;

  const customLabel = clampStr(params.consolidatedLabel || '', 80);

  for (const company of params.selectedCompanies) {
    const clientId = resolvedClientIdByMst.get(company.normalizedMst);
    const meta = resolvedMetaByMst.get(company.normalizedMst);
    if (!clientId || !meta) continue;

    let itemsToImport: ParsedDebtItemDraft[] = [];
    if (params.importMode === 'consolidated') {
      if (company.consolidatedItem) {
        itemsToImport = [
          {
            ...company.consolidatedItem,
            periodLabel:
              company.netBalance < 0
                ? company.consolidatedItem.periodLabel
                : customLabel || company.consolidatedItem.periodLabel,
          },
        ];
      }
    } else if (params.importMode === 'summary_rows') {
      itemsToImport = company.summaryItems.filter((it) => it.con_no !== 0);
    } else {
      itemsToImport = company.fifoUnpaidItems;
    }

    for (const item of itemsToImport) {
      const cleanPeriodKey = clampStr(item.periodKey, 32) || 'CONG_NO_HIEN_CO';
      const docId = accountingDebtDocId(clientId, cleanPeriodKey);
      if (debtOpsMap.has(docId)) continue;

      const phiDinhKy = clampFee(item.phi_dinh_ky);
      const phiPhatSinh = clampFee(item.phi_phat_sinh);
      const tongPhi = clampFee(phiDinhKy + phiPhatSinh);
      const daThu = clampFee(item.da_thu);
      const trangThai = computeDebtStatus(tongPhi, daThu);
      const remaining = tongPhi - daThu;

      if (remaining > 0) {
        totalRemaining += remaining;
      } else if (remaining < 0) {
        totalAdvance += Math.abs(remaining);
      }
      activeUpsertedDocIds.add(docId);

      const existingDebt = existingDebtByDocId.get(docId);
      if (existingDebt) {
        debtOpsMap.set(docId, {
          type: 'update',
          docId,
          clientId,
          payload: {
            mst: clampStr(meta.mst, 40) || 'CHUA_CO_MST',
            ten_cty: clampStr(meta.ten_cty, 300) || 'Chưa đặt tên',
            ten_khach: clampStr(meta.ten_khach, 160),
            sdt: clampStr(meta.sdt, 50),
            nhan_vien: clampStr(meta.nhan_vien, 120),
            periodLabel: clampStr(item.periodLabel, 80) || 'Công nợ hiện có',
            han_thu: clampStr(item.han_thu, 32),
            phi_dinh_ky: phiDinhKy,
            phi_phat_sinh: phiPhatSinh,
            tong_phi: tongPhi,
            da_thu: daThu,
            ngay_thu: clampStr(item.ngay_thu, 32),
            trang_thai: trangThai,
            ghi_chu: clampStr(item.ghi_chu, 500),
            updatedByUid: actor.uid,
            updatedByEmail: actor.email,
            updatedByName: actor.name,
            updatedAt: serverTimestamp(),
          },
        });
        updatedDebts += 1;
      } else {
        debtOpsMap.set(docId, {
          type: 'create',
          docId,
          clientId,
          payload: {
            clientId,
            mst: clampStr(meta.mst, 40) || 'CHUA_CO_MST',
            ten_cty: clampStr(meta.ten_cty, 300) || 'Chưa đặt tên',
            ten_khach: clampStr(meta.ten_khach, 160),
            sdt: clampStr(meta.sdt, 50),
            nhan_vien: clampStr(meta.nhan_vien, 120),
            periodType: item.periodType === 'month' ? 'month' : 'quarter',
            periodKey: cleanPeriodKey,
            periodLabel: clampStr(item.periodLabel, 80) || 'Công nợ hiện có',
            han_thu: clampStr(item.han_thu, 32),
            phi_dinh_ky: phiDinhKy,
            phi_phat_sinh: phiPhatSinh,
            tong_phi: tongPhi,
            da_thu: daThu,
            ngay_thu: clampStr(item.ngay_thu, 32),
            trang_thai: trangThai,
            ghi_chu: clampStr(item.ghi_chu, 500),
            createdByUid: actor.uid,
            updatedByUid: actor.uid,
            updatedByEmail: actor.email,
            updatedByName: actor.name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
        createdDebts += 1;
      }
    }
  }

  // Step 3: Optionally settle previously imported Excel debts (XL_* / CONG_NO_HIEN_CO)
  // for MSTs present in this Excel file that are now fully paid in Excel.
  if (params.settlePaidImportedDebts) {
    const excelByMst = new Map<string, ParsedDebtCompanySummary>();
    params.allExcelCompanies.forEach((c) => {
      excelByMst.set(c.normalizedMst, c);
    });

    const todayIso = new Date().toISOString().slice(0, 10);
    for (const oldDebt of params.existingDebts) {
      if (!oldDebt.docId) continue;
      if (activeUpsertedDocIds.has(oldDebt.docId) || debtOpsMap.has(oldDebt.docId)) continue;
      const isExcelImported =
        oldDebt.periodKey.startsWith('XL_') || oldDebt.periodKey === 'CONG_NO_HIEN_CO';
      if (!isExcelImported) continue;
      if (oldDebt.da_thu >= oldDebt.tong_phi || oldDebt.trang_thai === 'Đã thu đủ') continue;

      const nm = normalizeMst(oldDebt.mst);
      const excelCompany = excelByMst.get(nm);
      if (!excelCompany) continue;

      const shouldSettle =
        excelCompany.netBalance <= 0 ||
        (params.importMode === 'fifo_detail' && oldDebt.periodKey.startsWith('XL_'));
      if (!shouldSettle) continue;

      debtOpsMap.set(oldDebt.docId, {
        type: 'update',
        docId: oldDebt.docId,
        clientId: oldDebt.clientId,
        payload: {
          da_thu: clampFee(oldDebt.tong_phi),
          ngay_thu: clampStr(excelCompany.latestPaymentDate || todayIso, 32),
          trang_thai: 'Đã thu đủ' as AccountingDebtStatus,
          ghi_chu: clampStr(
            `${oldDebt.ghi_chu ? `${oldDebt.ghi_chu} · ` : ''}Tất toán đồng bộ từ Excel (${params.filename})`,
            500
          ),
          updatedByUid: actor.uid,
          updatedByEmail: actor.email,
          updatedByName: actor.name,
          updatedAt: serverTimestamp(),
        },
      });
      settledDebts += 1;
    }
  }

  // Partition debtOps into safe Firestore batches (<= 10 distinct create clientIds & <= 100 ops)
  const debtOps = Array.from(debtOpsMap.values());
  const debtBatches: DebtWriteOp[][] = [];
  let currentBatch: DebtWriteOp[] = [];
  let currentCreateClientIds = new Set<string>();

  for (const op of debtOps) {
    const addsNewCreateClient =
      op.type === 'create' && !currentCreateClientIds.has(op.clientId);
    const exceedsClients =
      addsNewCreateClient &&
      currentCreateClientIds.size >= MAX_DISTINCT_CREATE_CLIENTS_PER_BATCH;
    const exceedsOps = currentBatch.length >= MAX_DEBT_OPS_PER_BATCH;

    if (currentBatch.length > 0 && (exceedsClients || exceedsOps)) {
      debtBatches.push(currentBatch);
      currentBatch = [];
      currentCreateClientIds = new Set<string>();
    }

    currentBatch.push(op);
    if (op.type === 'create') {
      currentCreateClientIds.add(op.clientId);
    }
  }
  if (currentBatch.length > 0) {
    debtBatches.push(currentBatch);
  }

  if (debtBatches.length > 0) {
    try {
      for (let bIdx = 0; bIdx < debtBatches.length; bIdx += 1) {
        params.onProgress?.(
          `Đang lưu công nợ lên đám mây (lô ${bIdx + 1}/${debtBatches.length})...`
        );
        const batch = writeBatch(db);
        debtBatches[bIdx].forEach((op) => {
          const ref = doc(db, 'accountingDebts', op.docId);
          if (op.type === 'create') {
            batch.set(ref, op.payload);
          } else {
            batch.update(ref, op.payload);
          }
        });
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'accountingDebts');
    }
  }

  const modeLabel =
    params.importMode === 'consolidated'
      ? 'gộp 1 khoản số dư/MST'
      : params.importMode === 'summary_rows'
      ? 'bảng tổng hợp'
      : 'đối trừ FIFO chi tiết';

  await writeAuditLog(user, {
    action: 'import',
    module: 'accounting',
    mst: '',
    ten_cty: params.filename,
    summary: `Cập nhật công nợ hiện có từ Excel (${modeLabel}): thêm ${createdDebts} khoản, cập nhật ${updatedDebts} khoản${settledDebts > 0 ? `, tất toán ${settledDebts} khoản` : ''}${createdClients > 0 ? `, tạo mới ${createdClients} KH` : ''} — phải thu ${formatFee(totalRemaining)} đ${totalAdvance > 0 ? `, khách ứng trước ${formatFee(totalAdvance)} đ` : ''}`,
  });

  return {
    createdClients,
    createdDebts,
    updatedDebts,
    settledDebts,
    totalRemaining,
    totalAdvance,
  };
}

export { collection };
