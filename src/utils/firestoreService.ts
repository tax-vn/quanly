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
  SuspensionRecord,
} from '../types';
import {
  db,
  emailToMemberId,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { getEffectiveProgress, parseFee } from './formatters';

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

function sanitizeJobCore(entry: JobRecord) {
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
    link_hs: clampStr(entry.link_hs, 1000),
    ghi_chu: clampStr(entry.ghi_chu, 1000),
    tien_do: getEffectiveProgress(entry),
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

export { collection };
