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
  AuditAction,
  AuditModule,
  JobProgress,
  JobRecord,
  MemberRole,
  SavedEmailRecord,
  SmtpMessageSummary,
  SuspensionRecord,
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

export { collection };
