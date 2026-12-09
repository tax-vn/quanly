import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronRight,
  Cloud,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  Globe,
  LogOut,
  Search,
  X,
} from 'lucide-react';
import {
  DRIVE_FOLDER_MIME,
  DriveAuthExpiredError,
  DriveFileItem,
  enableAnyoneViewerSharing,
  listDriveFiles,
} from '../utils/googleDriveApi';
import { GoogleSignInButton } from './GoogleSignInButton';

interface DrivePickerModalProps {
  isOpen: boolean;
  accessToken: string | null;
  driveAccountEmail?: string | null;
  isConnecting: boolean;
  initialQuery?: string;
  onConnectDrive: () => Promise<void>;
  onDisconnectDrive: () => Promise<void>;
  onTokenExpired: () => void;
  onSelectLink: (url: string, name: string) => void;
  onClose: () => void;
}

export const DrivePickerModal: React.FC<DrivePickerModalProps> = ({
  isOpen,
  accessToken,
  driveAccountEmail,
  isConnecting,
  initialQuery = '',
  onConnectDrive,
  onDisconnectDrive,
  onTokenExpired,
  onSelectLink,
  onClose,
}) => {
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'Drive của tôi' },
  ]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingSharePick, setPendingSharePick] = useState<DriveFileItem | null>(null);
  const [sharingPick, setSharingPick] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const cleanInit = initialQuery.trim();
    setBreadcrumbs([{ id: 'root', name: 'Drive của tôi' }]);
    setSearchInput(cleanInit);
    setAppliedSearch(cleanInit);
    setErrorMsg(null);
    setPendingSharePick(null);
    setSharingPick(false);
  }, [isOpen, initialQuery, accessToken]);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  const fetchItems = useCallback(async () => {
    if (!isOpen || !accessToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await listDriveFiles(accessToken, {
        parentId: currentFolder.id,
        searchQuery: appliedSearch,
        pageSize: 30,
      });
      setFiles(res.files);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải danh sách tệp từ Drive.');
    } finally {
      setLoading(false);
    }
  }, [isOpen, accessToken, currentFolder.id, appliedSearch, onTokenExpired]);

  useEffect(() => {
    void fetchItems();
  }, [fetchItems]);

  if (!isOpen) return null;

  const handleChooseItem = (item: DriveFileItem) => {
    if (!item.webViewLink) return;
    if (item.isAnyoneViewer) {
      onSelectLink(item.webViewLink, item.name);
      onClose();
      return;
    }
    setPendingSharePick(item);
  };

  const handleConfirmShareAndPick = async () => {
    if (!accessToken || !pendingSharePick) return;
    setSharingPick(true);
    setErrorMsg(null);
    try {
      const { webViewLink } = await enableAnyoneViewerSharing(
        accessToken,
        pendingSharePick.id,
        pendingSharePick.webViewLink
      );
      onSelectLink(webViewLink, pendingSharePick.name);
      setPendingSharePick(null);
      onClose();
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể mở quyền chia sẻ cho tệp này.'
      );
    } finally {
      setSharingPick(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[#0F172A]/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-picker-title"
    >
      <div className="w-full max-w-xl max-h-[82vh] bg-white border border-[#E2E8F0] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-[#1D4ED8]" />
            <h3 id="drive-picker-title" className="text-sm font-semibold text-[#0F172A]">
              Chọn thư mục hoặc tệp từ Google Drive
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!accessToken ? (
          <div className="p-7 text-center space-y-4">
            <p className="text-xs text-[#475569] leading-relaxed max-w-sm mx-auto">
              Chọn bất kỳ tài khoản Google Drive nào (cùng hoặc khác tài khoản ứng dụng) để chọn trực tiếp thư mục/tệp hồ sơ và tự động điền đường dẫn.
            </p>
            <GoogleSignInButton
              label="Sign in with Google · Chọn tài khoản Drive"
              loading={isConnecting}
              onClick={onConnectDrive}
            />
          </div>
        ) : (
          <>
            <div className="px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2 text-[11.5px] shrink-0">
              <span className="text-[#475569] truncate">
                Drive:{' '}
                <strong className="font-mono text-[#0F172A]">
                  {driveAccountEmail || 'Đã kết nối'}
                </strong>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => void onConnectDrive()}
                  className="inline-flex items-center gap-1 text-[#1D4ED8] hover:text-[#1E40AF] font-medium disabled:opacity-50"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>Đổi tài khoản</span>
                </button>
                <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => void onDisconnectDrive()}
                  className="inline-flex items-center gap-1 text-[#BE123C] hover:text-[#9F1239] font-medium"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Đăng xuất Drive</span>
                </button>
              </div>
            </div>

            <div className="p-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-2.5 shrink-0">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setAppliedSearch(searchInput.trim());
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Tìm tên tệp, thư mục hoặc MST..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                >
                  Tìm
                </button>
                {appliedSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setAppliedSearch('');
                    }}
                    className="px-2.5 py-1.5 text-xs text-[#475569] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F1F5F9]"
                  >
                    Xóa lọc
                  </button>
                )}
              </form>

              {!appliedSearch && (
                <div className="flex flex-wrap items-center gap-1 text-[11.5px]">
                  {breadcrumbs.map((b, i) => (
                    <React.Fragment key={b.id}>
                      {i > 0 && <ChevronRight className="w-3 h-3 text-[#94A3B8]" />}
                      <button
                        type="button"
                        onClick={() => setBreadcrumbs((prev) => prev.slice(0, i + 1))}
                        className="text-[#475569] hover:text-[#1D4ED8] font-medium truncate max-w-[160px]"
                      >
                        {b.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>

            {pendingSharePick && (
              <div className="p-3.5 bg-[#F0FDF4] border-b border-[#BBF7D0] space-y-2.5 shrink-0">
                <div className="flex items-start gap-2 text-xs text-[#166534]">
                  <Globe className="w-4 h-4 shrink-0 mt-0.5 text-[#15803D]" />
                  <p className="leading-relaxed">
                    <strong>{pendingSharePick.name}</strong> hiện đang ở chế độ riêng tư. Bạn có muốn tự động mở quyền{' '}
                    <strong>Bất kỳ ai có đường liên kết · Người xem (Viewer)</strong> trước khi gắn vào hồ sơ không?
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={sharingPick}
                    onClick={() => setPendingSharePick(null)}
                    className="px-2.5 py-1 text-[11.5px] font-medium text-[#475569] bg-white border border-[#CBD5E1] rounded-md"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={sharingPick}
                    onClick={() => {
                      if (pendingSharePick.webViewLink) {
                        onSelectLink(pendingSharePick.webViewLink, pendingSharePick.name);
                      }
                      setPendingSharePick(null);
                      onClose();
                    }}
                    className="px-2.5 py-1 text-[11.5px] font-medium text-[#334155] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md"
                  >
                    Giữ riêng tư &amp; Chọn
                  </button>
                  <button
                    type="button"
                    disabled={sharingPick}
                    onClick={() => void handleConfirmShareAndPick()}
                    className="px-3 py-1 text-[11.5px] font-semibold text-white bg-[#15803D] hover:bg-[#166534] disabled:opacity-50 rounded-md"
                  >
                    {sharingPick ? 'Đang mở quyền...' : 'Mở quyền xem & Chọn'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-[#F1F5F9]">
              {errorMsg && (
                <div className="m-3 p-3 text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                  {errorMsg}
                </div>
              )}

              {loading ? (
                <div className="py-12 text-center text-xs text-[#64748B]">
                  Đang tải danh sách Google Drive...
                </div>
              ) : files.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#64748B]">
                  Không tìm thấy thư mục hoặc tệp phù hợp.
                </div>
              ) : (
                files.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-2.5 hover:bg-[#F8FAFC] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {item.mimeType === DRIVE_FOLDER_MIME ? (
                        <Folder className="w-4 h-4 text-[#D97706] shrink-0" />
                      ) : item.mimeType.includes('spreadsheet') || item.mimeType.includes('excel') ? (
                        <FileSpreadsheet className="w-4 h-4 text-[#16A34A] shrink-0" />
                      ) : item.mimeType === 'application/pdf' ? (
                        <FileText className="w-4 h-4 text-[#DC2626] shrink-0" />
                      ) : (
                        <File className="w-4 h-4 text-[#64748B] shrink-0" />
                      )}

                      {item.isFolder ? (
                        <button
                          type="button"
                          onClick={() => {
                            setAppliedSearch('');
                            setSearchInput('');
                            setBreadcrumbs((prev) => [...prev, { id: item.id, name: item.name }]);
                          }}
                          className="text-xs font-medium text-[#0F172A] hover:text-[#1D4ED8] truncate text-left"
                          title="Mở thư mục"
                        >
                          {item.name}
                        </button>
                      ) : (
                        <span className="text-xs font-medium text-[#0F172A] truncate" title={item.name}>
                          {item.name}
                        </span>
                      )}

                      {item.isAnyoneViewer && (
                        <span
                          title="Đã chia sẻ: Bất kỳ ai có liên kết · Người xem"
                          className="inline-flex items-center text-[#15803D] shrink-0"
                        >
                          <Globe className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>

                    {item.webViewLink && (
                      <button
                        type="button"
                        onClick={() => handleChooseItem(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md shrink-0 transition-colors"
                      >
                        <Check className="w-3 h-3" />
                        <span>Chọn</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
