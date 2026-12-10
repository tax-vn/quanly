import * as XLSX from 'xlsx';
import { JobRecord, SuspensionRecord } from '../types';
import {
  formatDateDisplay,
  getDeadlineInfo,
  getEffectiveProgress,
  getJobDebtInfo,
  getJobLinks,
  getTodayStamp,
  parseFee,
} from './formatters';

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportJsonBackup<T>(data: T[], prefix: string): void {
  const jsonStr = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, `${prefix}_${getTodayStamp()}.json`);
}

export function exportJobsToExcel(jobs: JobRecord[]): void {
  const totalFee = jobs.reduce((sum, item) => sum + parseFee(item.phi), 0);
  const totalRemainingDebt = jobs.reduce(
    (sum, item) => sum + getJobDebtInfo(item).remainingDebt,
    0
  );

  const rows: Array<Record<string, string | number>> = jobs.map((row, idx) => {
    const debt = getJobDebtInfo(row);
    const linksText = getJobLinks(row)
      .map((item) => (item.label ? `${item.label}: ${item.url}` : item.url))
      .join(' | ');
    return {
      STT: idx + 1,
      'Mã Số Thuế': row.mst || '',
      'Tên Công Ty': row.ten_cty || '',
      'Khách Hàng': row.ten_khach || '',
      'Số Điện Thoại': row.fone || '',
      'Nhân Viên': row.nhan_vien || '',
      'Loại Hồ Sơ': row.loai_hs || '',
      'Tiến Độ': getEffectiveProgress(row),
      'Cảnh Báo Hạn': getDeadlineInfo(row).label,
      'Ngày Nhận': formatDateDisplay(row.ngay_nhan),
      'Ngày Trả KQ': formatDateDisplay(row.ngay_kt),
      'Nội Dung Công Việc': row.noi_dung || '',
      'Số Tiền Phí (VNĐ)': parseFee(row.phi),
      'Đã Thu (VNĐ)': debt.paidAmount,
      'Còn Nợ (VNĐ)': debt.remainingDebt,
      'Ngày Thu': formatDateDisplay(row.ngay_thu),
      'Ghi Chú Công Nợ': row.ghi_chu_no || '',
      'Ghi Chú': row.ghi_chu || '',
      'Link Hồ Sơ': linksText,
    };
  });

  rows.push({
    STT: '',
    'Mã Số Thuế': 'TỔNG CỘNG',
    'Tên Công Ty': `${jobs.length} hồ sơ`,
    'Khách Hàng': '',
    'Số Điện Thoại': '',
    'Nhân Viên': '',
    'Loại Hồ Sơ': '',
    'Tiến Độ': '',
    'Cảnh Báo Hạn': '',
    'Ngày Nhận': '',
    'Ngày Trả KQ': '',
    'Nội Dung Công Việc': '',
    'Số Tiền Phí (VNĐ)': totalFee,
    'Đã Thu (VNĐ)': '',
    'Còn Nợ (VNĐ)': totalRemainingDebt,
    'Ngày Thu': '',
    'Ghi Chú Công Nợ': '',
    'Ghi Chú': '',
    'Link Hồ Sơ': '',
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 6 },
    { wch: 15 },
    { wch: 34 },
    { wch: 20 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 15 },
    { wch: 16 },
    { wch: 13 },
    { wch: 13 },
    { wch: 36 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 13 },
    { wch: 24 },
    { wch: 24 },
    { wch: 28 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'CongViec_KhachHang');
  XLSX.writeFile(workbook, `cong_viec_khach_hang_${getTodayStamp()}.xlsx`);
}

export function exportJobsToCsv(jobs: JobRecord[]): void {
  const headers = [
    'STT',
    'Mã Số Thuế',
    'Tên Công Ty',
    'Khách Hàng',
    'Số Điện Thoại',
    'Nhân Viên',
    'Loại Hồ Sơ',
    'Tiến Độ',
    'Cảnh Báo Hạn',
    'Ngày Nhận',
    'Ngày Trả KQ',
    'Nội Dung Công Việc',
    'Số Tiền Phí (VNĐ)',
    'Đã Thu (VNĐ)',
    'Còn Nợ (VNĐ)',
    'Ngày Thu',
    'Ghi Chú Công Nợ',
    'Ghi Chú',
    'Link Hồ Sơ',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  jobs.forEach((row, idx) => {
    const debt = getJobDebtInfo(row);
    const linksText = getJobLinks(row)
      .map((item) => (item.label ? `${item.label}: ${item.url}` : item.url))
      .join(' | ');
    lines.push(
      [
        idx + 1,
        row.mst || '',
        row.ten_cty || '',
        row.ten_khach || '',
        row.fone || '',
        row.nhan_vien || '',
        row.loai_hs || '',
        getEffectiveProgress(row),
        getDeadlineInfo(row).label,
        formatDateDisplay(row.ngay_nhan),
        formatDateDisplay(row.ngay_kt),
        row.noi_dung || '',
        parseFee(row.phi),
        debt.paidAmount,
        debt.remainingDebt,
        formatDateDisplay(row.ngay_thu),
        row.ghi_chu_no || '',
        row.ghi_chu || '',
        linksText,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  // Add UTF-8 BOM for proper Vietnamese rendering in Excel
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  downloadBlob(blob, `cong_viec_khach_hang_${getTodayStamp()}.csv`);
}

export function exportSuspensionsToExcel(items: SuspensionRecord[]): void {
  const totalFee = items.reduce((sum, item) => sum + parseFee(item.phi), 0);

  const rows: Array<Record<string, string | number>> = items.map((row, idx) => ({
    STT: idx + 1,
    ID: row.id || '',
    Box: row.box || '',
    'Mã Số Thuế': row.mst || '',
    'Tên Công Ty': row.ten_cty || '',
    Khách: row.khach || '',
    SĐT: row.sdt || '',
    Ngày: formatDateDisplay(row.ngay),
    'Phí (VNĐ)': parseFee(row.phi),
    'Ghi Chú': row.ghichu || '',
    'Trạng Thái': row.trangthai || '',
  }));

  rows.push({
    STT: '',
    ID: '',
    Box: '',
    'Mã Số Thuế': 'TỔNG CỘNG',
    'Tên Công Ty': `${items.length} doanh nghiệp`,
    Khách: '',
    SĐT: '',
    Ngày: '',
    'Phí (VNĐ)': totalFee,
    'Ghi Chú': '',
    'Trạng Thái': '',
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 6 },
    { wch: 10 },
    { wch: 10 },
    { wch: 15 },
    { wch: 36 },
    { wch: 20 },
    { wch: 14 },
    { wch: 13 },
    { wch: 16 },
    { wch: 28 },
    { wch: 22 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'CongTy_TamNgung');
  XLSX.writeFile(workbook, `cong_ty_tam_ngung_${getTodayStamp()}.xlsx`);
}

export function exportSuspensionsToCsv(items: SuspensionRecord[]): void {
  const headers = [
    'STT',
    'ID',
    'Box',
    'Mã Số Thuế',
    'Tên Công Ty',
    'Khách',
    'SĐT',
    'Ngày',
    'Phí (VNĐ)',
    'Ghi Chú',
    'Trạng Thái',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  items.forEach((row, idx) => {
    lines.push(
      [
        idx + 1,
        row.id || '',
        row.box || '',
        row.mst || '',
        row.ten_cty || '',
        row.khach || '',
        row.sdt || '',
        formatDateDisplay(row.ngay),
        parseFee(row.phi),
        row.ghichu || '',
        row.trangthai || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  downloadBlob(blob, `cong_ty_tam_ngung_${getTodayStamp()}.csv`);
}
