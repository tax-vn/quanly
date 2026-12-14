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

let xlsxPromise: Promise<typeof import('xlsx')> | null = null;
function loadXlsx(): Promise<typeof import('xlsx')> {
  if (!xlsxPromise) {
    xlsxPromise = import('xlsx');
  }
  return xlsxPromise;
}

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

export async function exportJobsToExcel(jobs: JobRecord[]): Promise<void> {
  const XLSX = await loadXlsx();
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

export async function exportSuspensionsToExcel(items: SuspensionRecord[]): Promise<void> {
  const XLSX = await loadXlsx();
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

function getPeriodSourceLabel(source: 'noi_dung' | 'ghi_chu' | 'both' | 'none'): string {
  switch (source) {
    case 'noi_dung':
      return 'Nội dung CV';
    case 'ghi_chu':
      return 'Ghi chú';
    case 'both':
      return 'Nội dung CV & Ghi chú';
    default:
      return 'Chưa tìm thấy';
  }
}

export async function exportSuspensionReportToExcel(
  summaries: import('./suspensionStats').SuspensionCompanySummary[],
  options?: { singleMst?: string }
): Promise<void> {
  const XLSX = await loadXlsx();
  const totalPeriods = summaries.reduce((sum, item) => sum + item.jobCount, 0);
  const totalFee = summaries.reduce((sum, item) => sum + item.totalFee, 0);
  const totalDaysSum = summaries.reduce((sum, item) => sum + item.totalDays, 0);

  // --- SHEET 1: TỔNG HỢP THEO MÃ SỐ THUẾ ---
  const summaryRows: Array<Record<string, string | number>> = summaries.map((group, idx) => {
    const warnings: string[] = [];
    if (group.expiryAlert.level === 'expired') warnings.push(`Cần LH: ${group.expiryAlert.label}`);
    if (group.expiryAlert.level === 'expiring_soon') warnings.push(`Cần LH: ${group.expiryAlert.label}`);
    if (group.isTwoYearsOrMore) warnings.push('Liên tục đạt/vượt mốc 2 năm');
    if (group.isNonContinuous) warnings.push(`Không liên tục (${group.chains.length} chuỗi)`);
    if (group.hasUnknownPeriod) warnings.push('Có đợt chưa rõ thời gian');
    if (group.hasYearEstimate) warnings.push('Có đợt ước tính theo năm');
    if (group.hasMissingLinks) warnings.push('Có hồ sơ chưa gắn link');

    const latestLinkDisplay = group.latestLink
      ? group.latestLink.label
        ? `${group.latestLink.label} (${group.latestLink.url})`
        : group.latestLink.url
      : '';

    const allLinksText = group.allLinks
      .map((l) => (l.label ? `${l.label}: ${l.url}` : l.url))
      .join('\n');

    return {
      STT: idx + 1,
      'Mã Số Thuế': group.mst || '(Chưa có MST)',
      'Tên Công Ty': group.ten_cty,
      'Khách Hàng': group.ten_khach || '',
      'Số Điện Thoại': group.fone || '',
      'Số Đợt Tạm Ngưng': group.jobCount,
      'Tính Liên Tục': group.continuityLabel,
      'Các Giai Đoạn Tạm Ngưng': group.periodsSummaryLabel,
      'Các Khoảng Hoạt Động Xen Giữa': group.gapsSummaryLabel || '—',
      'Tổng Thời Gian Lũy Kế': group.totalDurationLabel,
      'Tổng Số Ngày Lũy Kế': group.totalDays,
      'Chuỗi Liên Tục Dài Nhất': group.longestContinuousDurationLabel,
      'Số Ngày Liên Tục Dài Nhất': group.longestContinuousDays,
      'Tình Trạng Hiện Tại': group.timelineStatusLabel,
      'Cảnh Báo Hết Hạn': group.expiryAlert.label,
      'Tổng Phí (VNĐ)': group.totalFee,
      'Link Hồ Sơ Mới Nhất': latestLinkDisplay,
      'Tất Cả Link Tải File': allLinksText,
      'Lưu Ý / Cảnh Báo': warnings.join('; '),
    };
  });

  summaryRows.push({
    STT: '',
    'Mã Số Thuế': 'TỔNG CỘNG',
    'Tên Công Ty': `${summaries.length} doanh nghiệp`,
    'Khách Hàng': '',
    'Số Điện Thoại': '',
    'Số Đợt Tạm Ngưng': totalPeriods,
    'Tính Liên Tục': '',
    'Các Giai Đoạn Tạm Ngưng': '',
    'Các Khoảng Hoạt Động Xen Giữa': '',
    'Tổng Thời Gian Lũy Kế': '',
    'Tổng Số Ngày Lũy Kế': totalDaysSum,
    'Chuỗi Liên Tục Dài Nhất': '',
    'Số Ngày Liên Tục Dài Nhất': '',
    'Tình Trạng Hiện Tại': '',
    'Cảnh Báo Hết Hạn': '',
    'Tổng Phí (VNĐ)': totalFee,
    'Link Hồ Sơ Mới Nhất': '',
    'Tất Cả Link Tải File': '',
    'Lưu Ý / Cảnh Báo': '',
  });

  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  summarySheet['!cols'] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 36 },
    { wch: 20 },
    { wch: 14 },
    { wch: 16 },
    { wch: 24 },
    { wch: 42 },
    { wch: 32 },
    { wch: 22 },
    { wch: 18 },
    { wch: 22 },
    { wch: 20 },
    { wch: 22 },
    { wch: 24 },
    { wch: 16 },
    { wch: 42 },
    { wch: 46 },
    { wch: 38 },
  ];

  // Attach clickable hyperlinks to column 16 ('Link Hồ Sơ Mới Nhất')
  const SUMMARY_LINK_COL = 16;
  summaries.forEach((group, idx) => {
    if (!group.latestLink?.url) return;
    const cellAddr = XLSX.utils.encode_cell({ r: idx + 1, c: SUMMARY_LINK_COL });
    const cell = summarySheet[cellAddr];
    if (cell) {
      cell.l = {
        Target: group.latestLink.url,
        Tooltip: `Mở hồ sơ: ${group.latestLink.url}`,
      };
    }
  });

  // --- SHEET 2: CHI TIẾT TỪNG ĐỢT TẠM NGƯNG KÈM LINK TẢI FILE ---
  const detailItems = summaries.flatMap((group) =>
    group.jobs.map((item) => ({ group, item }))
  );
  const maxLinksPerJob = Math.max(
    1,
    ...detailItems.map(({ item }) => item.links.length)
  );

  const detailRows: Array<Record<string, string | number>> = detailItems.map(
    ({ group, item }, idx) => {
      const baseRow: Record<string, string | number> = {
        STT: idx + 1,
        'Mã Số Thuế': group.mst || '(Chưa có MST)',
        'Tên Công Ty': item.job.ten_cty || group.ten_cty,
        'Khách Hàng': item.job.ten_khach || group.ten_khach || '',
        'Loại Hồ Sơ': item.job.loai_hs || '',
        'Thuộc Chuỗi': item.chainIndex ? `Chuỗi ${item.chainIndex}` : 'Chưa rõ',
        'Liên Tiếp / Gián Đoạn So Với Đợt Trước': item.relationToPrevLabel || '—',
        'Tiến Độ': item.progress,
        'Ngày Nhận': formatDateDisplay(item.job.ngay_nhan),
        'Ngày Trả KQ': formatDateDisplay(item.job.ngay_kt),
        'Nội Dung Công Việc': item.job.noi_dung || '',
        'Ghi Chú': item.job.ghi_chu || '',
        'Thời Gian Tạm Ngưng': item.period.periodLabel,
        'Thời Lượng Đợt': item.period.durationLabel,
        'Số Ngày Đợt': item.period.totalDays,
        'Cách Nhận Diện': `${item.period.precisionLabel} (${getPeriodSourceLabel(
          item.period.source
        )})`,
        'Phí (VNĐ)': item.fee,
      };

      for (let i = 0; i < maxLinksPerJob; i++) {
        const colName = maxLinksPerJob === 1 ? 'Link Tải Hồ Sơ' : `Link Tải Hồ Sơ ${i + 1}`;
        const link = item.links[i];
        baseRow[colName] = link
          ? link.label
            ? `${link.label} (${link.url})`
            : link.url
          : '';
      }

      return baseRow;
    }
  );

  const detailSheet = XLSX.utils.json_to_sheet(detailRows);
  const linkCols = Array.from({ length: maxLinksPerJob }, () => ({ wch: 44 }));
  detailSheet['!cols'] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 36 },
    { wch: 20 },
    { wch: 20 },
    { wch: 13 },
    { wch: 34 },
    { wch: 15 },
    { wch: 13 },
    { wch: 13 },
    { wch: 34 },
    { wch: 28 },
    { wch: 28 },
    { wch: 18 },
    { wch: 13 },
    { wch: 28 },
    { wch: 15 },
    ...linkCols,
  ];

  // Attach clickable hyperlinks to every file link column (starting at column index 17)
  const LINK_START_COL = 17;
  detailItems.forEach(({ item }, rowIdx) => {
    item.links.forEach((link, linkIdx) => {
      const cellAddr = XLSX.utils.encode_cell({
        r: rowIdx + 1,
        c: LINK_START_COL + linkIdx,
      });
      const cell = detailSheet[cellAddr];
      if (cell) {
        cell.l = {
          Target: link.url,
          Tooltip: link.label ? `${link.label} · ${link.url}` : link.url,
        };
      }
    });
  });

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Tong_Hop_MST');
  XLSX.utils.book_append_sheet(workbook, detailSheet, 'Chi_Tiet_Tam_Ngung');

  const safeMst = options?.singleMst
    ? options.singleMst.replace(/[^a-zA-Z0-9_-]/g, '')
    : '';
  const filename = safeMst
    ? `bao_cao_tam_ngung_${safeMst}_${getTodayStamp()}.xlsx`
    : `bao_cao_thong_ke_tam_ngung_${getTodayStamp()}.xlsx`;

  XLSX.writeFile(workbook, filename);
}

