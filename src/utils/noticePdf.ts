import type { Notice } from '../data/types';

function toPdfAscii(input: string): string {
  return input
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00B7/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}

export function getNoticePdfFileName(notice: Notice): string {
  const raw = notice.attachmentFileName?.trim();
  if (raw) {
    return raw.toLowerCase().endsWith('.pdf') ? raw : `${raw}.pdf`;
  }
  const slug = notice.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `${slug || notice.id}.pdf`;
}

export function buildNoticePdfBytes(notice: Notice): Uint8Array {
  const commands: string[] = [];

  // Header band
  commands.push('0.00 0.58 0.85 rg');
  commands.push('50 760 495 44 re f');

  commands.push('BT');
  commands.push('/F2 15 Tf');
  commands.push('1.00 1.00 1.00 rg');
  commands.push('64 784 Td');
  commands.push('(COMILLA UNIVERSITY) Tj');
  commands.push('/F1 9.5 Tf');
  commands.push('0 -14 Td');
  commands.push('(Undergraduate Admission Portal - Official Notice) Tj');
  commands.push('ET');

  let y = 730;

  // Tag / Category & Date metadata
  const tagText = notice.category ? `${notice.pdfLabel} | ${notice.category}` : notice.pdfLabel;
  commands.push('BT');
  commands.push('/F2 10 Tf');
  commands.push('0.00 0.48 0.72 rg');
  commands.push(`50 ${y} Td`);
  commands.push(`(${toPdfAscii(tagText.toUpperCase())}) Tj`);
  if (notice.publishedDate) {
    commands.push('/F1 10 Tf');
    commands.push('0.28 0.33 0.41 rg');
    commands.push('360 0 Td');
    commands.push(`(Published: ${toPdfAscii(notice.publishedDate)}) Tj`);
  }
  commands.push('ET');
  y -= 26;

  // Title
  const titleLines = wrapText(notice.title, 58);
  commands.push('BT');
  commands.push('/F2 15 Tf');
  commands.push('0.06 0.09 0.16 rg');
  titleLines.forEach((line, index) => {
    if (index === 0) {
      commands.push(`50 ${y} Td`);
    } else {
      commands.push('0 -20 Td');
      y -= 20;
    }
    commands.push(`(${toPdfAscii(line)}) Tj`);
  });
  commands.push('ET');
  y -= 18;

  // Divider line
  commands.push('0.89 0.91 0.94 RG');
  commands.push('1 w');
  commands.push(`50 ${y} m 545 ${y} l S`);
  y -= 24;

  // Description / Summary
  const description =
    notice.summary?.trim() ||
    'Please refer to the Undergraduate Admission Portal for complete instructions and schedule updates.';
  const bodyLines = wrapText(description, 78);
  commands.push('BT');
  commands.push('/F1 11.5 Tf');
  commands.push('0.20 0.25 0.33 rg');
  bodyLines.forEach((line, index) => {
    if (index === 0) {
      commands.push(`50 ${y} Td`);
    } else {
      commands.push('0 -17 Td');
      y -= 17;
    }
    commands.push(`(${toPdfAscii(line)}) Tj`);
  });
  commands.push('ET');

  // Footer
  commands.push('0.89 0.91 0.94 RG');
  commands.push('0.8 w');
  commands.push('50 72 m 545 72 l S');
  commands.push('BT');
  commands.push('/F1 9 Tf');
  commands.push('0.28 0.33 0.41 rg');
  commands.push('50 54 Td');
  commands.push(`(Document: ${toPdfAscii(getNoticePdfFileName(notice))}) Tj`);
  commands.push('0 -14 Td');
  commands.push('(Copyright 2026 Comilla University. All rights reserved.) Tj');
  commands.push('ET');

  const contentStream = `${commands.join('\n')}\n`;
  const encoder = new TextEncoder();
  const contentByteLength = encoder.encode(contentStream).length;

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${contentByteLength} >>\nstream\n${contentStream}endstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  let pdf = header;
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(encoder.encode(pdf).length);
    pdf += obj;
  }

  const xrefStart = encoder.encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return encoder.encode(pdf);
}

export function createNoticePdfBlobUrl(notice: Notice): string {
  const bytes = buildNoticePdfBytes(notice);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  return URL.createObjectURL(blob);
}
