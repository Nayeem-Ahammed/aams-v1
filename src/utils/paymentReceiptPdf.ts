import { jsPDF } from 'jspdf';
import type { PaymentReceipt } from '../data/types';

export interface PaymentReceiptPdfInput {
  receipt: PaymentReceipt;
  cycleName: string;
  applicantPhone?: string;
  logoUrl: string;
  applicantPhotoUrl?: string | null;
  formattedDate: string;
  formattedPaidAt: string;
  amountInWords: string;
}

async function loadImageAsPngDataUrl(
  src: string,
  cover?: { width: number; height: number }
): Promise<string | null> {
  if (!src || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), 4000);

    const img = new Image();
    if (
      src.startsWith('http') &&
      typeof window !== 'undefined' &&
      !src.startsWith(window.location.origin)
    ) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      try {
        if (!img.naturalWidth || !img.naturalHeight) {
          finish(null);
          return;
        }
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }

        if (cover) {
          const scaleFactor = 4;
          const targetW = Math.round(cover.width * scaleFactor);
          const targetH = Math.round(cover.height * scaleFactor);
          canvas.width = targetW;
          canvas.height = targetH;

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetW, targetH);

          const srcRatio = img.naturalWidth / img.naturalHeight;
          const dstRatio = targetW / targetH;
          let sx = 0;
          let sy = 0;
          let sw = img.naturalWidth;
          let sh = img.naturalHeight;

          if (srcRatio > dstRatio) {
            sw = img.naturalHeight * dstRatio;
            sx = (img.naturalWidth - sw) / 2;
          } else {
            sh = img.naturalWidth / dstRatio;
            sy = (img.naturalHeight - sh) / 2;
          }

          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
        } else {
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          ctx.drawImage(img, 0, 0);
        }

        finish(canvas.toDataURL('image/png'));
      } catch {
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = src;
  });
}

function formatAmount(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function drawDottedLine(
  doc: jsPDF,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: [number, number, number] = [100, 116, 139]
): void {
  doc.setDrawColor(...color);
  doc.setLineWidth(0.25);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const step = 1.6;
  const count = Math.floor(len / step);
  for (let i = 0; i < count; i += 2) {
    const t1 = (i * step) / len;
    const t2 = Math.min(1, ((i + 0.8) * step) / len);
    doc.line(x1 + dx * t1, y1 + dy * t1, x1 + dx * t2, y1 + dy * t2);
  }
}

function drawTiltedStamp(
  doc: jsPDF,
  cx: number,
  cy: number,
  width: number,
  height: number,
  angleDeg: number,
  label: string
): void {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = width / 2;
  const hh = height / 2;

  const rotatePt = (x: number, y: number): [number, number] => [
    cx + x * cos - y * sin,
    cy + x * sin + y * cos,
  ];

  const p1 = rotatePt(-hw, -hh);
  const p2 = rotatePt(hw, -hh);
  const p3 = rotatePt(hw, hh);
  const p4 = rotatePt(-hw, hh);

  doc.setDrawColor(11, 93, 59);
  doc.setLineWidth(0.75);
  doc.line(p1[0], p1[1], p2[0], p2[1]);
  doc.line(p2[0], p2[1], p3[0], p3[1]);
  doc.line(p3[0], p3[1], p4[0], p4[1]);
  doc.line(p4[0], p4[1], p1[0], p1[1]);

  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(11, 93, 59);
  doc.text(label, cx, cy + 1.5, {
    align: 'center',
    angle: -angleDeg,
  });
}

export async function downloadPaymentReceiptPdf(
  input: PaymentReceiptPdfInput
): Promise<void> {
  const {
    receipt,
    cycleName,
    applicantPhone,
    logoUrl,
    applicantPhotoUrl,
    formattedDate,
    formattedPaidAt,
    amountInWords,
  } = input;

  const [logoPng, photoPng] = await Promise.all([
    loadImageAsPngDataUrl(logoUrl),
    applicantPhotoUrl
      ? loadImageAsPngDataUrl(applicantPhotoUrl, { width: 78, height: 94 })
      : Promise.resolve(null),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // Colors
  const INK: [number, number, number] = [20, 33, 61]; // #14213d
  const ACCENT: [number, number, number] = [11, 93, 59]; // #0b5d3b
  const TINT_BG: [number, number, number] = [241, 247, 244]; // #f1f7f4
  const TINT_BORDER: [number, number, number] = [191, 211, 200]; // #bfd3c8
  const MUTED: [number, number, number] = [82, 96, 117]; // #526075
  const BORDER_MUTED: [number, number, number] = [184, 196, 212]; // #b8c4d4

  // Outer Card Border (12mm margin around A4)
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.7);
  doc.rect(12, 12, 186, 273);

  const left = 20;
  const right = 190;
  const width = right - left;

  // 1. Header Row: CoU Logo + Title + Applicant Photo
  if (logoPng) {
    doc.addImage(logoPng, 'PNG', left, 19, 24, 24);
  } else {
    doc.setFillColor(...ACCENT);
    doc.circle(left + 12, 31, 11, 'F');
    doc.setFont('times', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(255, 255, 255);
    doc.text('CoU', left + 12, 32.5, { align: 'center' });
  }

  doc.setFont('times', 'bold');
  doc.setFontSize(21);
  doc.setTextColor(...ACCENT);
  doc.text('Comilla University', 105, 28, { align: 'center' });

  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text(`Undergraduate Admission Test ${cycleName}`, 105, 35.5, {
    align: 'center',
  });

  // Applicant Photo Box (top-right)
  const photoX = right - 22;
  const photoY = 18;
  const photoW = 22;
  const photoH = 26.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.4);
  doc.rect(photoX, photoY, photoW, photoH, 'FD');

  if (photoPng) {
    doc.addImage(photoPng, 'PNG', photoX + 0.3, photoY + 0.3, photoW - 0.6, photoH - 0.6);
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text('Photo', photoX + photoW / 2, photoY + photoH / 2 + 1, {
      align: 'center',
    });
  }

  // Header bottom border
  doc.setDrawColor(...ACCENT);
  doc.setLineWidth(0.55);
  doc.line(left, 48, right, 48);

  // 2. Center Title Badge
  doc.setDrawColor(...ACCENT);
  doc.setFillColor(255, 255, 255);
  doc.setLineWidth(0.5);
  doc.roundedRect(79, 53, 52, 8.5, 4.25, 4.25, 'FD');
  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...ACCENT);
  doc.text('Payment Receipt', 105, 58.6, { align: 'center' });

  // 3. Meta Row
  doc.setDrawColor(...BORDER_MUTED);
  doc.setLineWidth(0.35);
  doc.line(left, 67, right, 67);
  doc.line(left, 76, right, 76);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...INK);
  doc.text('Receipt No :', left + 2, 72.8);
  doc.setTextColor(...ACCENT);
  doc.text(receipt.invoiceNo, left + 24, 72.8);

  const dateLabelWidth = doc.getTextWidth('Date : ');
  const dateValWidth = doc.getTextWidth(formattedDate);
  const dateStartX = right - 2 - dateValWidth - dateLabelWidth;
  doc.setTextColor(...INK);
  doc.text('Date :', dateStartX, 72.8);
  doc.setTextColor(...ACCENT);
  doc.text(formattedDate, right - 2, 72.8, { align: 'right' });

  // 4. Applicant Details (2 Columns)
  const col1X = left;
  const col1ValX = left + 28;
  const col1End = 101;
  const col2X = 109;
  const col2ValX = 127;
  const col2End = right;

  const drawApplicantRow = (
    x: number,
    valX: number,
    endX: number,
    y: number,
    label: string,
    value: string,
    boldValue = true
  ) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    doc.text(label, x, y);
    doc.text(':', valX - 3.5, y);

    doc.setFont('helvetica', boldValue ? 'bold' : 'normal');
    const maxW = endX - valX;
    const clipped = doc.splitTextToSize(value, maxW)[0] || value;
    doc.text(clipped, valX, y);
    drawDottedLine(doc, x, y + 2.2, endX, y + 2.2);
  };

  drawApplicantRow(col1X, col1ValX, col1End, 85, 'Candidate', receipt.applicantName, true);
  drawApplicantRow(col1X, col1ValX, col1End, 94, 'Application No', receipt.applicationNo, true);

  drawApplicantRow(
    col2X,
    col2ValX,
    col2End,
    85,
    'Unit',
    `Unit ${receipt.unitCode} (${receipt.programName})`,
    true
  );
  drawApplicantRow(col2X, col2ValX, col2End, 94, 'Mobile', applicantPhone || '—', false);

  // 5. Payment Details Box
  const boxY = 105;
  const boxH = 88;
  doc.setFillColor(...TINT_BG);
  doc.setDrawColor(...TINT_BORDER);
  doc.setLineWidth(0.45);
  doc.roundedRect(left, boxY, width, boxH, 1.5, 1.5, 'FD');

  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...ACCENT);
  doc.text('Payment Details', left + 6, boxY + 9);
  doc.setDrawColor(...TINT_BORDER);
  doc.setLineWidth(0.35);
  doc.line(left + 6, boxY + 11.5, right - 6, boxY + 11.5);

  const metaRows: Array<[string, string, boolean]> = [
    ['Transaction ID', receipt.transactionId, true],
    ['Payment Method', receipt.method, false],
    ['Date & Time', formattedPaidAt, false],
    ['Description', `Application Fee - Unit ${receipt.unitCode}`, false],
  ];

  metaRows.forEach(([label, val, mono], idx) => {
    const ry = boxY + 18.5 + idx * 7;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    doc.text(label, left + 6, ry);
    doc.text(':', left + 39, ry);
    doc.setFont(mono ? 'courier' : 'helvetica', mono ? 'bold' : 'normal');
    doc.text(val, left + 43, ry);
  });

  // Fee Breakdown Mini-Table
  const feeX = left + 6;
  const feeEndX = left + 112;
  const drawFeeRow = (
    y: number,
    label: string,
    amountText: string,
    isTotal = false
  ) => {
    doc.setFont('helvetica', isTotal ? 'bold' : 'normal');
    doc.setFontSize(isTotal ? 10.5 : 9.5);
    doc.setTextColor(...(isTotal ? ACCENT : INK));

    doc.text(label, feeX, y);
    const labelW = doc.getTextWidth(label);
    const amountW = doc.getTextWidth(amountText);
    doc.text(amountText, feeEndX, y, { align: 'right' });

    const dotStart = feeX + labelW + 2.5;
    const dotEnd = feeEndX - amountW - 2.5;
    if (dotEnd > dotStart + 4) {
      drawDottedLine(
        doc,
        dotStart,
        y - 0.8,
        dotEnd,
        y - 0.8,
        isTotal ? ACCENT : [100, 116, 139]
      );
    }
  };

  drawFeeRow(boxY + 51, 'Application Fee', formatAmount(receipt.amount), false);
  drawFeeRow(boxY + 58, 'Service Charge', '0.00', false);

  doc.setDrawColor(...INK);
  doc.setLineWidth(0.35);
  doc.line(feeX, boxY + 61.5, feeEndX, boxY + 61.5);
  drawFeeRow(boxY + 67, 'Total Paid', `BDT ${formatAmount(receipt.amount)}`, true);

  // Amount in words
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  const wordsLines = doc.splitTextToSize(`In words: ${amountInWords}`, 115);
  doc.text(wordsLines, feeX, boxY + 76);

  // Tilted PAID Stamp
  drawTiltedStamp(doc, right - 24, boxY + 72, 30, 11, -7, receipt.status || 'PAID');

  // 6. Footer Row: Verification Box + Authorized Signature
  const footerY = 236;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.35);
  doc.roundedRect(left, footerY, 64, 21, 1, 1, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...ACCENT);
  doc.text('PAYMENT VERIFICATION', left + 4, footerY + 5.5);

  doc.setFont('courier', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...INK);
  doc.text(`Receipt: ${receipt.invoiceNo}`, left + 4, footerY + 11.5);
  doc.text(`TXN ID: ${receipt.transactionId}`, left + 4, footerY + 17);

  // Signature block
  const sigX1 = right - 56;
  const sigCenter = right - 28;
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.35);
  doc.line(sigX1, footerY + 10, right, footerY + 10);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...INK);
  doc.text('Authorized Signature', sigCenter, footerY + 15, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text('Admission Office, Comilla University', sigCenter, footerY + 19.5, {
    align: 'center',
  });

  // 7. Bottom Computer-Generated Note
  doc.setDrawColor(...BORDER_MUTED);
  doc.setLineWidth(0.35);
  doc.line(left, 266, right, 266);

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.3);
  doc.setTextColor(...MUTED);
  doc.text(
    'This is a computer-generated receipt. Keep it with your admit card. The application fee is non-refundable.',
    105,
    272,
    { align: 'center' }
  );

  doc.save(`Payment-Receipt-${receipt.invoiceNo}.pdf`);
}
