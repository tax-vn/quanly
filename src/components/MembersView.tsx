import React, { useState } from 'react';
import { Shield, Trash2, UserPlus, Users } from 'lucide-react';
import { AllowedMember, MemberRole } from '../types';
import { BOOTSTRAP_ADMIN_EMAIL } from '../firebase';

interface MembersViewProps {
  members: AllowedMember[];
  currentUserEmail: string;
  isLoading: boolean;
  onAddMember: (email: string, displayName: string, role: MemberRole) => Promise<void>;
  onChangeRole: (member: AllowedMember, nextRole: MemberRole) => Promise<void>;
  onRemoveMember: (member: AllowedMember) => void;
}

function formatShortDate(ms?: number): string {
  if (!ms) return 'Mặc định';
  const d = new Date(ms);
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export const MembersView: React.FC<MembersViewProps> = ({
  members,
  currentUserEmail,
  isLoading,
  onAddMember,
  onChangeRole,
  onRemoveMember,
}) => {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<MemberRole>('staff');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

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

    setFormError('');
    setSubmitting(true);
    try {
      await onAddMember(cleanEmail, displayName.trim(), role);
      setEmail('');
      setDisplayName('');
      setRole('staff');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col space-y-4">
      {/* Add Member Form */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-5">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Cấp quyền cho nhân viên mới
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Chỉ cần nhập Gmail của nhân viên rồi bấm Cấp quyền. Nhân viên chỉ cần mở trang web và bấm Đăng nhập Google là vào làm việc ngay.
          </p>
        </div>

        {formError && (
          <div className="mb-4 px-3.5 py-2.5 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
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
              <option value="staff">Nhân viên (Làm việc trên hồ sơ)</option>
              <option value="admin">Quản trị viên (Quản lý thêm thành viên)</option>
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
                <th className="py-3 px-5 whitespace-nowrap">Vai Trò</th>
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
                    Quản trị viên chính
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
                members
                  .filter(
                    (m) => m.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
                  )
                  .map((member) => {
                    const isSelf =
                      member.email.toLowerCase() === currentUserEmail.toLowerCase();
                    return (
                      <tr
                        key={member.docId}
                        className="hover:bg-[#F8FAFC] transition-colors"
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
                        <td className="py-3.5 px-5 whitespace-nowrap">
                          <select
                            aria-label={`Vai trò của ${member.email}`}
                            value={member.role}
                            disabled={isSelf}
                            onChange={(e) =>
                              onChangeRole(member, e.target.value as MemberRole)
                            }
                            className="px-2.5 py-1 text-xs font-medium bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] disabled:opacity-60"
                          >
                            <option value="staff">Nhân viên</option>
                            <option value="admin">Quản trị viên</option>
                          </select>
                        </td>
                        <td className="py-3.5 px-5 font-mono tabular-nums text-xs text-[#64748B] whitespace-nowrap">
                          {formatShortDate(member.createdAtMs)}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          {!isSelf ? (
                            <button
                              type="button"
                              onClick={() => onRemoveMember(member)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Thu hồi quyền
                            </button>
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
    </div>
  );
};
