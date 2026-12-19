import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BookUser,
  Briefcase,
  Building2,
  ClipboardCheck,
  Clock,
  Cloud,
  History,
  Landmark,
  LayoutDashboard,
  LogOut,
  Mail,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppearanceSettings,
  MemberAccessMode,
  MemberRole,
  ModulePermissionKey,
  ViewKey,
} from '../types';
import { BrandLockup } from './BrandLogo';

interface SidebarProps {
  activeView: ViewKey;
  onSelectView: (view: ViewKey) => void;
  onPrefetchView?: (view: ViewKey) => void;
  appearance: AppearanceSettings;
  jobsCount: number;
  suspensionsCount: number;
  suspensionStatsCount: number;
  suspensionAlertsCount: number;
  mailboxesCount: number;
  urgentDeadlinesCount: number;
  accountingClientsCount: number;
  accountingTokenAlertsCount: number;
  accountingTaxPendingCount: number;
  accountingDebtCount: number;
  bankPendingCount: number;
  auditLogsCount: number;
  membersCount: number;
  userName: string;
  userEmail: string;
  userPhotoUrl?: string | null;
  userRole: MemberRole;
  userAccessMode?: MemberAccessMode;
  userAllowedModules?: ModulePermissionKey[];
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const SidebarLiveClock: React.FC = React.memo(() => {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const timeStr = now.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const dateStr = now.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  return (
    <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
      <span className="flex items-center gap-1.5">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span className="font-mono tabular-nums font-medium text-[#334155]">
          {timeStr}
        </span>
      </span>
      <span className="font-mono tabular-nums">{dateStr}</span>
    </div>
  );
});
SidebarLiveClock.displayName = 'SidebarLiveClock';

const SidebarInner: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  onPrefetchView,
  appearance,
  jobsCount,
  suspensionsCount,
  suspensionStatsCount,
  suspensionAlertsCount,
  mailboxesCount,
  urgentDeadlinesCount,
  accountingClientsCount,
  accountingTokenAlertsCount,
  accountingTaxPendingCount,
  accountingDebtCount,
  bankPendingCount,
  auditLogsCount,
  membersCount,
  userName,
  userEmail,
  userPhotoUrl,
  userRole,
  userAccessMode = 'full',
  userAllowedModules = [],
  onSignOut,
  mobileOpen,
  onCloseMobile,
}) => {
  const canView = (view: ViewKey): boolean => {
    if (view === 'members') return userRole === 'admin';
    if (userRole === 'admin' || userAccessMode === 'full') return true;
    return userAllowedModules.includes(view);
  };

  const workspaceItems: Array<{
    key: ViewKey;
    label: string;
    icon: React.ReactNode;
    count?: number;
    alertCount?: number;
    alertSuffix?: string;
  }> = [
    {
      key: 'dashboard',
      label: 'Tổng quan',
      icon: <LayoutDashboard className="w-[18px] h-[18px] shrink-0" />,
      alertCount: urgentDeadlinesCount > 0 ? urgentDeadlinesCount : undefined,
    },
    {
      key: 'jobs',
      label: 'Công việc & Khách hàng',
      icon: <Briefcase className="w-[18px] h-[18px] shrink-0" />,
      count: jobsCount,
    },
    {
      key: 'suspensions',
      label: 'Công ty Tạm ngưng',
      icon: <Building2 className="w-[18px] h-[18px] shrink-0" />,
      count: suspensionsCount,
    },
    {
      key: 'suspension_stats',
      label: 'Thống kê Tạm ngưng',
      icon: <BarChart3 className="w-[18px] h-[18px] shrink-0" />,
      count: suspensionAlertsCount > 0 ? undefined : suspensionStatsCount,
      alertCount: suspensionAlertsCount > 0 ? suspensionAlertsCount : undefined,
      alertSuffix: 'cần LH',
    },
    {
      key: 'mail',
      label: 'Mail ảo',
      icon: <Mail className="w-[18px] h-[18px] shrink-0" />,
      count: mailboxesCount,
    },
    {
      key: 'drive',
      label: 'Google Drive',
      icon: <Cloud className="w-[18px] h-[18px] shrink-0" />,
    },
  ];

  const accountingItems: Array<{
    key: ViewKey;
    label: string;
    icon: React.ReactNode;
    count?: number;
    alertCount?: number;
    alertSuffix?: string;
  }> = [
    {
      key: 'accounting_clients',
      label: 'Khách hàng Kế toán',
      icon: <BookUser className="w-[18px] h-[18px] shrink-0" />,
      count: accountingTokenAlertsCount > 0 ? undefined : accountingClientsCount,
      alertCount: accountingTokenAlertsCount > 0 ? accountingTokenAlertsCount : undefined,
      alertSuffix: 'token',
    },
    {
      key: 'accounting_tax',
      label: 'Tiến độ Kê khai Thuế',
      icon: <ClipboardCheck className="w-[18px] h-[18px] shrink-0" />,
      count: accountingTaxPendingCount > 0 ? accountingTaxPendingCount : undefined,
    },
    {
      key: 'accounting_debt',
      label: 'Công nợ Kế toán',
      icon: <Wallet className="w-[18px] h-[18px] shrink-0" />,
      alertCount: accountingDebtCount > 0 ? accountingDebtCount : undefined,
      alertSuffix: 'nợ',
    },
    {
      key: 'bank_transactions',
      label: 'Giao dịch Ngân hàng',
      icon: <Landmark className="w-[18px] h-[18px] shrink-0" />,
      alertCount: bankPendingCount > 0 ? bankPendingCount : undefined,
      alertSuffix: 'chờ',
    },
  ];

  const securityItems: Array<{
    key: ViewKey;
    label: string;
    icon: React.ReactNode;
    count?: number;
  }> = [
    {
      key: 'audit',
      label: 'Lịch sử thao tác',
      icon: <History className="w-[18px] h-[18px] shrink-0" />,
      count: auditLogsCount,
    },
    ...(userRole === 'admin'
      ? [
          {
            key: 'members' as ViewKey,
            label: 'Thành viên',
            icon: <Users className="w-[18px] h-[18px] shrink-0" />,
            count: membersCount + 1,
          },
        ]
      : []),
  ];

  const visibleWorkspaceItems = workspaceItems.filter((item) => canView(item.key));
  const visibleAccountingItems = accountingItems.filter((item) => canView(item.key));
  const visibleSecurityItems = securityItems.filter((item) => canView(item.key));

  const handleNavClick = (view: ViewKey) => {
    onSelectView(view);
    onCloseMobile();
  };

  const renderNavButton = (item: {
    key: ViewKey;
    label: string;
    icon: React.ReactNode;
    count?: number;
    alertCount?: number;
    alertSuffix?: string;
  }) => {
    const isActive = activeView === item.key;
    return (
      <button
        key={item.key}
        type="button"
        onClick={() => handleNavClick(item.key)}
        onMouseEnter={() => onPrefetchView?.(item.key)}
        onFocus={() => onPrefetchView?.(item.key)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-[13.5px] transition-colors duration-150 ${
          isActive
            ? 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
            : 'text-[#334155] font-medium hover:bg-[#F8FAFC] hover:text-[#0F172A]'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          {item.icon}
          <span className="truncate whitespace-nowrap">{item.label}</span>
        </span>
        {typeof item.count === 'number' && (
          <span
            className={`font-mono tabular-nums text-xs shrink-0 ${
              isActive ? 'text-[#1D4ED8] font-semibold' : 'text-[#64748B]'
            }`}
          >
            {item.count}
          </span>
        )}
        {typeof item.alertCount === 'number' && (
          <span className="font-mono tabular-nums text-xs font-semibold text-[#DC2626] shrink-0 whitespace-nowrap">
            {item.alertCount} {item.alertSuffix || 'gấp'}
          </span>
        )}
      </button>
    );
  };

  const initials = (userName || userEmail || 'U').slice(0, 1).toUpperCase();

  const sidebarContent = (
    <div className="flex flex-col h-full app-sidebar border-r border-[#E2E8F0]">
      {/* Brand Header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
        <BrandLockup
          brandName={appearance.brandName}
          brandLogoUrl={appearance.brandLogoUrl}
          brandIconUrl={appearance.brandIconUrl}
          logoDisplayMode={appearance.logoDisplayMode}
          size="sidebar"
        />
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Đóng menu"
          className="lg:hidden p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav
        className="flex-1 px-3 py-4 space-y-5 overflow-y-auto"
        aria-label="Điều hướng chính"
      >
        {visibleWorkspaceItems.length > 0 && (
          <div className="space-y-1">
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-[#64748B]">
              Không gian làm việc
            </div>
            {visibleWorkspaceItems.map(renderNavButton)}
          </div>
        )}

        {visibleAccountingItems.length > 0 && (
          <div className="space-y-1">
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-[#64748B]">
              Dịch vụ Kế toán
            </div>
            {visibleAccountingItems.map(renderNavButton)}
          </div>
        )}

        {visibleSecurityItems.length > 0 && (
          <div className="space-y-1">
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-[#64748B]">
              An toàn &amp; Quản trị
            </div>
            {visibleSecurityItems.map(renderNavButton)}
          </div>
        )}
      </nav>

      {/* Bottom Utility Section: Signed-in Account + Live Clock */}
      <div className="p-4 border-t border-[#E2E8F0] space-y-3 shrink-0 bg-[#F8FAFC]/60">
        <div className="space-y-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            {userPhotoUrl ? (
              <img
                src={userPhotoUrl}
                alt={userName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-[#E2E8F0] object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#EFF6FF] text-[#1D4ED8] font-semibold text-xs flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[#0F172A] truncate">
                {userName}
              </div>
              <div className="text-[11px] font-mono text-[#64748B] truncate" title={userEmail}>
                {userEmail}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 text-[#16A34A] font-medium">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                {userRole === 'admin'
                  ? 'Quản trị viên'
                  : userAccessMode === 'full'
                    ? 'Nhân viên · Full'
                    : `Nhân viên · ${userAllowedModules.length} nghiệp vụ`}
              </span>
            </span>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1 text-[#475569] hover:text-[#DC2626] font-medium transition-colors"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Đăng xuất</span>
            </button>
          </div>
        </div>

        <SidebarLiveClock />
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
};

export const Sidebar = React.memo(SidebarInner);
Sidebar.displayName = 'Sidebar';
