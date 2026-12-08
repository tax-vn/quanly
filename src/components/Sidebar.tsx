import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  Clock,
  Cloud,
  CloudOff,
  LayoutDashboard,
  RefreshCw,
  Settings,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { GitHubConfig, SyncStatusInfo, ViewKey } from '../types';

interface SidebarProps {
  activeView: ViewKey;
  onSelectView: (view: ViewKey) => void;
  jobsCount: number;
  suspensionsCount: number;
  urgentDeadlinesCount: number;
  config: GitHubConfig;
  isConfigured: boolean;
  syncStatus: SyncStatusInfo;
  onOpenConfig: () => void;
  onSyncAll: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  jobsCount,
  suspensionsCount,
  urgentDeadlinesCount,
  config,
  isConfigured,
  syncStatus,
  onOpenConfig,
  onSyncAll,
  mobileOpen,
  onCloseMobile,
}) => {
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

  const navItems: Array<{
    key: ViewKey;
    label: string;
    icon: React.ReactNode;
    count?: number;
    alertCount?: number;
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
  ];

  const handleNavClick = (view: ViewKey) => {
    onSelectView(view);
    onCloseMobile();
  };

  const renderSyncIndicator = () => {
    if (!isConfigured || syncStatus.state === 'missing') {
      return (
        <div className="flex items-center gap-2 text-xs text-[#64748B]">
          <CloudOff className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Chưa kết nối GitHub</span>
        </div>
      );
    }
    if (syncStatus.state === 'syncing') {
      return (
        <div className="flex items-center gap-2 text-xs text-[#1D4ED8] font-medium">
          <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
          <span className="truncate">Đang đồng bộ Cloud...</span>
        </div>
      );
    }
    if (syncStatus.state === 'error') {
      return (
        <div className="flex items-center gap-2 text-xs text-[#DC2626] font-medium">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Lỗi đồng bộ Cloud</span>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2 text-xs text-[#16A34A] font-medium">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">
          {syncStatus.lastSyncedAt
            ? `Đã đồng bộ · ${syncStatus.lastSyncedAt}`
            : 'Đã kết nối GitHub'}
        </span>
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#E2E8F0]">
      {/* Brand header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center shrink-0">
            <Briefcase className="w-4 h-4" />
          </div>
          <span className="text-[15px] font-bold tracking-tight text-[#0F172A] truncate whitespace-nowrap">
            Hồ Sơ Doanh Nghiệp
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Đóng menu"
          className="lg:hidden p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Điều hướng chính">
        <div className="px-2.5 pb-2 text-[11px] font-semibold tracking-wide text-[#64748B]">
          Không gian làm việc
        </div>
        {navItems.map((item) => {
          const isActive = activeView === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleNavClick(item.key)}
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
                <span className="font-mono tabular-nums text-xs font-semibold text-[#DC2626] shrink-0">
                  {item.alertCount} gấp
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Utility Section: GitHub Sync + Live Clock */}
      <div className="p-4 border-t border-[#E2E8F0] space-y-3 shrink-0 bg-[#F8FAFC]/60">
        {/* Cloud Sync Summary */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#334155] flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5 text-[#64748B]" />
              Lưu trữ GitHub
            </span>
            {isConfigured && (
              <button
                type="button"
                onClick={onSyncAll}
                disabled={syncStatus.state === 'syncing'}
                className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] disabled:opacity-50 whitespace-nowrap"
              >
                Tải lại
              </button>
            )}
          </div>

          {renderSyncIndicator()}

          {isConfigured && (
            <div className="text-[11px] font-mono text-[#64748B] truncate" title={`${config.owner}/${config.repo}`}>
              {config.owner}/{config.repo}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              onOpenConfig();
              onCloseMobile();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span>Cài đặt GitHub</span>
          </button>
        </div>

        {/* Live Clock */}
        <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
          <span className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span className="font-mono tabular-nums font-medium text-[#334155]">
              {timeStr}
            </span>
          </span>
          <span className="font-mono tabular-nums">{dateStr}</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over sidebar */}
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
