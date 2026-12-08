import React, { useEffect, useState } from 'react';
import { Check, Cloud, Eye, EyeOff, Trash2, X } from 'lucide-react';
import { GitHubConfig } from '../types';

interface GitHubConfigModalProps {
  isOpen: boolean;
  config: GitHubConfig;
  isConfigured: boolean;
  onClose: () => void;
  onSave: (nextConfig: GitHubConfig) => void;
  onClear: () => void;
}

export const GitHubConfigModal: React.FC<GitHubConfigModalProps> = ({
  isOpen,
  config,
  isConfigured,
  onClose,
  onSave,
  onClear,
}) => {
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [jobsPath, setJobsPath] = useState('database.json');
  const [suspensionsPath, setSuspensionsPath] = useState('data.json');
  const [showToken, setShowToken] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setOwner(config.owner || '');
    setRepo(config.repo || '');
    setToken(config.token || '');
    setJobsPath(config.jobsPath || 'database.json');
    setSuspensionsPath(config.suspensionsPath || 'data.json');
    setShowToken(false);
    setErrorMsg('');
  }, [isOpen, config]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOwner = owner.trim();
    const cleanRepo = repo.trim();
    const cleanToken = token.trim();
    const cleanJobsPath = jobsPath.trim() || 'database.json';
    const cleanSuspPath = suspensionsPath.trim() || 'data.json';

    if (!cleanOwner || !cleanRepo || !cleanToken) {
      setErrorMsg('Vui lòng nhập đầy đủ Tên tài khoản (Owner), Tên Repo và Personal Access Token.');
      return;
    }

    if (cleanJobsPath === cleanSuspPath) {
      setErrorMsg('Đường dẫn file Công việc và file Tạm ngưng phải khác nhau.');
      return;
    }

    onSave({
      owner: cleanOwner,
      repo: cleanRepo,
      token: cleanToken,
      jobsPath: cleanJobsPath,
      suspensionsPath: cleanSuspPath,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gh-config-title"
    >
      <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-4 h-4 text-[#1D4ED8]" />
            <h3 id="gh-config-title" className="text-base font-semibold text-[#0F172A]">
              Cài đặt đồng bộ GitHub (1 Repo chung)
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

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3.5 py-2.5 leading-relaxed">
            Cả hai danh sách lưu chung trên một kho GitHub với hai tệp JSON riêng biệt.
            Token chỉ lưu cục bộ trên trình duyệt máy tính này và không gửi qua máy chủ trung gian.
          </p>

          {errorMsg && (
            <div className="px-3.5 py-2.5 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Tài khoản GitHub (Owner) <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder="vd: nguyenvana"
                required
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Tên Kho Lưu Trữ (Repo) <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="vd: ql-khachhang"
                required
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#334155] mb-1.5">
              Personal Access Token (PAT) <span className="text-[#DC2626]">*</span>
            </label>
            <div className="relative">
              <input
                type={showToken ? 'text' : 'password'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                required
                className="w-full pl-3 pr-10 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? 'Ẩn token' : 'Hiện token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A]"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                File Công Việc & KH
              </label>
              <input
                type="text"
                value={jobsPath}
                onChange={(e) => setJobsPath(e.target.value)}
                placeholder="database.json"
                className="w-full px-3 py-2 text-[13px] font-mono bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                File Công Ty Tạm Ngưng
              </label>
              <input
                type="text"
                value={suspensionsPath}
                onChange={(e) => setSuspensionsPath(e.target.value)}
                placeholder="data.json"
                className="w-full px-3 py-2 text-[13px] font-mono bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
            <div>
              {isConfigured && (
                <button
                  type="button"
                  onClick={onClear}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] rounded-lg transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Ngắt kết nối
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                Lưu & Kết nối
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
