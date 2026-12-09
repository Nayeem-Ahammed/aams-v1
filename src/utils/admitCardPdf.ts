import { jsPDF } from 'jspdf';

export const ADMIT_CARD_BENGALI_INSTRUCTIONS: ReadonlyArray<string> = [
  '১। অনলাইনে প্রদত্ত প্রবেশপত্র অবশ্যই A4 সাইজের অফসেট কাগজে কালার প্রিন্ট করে আনতে হবে।',
  '২। পরীক্ষার্থীকে অবশ্যই তার জন্য নির্ধারিত পরীক্ষা কেন্দ্রের নির্দিষ্ট কক্ষের নির্ধারিত আসনে পরীক্ষা দিতে হবে। পরীক্ষার্থীরা পরীক্ষার একদিন পূর্বে প্রবেশপত্রের উপরে অবস্থিত QR কোড স্ক্যান করে আসন দেখতে পারবে।',
  '৩। পরীক্ষা আরম্ভ হওয়ার অন্তত ৩০ মিনিট পূর্বে পরীক্ষার্থীকে পরীক্ষা কেন্দ্রে উপস্থিত হতে হবে। পরীক্ষা আরম্ভ হওয়ার ১৫ মিনিট পর পরীক্ষা কেন্দ্রে প্রবেশ করতে দেওয়া হবে না।',
  '৪। উত্তরপত্রে সকল প্রকার লেখার কাজে কালো কালির বল পয়েন্ট কলম ব্যবহার করতে হবে।',
  '৫। ভর্তি পরীক্ষার সময় পরীক্ষার্থীকে প্রবেশপত্র এবং উচ্চ মাধ্যমিকের মূল রেজিস্ট্রেশন কার্ড অবশ্যই সঙ্গে আনতে হবে।',
  '৬। ক্যালকুলেটর, স্মার্ট ওয়াচ, মেমোরি যুক্ত ঘড়ি, মোবাইল ফোন, ব্লু-টুথ বা টেলিযোগাযোগ করা যায় এরূপ কোন ইলেকট্রনিক ডিভাইস পরীক্ষার হলে ব্যবহার সম্পূর্ণভাবে নিষিদ্ধ। পরীক্ষা চলাকালীন সময়ে পরীক্ষার হলে কোন পরীক্ষার্থীর নিকট এরূপ কিছু পাওয়া গেলে বিধি অনুযায়ী ব্যবস্থা গ্রহণ করা হবে।',
  '৭। বিভিন্ন স্তরে সংগৃহীত আবেদনকারীর ছবি বায়োমেট্রিক ভেরিফিকেশনে ব্যবহার করা হবে। ভেরিফিকেশনে কোন প্রকার অসঙ্গতি পাওয়া গেলে আবেদনকারীর আবেদন বাতিল করা হবে।',
];

export interface AdmitCardPdfInput {
  cycleName: string;
  unitCode: string;
  programName: string;
  rollNumber: string;
  applicationNo: string;
  applicantName: string;
  fatherName: string;
  motherName: string;
  quota: string;
  dateTime: string;
  examHall: string;
  seatNumber?: number | null;
  logoUrl: string;
  photoUrl?: string | null;
  signatureUrl?: string | null;
  fallbackInstructions: ReadonlyArray<string>;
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

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function renderBengaliInstructionsToPng(
  targetWidthMm: number,
  maxHeightMm: number
): { dataUrl: string; heightMm: number } | null {
  if (typeof document === 'undefined') return null;

  const pxPerMm = 8; // ~203 DPI sharp crisp text
  const canvasWidth = Math.round(targetWidthMm * pxPerMm);
  const headingFontPx = 30;
  const bodyFontPx = 22.5;
  const bodyLineHeight = 32;
  const itemGap = 11;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return null;

  mCtx.font = `${bodyFontPx}px "Noto Sans Bengali", system-ui, sans-serif`;
  const wrappedParagraphs = ADMIT_CARD_BENGALI_INSTRUCTIONS.map((text) =>
    wrapCanvasText(mCtx, text, canvasWidth - 4)
  );

  const totalBodyLines = wrappedParagraphs.reduce((acc, lines) => acc + lines.length, 0);
  const totalHeightPx =
    headingFontPx +
    22 +
    totalBodyLines * bodyLineHeight +
    (wrappedParagraphs.length - 1) * itemGap +
    12;

  const naturalHeightMm = totalHeightPx / pxPerMm;
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = totalHeightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Heading
  ctx.font = `700 ${headingFontPx}px "Noto Serif Bengali", Georgia, serif`;
  ctx.fillStyle = '#0b5d3b';
  ctx.textBaseline = 'top';
  ctx.fillText('নির্দেশাবলী', 0, 2);

  // Body lines
  ctx.font = `400 ${bodyFontPx}px "Noto Sans Bengali", system-ui, sans-serif`;
  ctx.fillStyle = '#14213d';
  let cursorY = headingFontPx + 18;

  for (const lines of wrappedParagraphs) {
    for (const line of lines) {
      ctx.fillText(line, 0, cursorY);
      cursorY += bodyLineHeight;
    }
    cursorY += itemGap;
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    heightMm: Math.min(maxHeightMm, naturalHeightMm),
  };
}

export async function downloadAdmitCardPdf(input: AdmitCardPdfInput): Promise<void> {
  const [logoPng, photoPng, signaturePng] = await Promise.all([
    loadImageAsPngDataUrl(input.logoUrl),
    input.photoUrl
      ? loadImageAsPngDataUrl(input.photoUrl, { width: 92, height: 112 })
      : Promise.resolve(null),
    input.signatureUrl ? loadImageAsPngDataUrl(input.signatureUrl) : Promise.resolve(null),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const INK: [number, number, number] = [20, 33, 61];
  const ACCENT: [number, number, number] = [11, 93, 59];
  const MUTED: [number, number, number] = [82, 96, 117];
  const BORDER_MUTED: [number, number, number] = [184, 196, 212];

  // Outer Card Border
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.7);
  doc.rect(12, 12, 186, 273);

  const left = 20;
  const right = 190;
  const contentWidth = right - left;

  // 1. Header Row
  if (logoPng) {
    doc.addImage(logoPng, 'PNG', left, 18, 24, 24);
  } else {
    doc.setFillColor(...ACCENT);
    doc.circle(left + 12, 30, 11, 'F');
    doc.setFont('times', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(255, 255, 255);
    doc.text('CoU', left + 12, 31.5, { align: 'center' });
  }

  doc.setFont('times', 'bold');
  doc.setFontSize(21);
  doc.setTextColor(...ACCENT);
  doc.text('Comilla University', 105, 27, { align: 'center' });

  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text(`Undergraduate Admission Test ${input.cycleName}`, 105, 34.5, {
    align: 'center',
  });

  // Applicant Photo Box
  const photoW = 24;
  const photoH = 29;
  const photoX = right - photoW;
  const photoY = 16.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.45);
  doc.rect(photoX, photoY, photoW, photoH, 'FD');

  if (photoPng) {
    doc.addImage(photoPng, 'PNG', photoX + 0.3, photoY + 0.3, photoW - 0.6, photoH - 0.6);
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text('Applicant\nPhoto', photoX + photoW / 2, photoY + photoH / 2 - 1, {
      align: 'center',
    });
  }

  doc.setDrawColor(...ACCENT);
  doc.setLineWidth(0.55);
  doc.line(left, 48, right, 48);

  // 2. Center Title Badge
  doc.setDrawColor(...ACCENT);
  doc.setFillColor(255, 255, 255);
  doc.setLineWidth(0.5);
  doc.roundedRect(81, 52.5, 48, 8.5, 4.25, 4.25, 'FD');
  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...ACCENT);
  doc.text('Admit Card', 105, 58.1, { align: 'center' });

  // 3. Meta Row (Unit & Roll)
  doc.setDrawColor(...BORDER_MUTED);
  doc.setLineWidth(0.35);
  doc.line(left, 65.5, right, 65.5);
  doc.line(left, 74, right, 74);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...INK);
  doc.text('Unit :', left + 2, 71);
  doc.setTextColor(...ACCENT);
  doc.text(`${input.unitCode} (${input.programName})`, left + 14, 71);

  const rollLabelW = doc.getTextWidth('Roll : ');
  const rollValW = doc.getTextWidth(input.rollNumber);
  doc.setTextColor(...INK);
  doc.text('Roll :', right - 2 - rollValW - rollLabelW, 71);
  doc.setTextColor(...ACCENT);
  doc.text(input.rollNumber, right - 2, 71, { align: 'right' });

  // 4. Info Section: Details Table (Left) + Verification Box (Right)
  const tableEnd = 144;
  const qrBoxW = 38;
  const qrBoxX = right - qrBoxW;
  const qrBoxY = 80;

  // Verification Box
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.4);
  doc.rect(qrBoxX, qrBoxY, qrBoxW, 38, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...ACCENT);
  doc.text('ADMIT VERIFICATION', qrBoxX + qrBoxW / 2, qrBoxY + 6.5, { align: 'center' });

  doc.setDrawColor(...BORDER_MUTED);
  doc.setLineWidth(0.25);
  doc.line(qrBoxX + 3, qrBoxY + 9, qrBoxX + qrBoxW - 3, qrBoxY + 9);

  doc.setFont('courier', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...INK);
  doc.text(`Roll: ${input.rollNumber}`, qrBoxX + qrBoxW / 2, qrBoxY + 15.5, {
    align: 'center',
  });
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  doc.text(input.applicationNo, qrBoxX + qrBoxW / 2, qrBoxY + 21.5, {
    align: 'center',
  });
  doc.text(`Unit: ${input.unitCode}`, qrBoxX + qrBoxW / 2, qrBoxY + 27.5, {
    align: 'center',
  });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...ACCENT);
  const seatLabel =
    input.seatNumber !== null && input.seatNumber !== undefined
      ? `Seat: ${input.seatNumber}`
      : 'Seat: TBA';
  doc.text(seatLabel, qrBoxX + qrBoxW / 2, qrBoxY + 33.5, {
    align: 'center',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...INK);
  doc.text('Applicant & Seat Info', qrBoxX + qrBoxW / 2, qrBoxY + 43, {
    align: 'center',
  });

  // Details Table Rows
  const infoRows: Array<[string, string, boolean]> = [
    ['Candidate', input.applicantName, true],
    ['Father', input.fatherName, false],
    ['Mother', input.motherName, false],
    ['Quota', input.quota, false],
    ['Date & Time', input.dateTime, false],
    ['Exam Hall', input.examHall, false],
  ];

  let curY = 84;
  for (const [label, value, isStrong] of infoRows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    doc.text(label, left, curY);
    doc.text(':', left + 25, curY);

    doc.setFont('helvetica', isStrong ? 'bold' : 'normal');
    const maxW = tableEnd - (left + 29);
    const wrapped = doc.splitTextToSize(value || '—', maxW);
    doc.text(wrapped.slice(0, 2), left + 29, curY);

    const lineOffset = wrapped.length > 1 ? 6.2 : 2.3;
    drawDottedLine(doc, left, curY + lineOffset, tableEnd, curY + lineOffset);
    curY += wrapped.length > 1 ? 11.5 : 8.2;
  }

  // 5. Applicant Signature Row
  const sigLineY = Math.max(curY + 12, 146);
  const sigBoxW = 48;
  const sigBoxX = right - sigBoxW;

  if (signaturePng) {
    doc.addImage(signaturePng, 'PNG', sigBoxX + 7, sigLineY - 8.5, 34, 6.8);
  }

  doc.setDrawColor(...INK);
  doc.setLineWidth(0.35);
  doc.line(sigBoxX, sigLineY, right, sigLineY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text('Applicant Signature', sigBoxX + sigBoxW / 2, sigLineY + 4.5, {
    align: 'center',
  });

  // 6. Instructions Block
  const instLineY = sigLineY + 11;
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.5);
  doc.line(left, instLineY, right, instLineY);

  const maxInstHeight = 278 - (instLineY + 4);
  const bengaliImage = renderBengaliInstructionsToPng(contentWidth, maxInstHeight);

  if (bengaliImage) {
    doc.addImage(
      bengaliImage.dataUrl,
      'PNG',
      left,
      instLineY + 3.5,
      contentWidth,
      bengaliImage.heightMm
    );
  } else {
    doc.setFont('times', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...ACCENT);
    doc.text('Important Examination Instructions', left, instLineY + 7);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(...INK);
    let iy = instLineY + 13;
    input.fallbackInstructions.forEach((inst, idx) => {
      const lines = doc.splitTextToSize(`${idx + 1}. ${inst}`, contentWidth);
      doc.text(lines, left, iy);
      iy += lines.length * 4.2 + 1.5;
    });
  }

  doc.save(`Admit-Card-${input.rollNumber}.pdf`);
}
