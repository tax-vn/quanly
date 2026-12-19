import React, { useMemo, useState } from 'react';
import { Check, Shield, SlidersHorizontal, Trash2, UserPlus, Users, X } from 'lucide-react';
import {
  AllowedMember,
  MemberAccessMode,
  MemberRole,
  MODULE_PERMISSION_KEYS,
  MODULE_PERMISSION_OPTIONS,
  ModulePermissionKey,
  ModulePermissionOption,
} from '../types';
import { BOOTSTRAP_ADMIN_EMAIL } from '../firebase';

interface MembersViewProps {
  members: AllowedMember[];
  currentUserEmail: string;
  isLoading: boolean;
  onAddMember: (
    email: string,
    displayName: string,
    role: MemberRole,
    accessMode: MemberAccessMode,
    allowedModules: ModulePermissionKey[]
  ) => Promise<void>;
  onUpdateMemberAccess: (
    member: AllowedMember,
    nextRole: MemberRole,
    nextAccessMode: MemberAccessMode,
    nextAllowedModules: ModulePermissionKey[]
  ) => Promise<void>;
  onRemoveMember: (member: AllowedMember) => void;
}

const MODULE_GROUPS: Array<ModulePermissionOption['group']> = [
  'Không gian làm việc',
  'Dịch vụ Kế toán',
  'An toàn & Quản trị',
];

const QUICK_PRESETS: Array<{ label: string; modules: ModulePermissionKey[] }> = [
  { label: 'Chỉ Công việc', modules: ['jobs'] },
  { label: 'Chỉ Tạm ngưng', modules: ['suspensions'] },
  { label: 'Chỉ KH Kế toán', modules: ['accounting_clients'] },
  { label: 'Chỉ Tờ khai thuế', modules: ['accounting_tax'] },
  { label: 'Chỉ Công nợ KT', modules: ['accounting_debt'] },
  { label: 'Chỉ Mail ảo', modules: ['mail'] },
  {
    label: 'Toàn bộ Kế toán',
    modules: ['accounting_clients', 'accounting_tax', 'accounting_debt', 'bank_transactions'],
  },
];

function formatShortDate(ms?: number): string {
  if (!ms) return 'Mặc định';
  const d = new Date(ms);
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function getModuleShortLabel(key: ModulePermissionKey): string {
  return MODULE_PERMISSION_OPTIONS.find((item) => item.key === key)?.shortLabel || key;
}

interface ModuleSelectorProps {
  selected: ModulePermissionKey[];
  onChange: (next: ModulePermissionKey[]) => void;
}

const ModuleSelector: React.FC<ModuleSelectorProps> = ({ selected, onChange }) => {
  const toggleModule = (key: ModulePermissionKey) => {
    if (selected.includes(key)) {
      onChange(selected.filter((k) => k !== key));
    } else {
      onChange([...selected, key]);
    }
  };

  return (
    <div className="space-y-3 pt-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-[#64748B] mr-1">Chọn nhanh:</span>
        {QUICK_PRESETS.map((preset) => {
          const isExactMatch =
            preset.modules.length === selected.length &&
            preset.modules.every((m) => selected.includes(m));
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => onChange([...preset.modules])}
              className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                isExactMatch
                  ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:border-[#CBD5E1]'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => onChange([...MODULE_PERMISSION_KEYS])}
          className="px-2 py-1 text-[11px] font-medium text-[#1D4ED8] hover:underline"
        >
          Chọn hết
        </button>
        <button
          type="button"
          onClick={() => onChange([])}
          className="px-2 py-1 text-[11px] font-medium text-[#64748B] hover:text-[#0F172A] hover:underline"
        >
          Bỏ chọn
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {MODULE_GROUPS.map((group) => {
          const groupOptions = MODULE_PERMISSION_OPTIONS.filter((o) => o.group === group);
          return (
            <div
              key={group}
              className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]/60 p-3 space-y-2"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                {group}
              </div>
              <div className="space-y-1.5">
                {groupOptions.map((opt) => {
                  const checked = selected.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`flex items-start gap-2.5 p-2 rounded-md border cursor-pointer transition-colors ${
                        checked
                          ? 'bg-white border-[#93C5FD]'
                          : 'bg-transparent border-transparent hover:bg-white/80'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleModule(opt.key)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-[#0F172A] leading-tight">
                          {opt.label}
                        </span>
                        <span className="block text-[11px] text-[#64748B] leading-snug mt-0.5">
                          {opt.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-[#64748B] leading-relaxed">
        Lưu ý: mục Kê khai thuế, Công nợ KT, Ngân hàng và Tổng quan sẽ chỉ cấp quyền đọc danh bạ khách hàng/công việc liên quan để hiển thị và đối soát (không mở tab hay cho phép sửa hồ sơ Khách hàng kế toán nếu bạn không tick mục đó).
      </p>
    </div>
  );
};

export const MembersView: React.FC<MembersViewProps> = ({
  members,
  currentUserEmail,
  isLoading,
  onAddMember,
  onUpdateMemberAccess,
  onRemoveMember,
}) => {
  // Add member form state
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<MemberRole>('staff');
  const [accessMode, setAccessMode] = useState<MemberAccessMode>('full');
  const [allowedModules, setAllowedModules] = useState<ModulePermissionKey[]>(['jobs']);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Edit permission modal state
  const [editingMember, setEditingMember] = useState<AllowedMember | null>(null);
  const [editRole, setEditRole] = useState<MemberRole>('staff');
  const [editMode, setEditMode] = useState<MemberAccessMode>('full');
  const [editModules, setEditModules] = useState<ModulePermissionKey[]>([]);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const visibleMembers = useMemo(
    () =>
      members.filter(
        (m) => m.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      ),
    [members]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Vui lòng nhập đúng định dạng địa chỉ Gmail (ví dụ: nhanvien@gmail.com).');
      return;
    }
    if (cleanEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      setFormError('Tài khoản chủ văn phòng đã có toàn quyền Quản trị viên mặc định.');
      return;
    }
    if (members.some((m) => m.email.toLowerCase() === cleanEmail)) {
      setFormError('Địa chỉ Gmail này đã có trong danh sách thành viên.');
      return;
    }
    if (role === 'staff' && accessMode === 'restricted' && allowedModules.length === 0) {
      setFormError('Vui lòng chọn ít nhất 1 nghiệp vụ được phép truy cập cho tài khoản giới hạn.');
      return;
    }

    setFormError('');
    setSubmitting(true);
    try {
      await onAddMember(
        cleanEmail,
        displayName.trim(),
        role,
        role === 'admin' ? 'full' : accessMode,
        role === 'staff' && accessMode === 'restricted' ? allowedModules : []
      );
      setEmail('');
      setDisplayName('');
      setRole('staff');
      setAccessMode('full');
      setAllowedModules(['jobs']);
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (member: AllowedMember) => {
    setEditingMember(member);
    setEditRole(member.role);
    setEditMode(member.role === 'admin' ? 'full' : member.accessMode === 'restricted' ? 'restricted' : 'full');
    setEditModules(
      member.allowedModules && member.allowedModules.length > 0
        ? [...member.allowedModules]
        : ['jobs']
    );
    setEditError('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    if (editRole === 'staff' && editMode === 'restricted' && editModules.length === 0) {
      setEditError('Vui lòng chọn ít nhất 1 nghiệp vụ được phép truy cập.');
      return;
    }
    setEditError('');
    setSavingEdit(true);
    try {
      await onUpdateMemberAccess(
        editingMember,
        editRole,
        editRole === 'admin' ? 'full' : editMode,
        editRole === 'staff' && editMode === 'restricted' ? editModules : []
      );
      setEditingMember(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const renderScopeSummary = (member: AllowedMember) => {
    if (member.role === 'admin') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#16A34A]">
          <Shield className="w-3.5 h-3.5" />
          <span>Quản trị viên (Full)</span>
        </span>
      );
    }
    if (!member.accessMode || member.accessMode === 'full') {
      return (
        <span className="text-xs font-medium text-[#1D4ED8]">
          Full nghiệp vụ
        </span>
      );
    }
    const list = member.allowedModules || [];
    if (list.length === 0) {
      return (
        <span className="text-xs font-medium text-[#DC2626]">
          Chưa cấp nghiệp vụ
        </span>
      );
    }
    const labels = list.map(getModuleShortLabel);
    const preview =
      labels.length <= 3 ? labels.join(', ') : `${labels.slice(0, 3).join(', ')} (+${labels.length - 3})`;
    return (
      <div className="space-y-0.5 max-w-[280px]">
        <div className="text-xs font-semibold text-[#B45309] font-mono tabular-nums">
          Giới hạn ({list.length}/{MODULE_PERMISSION_KEYS.length} nghiệp vụ)
        </div>
        <div className="text-[11px] text-[#475569] leading-snug" title={labels.join(', ')}>
          {preview}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col space-y-4">
      {/* Add Member Form */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Cấp quyền cho nhân viên mới
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Nhập Gmail của nhân viên rồi chọn cho phép truy cập <strong>Full nghiệp vụ</strong> hoặc chỉ <strong>1 hoặc vài nghiệp vụ cụ thể</strong>.
          </p>
        </div>

        {formError && (
          <div className="px-3.5 py-2.5 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Địa chỉ Gmail <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nhanvien@gmail.com"
                required
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Tên nhân viên
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="VD: Nguyễn Thị Lan"
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Vai trò
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as MemberRole)}
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="staff">Nhân viên</option>
                <option value="admin">Quản trị viên (Full + quản lý TV)</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0" />
                <span>{submitting ? 'Đang lưu...' : 'Cấp quyền'}</span>
              </button>
            </div>
          </div>

          {role === 'staff' && (
            <div className="pt-3 border-t border-[#E2E8F0] space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-medium text-[#334155]">Phạm vi truy cập:</span>
                <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setAccessMode('full')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      accessMode === 'full'
                        ? 'bg-white text-[#1D4ED8] shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Full nghiệp vụ
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccessMode('restricted')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      accessMode === 'restricted'
                        ? 'bg-white text-[#B45309] shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Giới hạn nghiệp vụ được chọn
                  </button>
                </div>
              </div>

              {accessMode === 'restricted' && (
                <ModuleSelector selected={allowedModules} onChange={setAllowedModules} />
              )}
            </div>
          )}
        </form>
      </div>

      {/* Members List */}
      <div className="flex-1 bg-white border border-[#E2E8F0] rounded-xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1D4ED8]" />
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Danh sách tài khoản được phép truy cập
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#64748B]">
            {members.length + 1} thành viên
          </span>
        </div>

        <div className="flex-1 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0]">
              <tr className="text-[12px] font-semibold text-[#475569]">
                <th className="py-3 px-5 whitespace-nowrap">Thành Viên</th>
                <th className="py-3 px-5 whitespace-nowrap">Email Google</th>
                <th className="py-3 px-5 whitespace-nowrap">Phạm Vi Quyền</th>
                <th className="py-3 px-5 whitespace-nowrap">Ngày Cấp Quyền</th>
                <th className="py-3 px-5 text-right whitespace-nowrap">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-[13px]">
              {/* Always show primary owner row */}
              <tr className="bg-[#F8FAFC]/50">
                <td className="py-3.5 px-5 font-medium text-[#0F172A] whitespace-nowrap">
                  Chủ văn phòng (Tài khoản gốc)
                </td>
                <td className="py-3.5 px-5 font-mono text-xs text-[#1D4ED8] whitespace-nowrap">
                  {BOOTSTRAP_ADMIN_EMAIL}
                </td>
                <td className="py-3.5 px-5 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#16A34A]">
                    <Shield className="w-3.5 h-3.5" />
                    Quản trị viên chính (Full)
                  </span>
                </td>
                <td className="py-3.5 px-5 font-mono text-xs text-[#64748B] whitespace-nowrap">
                  Mặc định
                </td>
                <td className="py-3.5 px-5 text-right text-xs text-[#94A3B8] whitespace-nowrap">
                  Được bảo vệ
                </td>
              </tr>

              {isLoading && members.length === 0 ? (
                <tr className="animate-pulse">
                  <td colSpan={5} className="py-4 px-5">
                    <div className="h-4 w-48 bg-[#F1F5F9] rounded" />
                  </td>
                </tr>
              ) : (
                visibleMembers.map((member) => {
                  const isSelf =
                    member.email.toLowerCase() === currentUserEmail.toLowerCase();
                  return (
                    <tr
                      key={member.docId}
                      className="hover:bg-[#F8FAFC] transition-colors align-top"
                    >
                      <td className="py-3.5 px-5 font-medium text-[#0F172A] whitespace-nowrap">
                        {member.displayName || 'Nhân viên'}
                        {isSelf && (
                          <span className="ml-2 text-xs font-normal text-[#64748B]">
                            (Bạn)
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 font-mono text-xs text-[#334155] whitespace-nowrap">
                        {member.email}
                      </td>
                      <td className="py-3.5 px-5">{renderScopeSummary(member)}</td>
                      <td className="py-3.5 px-5 font-mono tabular-nums text-xs text-[#64748B] whitespace-nowrap">
                        {formatShortDate(member.createdAtMs)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {!isSelf ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(member)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              <span>Phân quyền</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveMember(member)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Thu hồi</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-[#94A3B8]">Đang đăng nhập</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Permissions Modal */}
      {editingMember && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-member-access-title"
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-4xl max-h-[90vh] bg-white border border-[#E2E8F0] rounded-xl shadow-xl flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3 shrink-0">
              <div>
                <h3
                  id="edit-member-access-title"
                  className="text-sm font-semibold text-[#0F172A]"
                >
                  Phân quyền truy cập · {editingMember.displayName || editingMember.email}
                </h3>
                <p className="text-xs font-mono text-[#64748B] mt-0.5">
                  {editingMember.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                aria-label="Đóng"
                className="p-1 text-[#64748B] hover:text-[#0F172A]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {editError && (
                <div className="px-3.5 py-2.5 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#334155]">Vai trò</span>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as MemberRole)}
                    className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  >
                    <option value="staff">Nhân viên</option>
                    <option value="admin">Quản trị viên (Full + quản lý thành viên)</option>
                  </select>
                </label>

                {editRole === 'staff' && (
                  <div className="space-y-1.5 text-xs">
                    <span className="block font-medium text-[#334155]">Phạm vi truy cập</span>
                    <div className="inline-flex w-full items-center p-0.5 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg">
                      <button
                        type="button"
                        onClick={() => setEditMode('full')}
                        className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                          editMode === 'full'
                            ? 'bg-white text-[#1D4ED8] shadow-2xs'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        Full nghiệp vụ
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditMode('restricted')}
                        className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                          editMode === 'restricted'
                            ? 'bg-white text-[#B45309] shadow-2xs'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        Giới hạn theo nghiệp vụ
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {editRole === 'staff' && editMode === 'restricted' && (
                <ModuleSelector selected={editModules} onChange={setEditModules} />
              )}

              {editRole === 'staff' && editMode === 'full' && (
                <p className="text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3.5 py-2.5">
                  Tài khoản này sẽ được truy cập toàn bộ 11 nghiệp vụ (trừ trang Quản lý thành viên chỉ dành cho Quản trị viên).
                </p>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[#E2E8F0] flex items-center justify-end gap-2 shrink-0 bg-[#F8FAFC]/60">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingMember(null)}
                className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{savingEdit ? 'Đang lưu...' : 'Lưu phân quyền'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
