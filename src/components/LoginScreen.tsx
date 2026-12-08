import React, { useState } from 'react';
import { Briefcase, Copy, Check, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { BOOTSTRAP_ADMIN_EMAIL } from '../firebase';

interface LoginScreenProps {
  mode: 'unauthenticated' | 'unauthorized';
  userEmail?: string | null;
  userName?: string | null;
  authError?: string | null;
  isSigningIn: boolean;
  onGoogleSignIn: () => void;
  onSignOut: () => void;
  onRecheckAccess: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  mode,
  userEmail,
  userName,
  authError,
  isSigningIn,
  onGoogleSignIn,
  onSignOut,
  onRecheckAccess,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyEmail = () => {
    if (!userEmail) return;
    navigator.clipboard?.writeText(userEmail).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-7 sm:p-8 space-y-6">
        {/* Brand Header */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center shrink-0">
            <Briefcase className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-[#0F172A] tracking-tight">
              Hồ Sơ Doanh Nghiệp
            </h1>
            <p className="text-xs text-[#64748B]">
              Hệ thống quản lý công việc & tạm ngưng nội bộ
            </p>
          </div>
        </div>

        <div className="border-t border-[#E2E8F0]" />

        {mode === 'unauthenticated' ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" />
                <span>Đăng nhập để tiếp tục</span>
              </div>
              <p className="text-[13px] text-[#475569] leading-relaxed">
                Dữ liệu khách hàng được bảo vệ trên đám mây Google. Chỉ các tài khoản
                Gmail nội bộ văn phòng được cấp quyền mới có thể xem và chỉnh sửa hồ sơ.
              </p>
            </div>

            {authError && (
              <div className="px-3.5 py-2.5 text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg leading-relaxed">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={onGoogleSignIn}
              disabled={isSigningIn}
              className="w-full flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.48-1.69 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.2 14.69 3.3 12.17 3.3 7.1 3.3 3 7.41 3 12.58s4.1 9.28 9.17 9.28c5.29 0 8.8-3.72 8.8-8.95 0-.6-.06-1.06-.14-1.81z"
                />
              </svg>
              <span>
                {isSigningIn ? 'Đang mở cửa sổ Google...' : 'Đăng nhập bằng tài khoản Google'}
              </span>
            </button>

            <p className="text-[11px] text-[#64748B] text-center leading-relaxed">
              Không cần ghi nhớ mật khẩu riêng hay mã GitHub Token.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#D97706]">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Tài khoản chưa được cấp quyền truy cập</span>
              </div>
              <p className="text-[13px] text-[#475569] leading-relaxed">
                Bạn đã đăng nhập Google thành công nhưng email này chưa có trong danh sách
                nhân viên của văn phòng. Vui lòng gửi email bên dưới cho quản trị viên (
                <span className="font-mono text-[#0F172A]">{BOOTSTRAP_ADMIN_EMAIL}</span>)
                để được mở quyền.
              </p>
            </div>

            <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#0F172A] truncate">
                  {userName || 'Tài khoản Google'}
                </div>
                <div className="text-xs font-mono text-[#475569] truncate">
                  {userEmail}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyEmail}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] rounded-md shrink-0 transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                    <span>Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Chép email</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onRecheckAccess}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Kiểm tra lại quyền
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Đổi tài khoản
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
