import React, { useState } from 'react';
import { MonitorDown, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Cài đặt ứng dụng lên máy tính hoặc màn hình chính điện thoại"
        aria-label="Cài ứng dụng"
        className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap shrink-0"
      >
        <MonitorDown className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Cài App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Hướng dẫn thêm ứng dụng vào Màn hình chính iPhone / iPad"
          aria-label="Cài ứng dụng trên iOS"
          className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <MonitorDown className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Cài App</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-pwa-guide-title"
          >
            <div className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
                <h3
                  id="ios-pwa-guide-title"
                  className="text-sm font-semibold text-[#0F172A]"
                >
                  Cài ứng dụng trên iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Đóng"
                  className="p-1 text-[#64748B] hover:text-[#0F172A] rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs text-[#334155] leading-relaxed">
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] font-semibold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <p>
                    Nhấn biểu tượng{' '}
                    <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A]">
                      <Share className="w-3.5 h-3.5 text-[#1D4ED8]" /> Chia sẻ
                    </span>{' '}
                    trên thanh công cụ trình duyệt Safari.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] font-semibold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <p>
                    Cuộn xuống và chọn{' '}
                    <strong className="text-[#0F172A]">Thêm vào Màn hình chính</strong> (Add to Home Screen).
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] font-semibold flex items-center justify-center shrink-0">
                    3
                  </span>
                  <p>
                    Nhấn <strong className="text-[#0F172A]">Thêm</strong> ở góc trên bên phải để mở ứng dụng toàn màn hình như app riêng.
                  </p>
                </div>
              </div>
              <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  Đã hiểu
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-[#D97706] px-3.5 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Đang ngoại tuyến — Đang dùng dữ liệu đã lưu tạm.</span>
    </div>
  );
};
