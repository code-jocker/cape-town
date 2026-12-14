import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { config } from '../config/env.js';

/** Full customer URL for a table QR token. */
export function tableUrl(qrToken) {
  return `${config.frontendUrl}/menu?t=${encodeURIComponent(qrToken)}`;
}

/** High-contrast QR PNG with a generous quiet zone and strong error correction. */
export async function qrPng(qrToken, size = 1024) {
  return QRCode.toBuffer(tableUrl(qrToken), {
    width: size,
    margin: 4,
    errorCorrectionLevel: 'H',
    color: { dark: '#000000', light: '#FFFFFF' }
  });
}

/**
 * Premium A4 portrait print layout: six generous table signs per page.
 * QR codes are generated from each table's current token at print time.
 */
export async function qrSheetPdf(tables) {
  const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: true, bufferPages: true });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const done = new Promise((resolve) => doc.on('end', resolve));

  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const marginX = 28;
  const gapX = 0;
  const colW = (pageW - marginX * 2 - gapX) / 2;
  const rowTop = 62;
  const rowH = 250;
  const cardH = 240;
  const brown = '#9A5322';
  const brownDark = '#713D1B';
  const ink = '#211A16';
  const muted = '#74675E';
  const border = '#E8D9CE';
  const pale = '#FBF6F1';

  const pages = Math.ceil(tables.length / 6);
  for (let page = 0; page < pages; page++) {
    if (page > 0) doc.addPage();
    doc.rect(0, 0, pageW, pageH).fill('#FFFFFF');

    // Page masthead
    doc.fillColor(brown).font('Helvetica-Bold').fontSize(17)
      .text('CAPE TOWN K HOTEL', marginX, 22, { characterSpacing: 1.1 });
    doc.fillColor(muted).font('Helvetica').fontSize(8)
      .text('TABLE QR SIGNS  •  SCAN TO VIEW MENU & ORDER', marginX, 43);
    doc.moveTo(marginX, 55).lineTo(pageW - marginX, 55).lineWidth(1).strokeColor(border).stroke();

    for (let slot = 0; slot < 6; slot++) {
      const index = page * 6 + slot;
      if (index >= tables.length) break;
      const table = tables[index];
      const col = slot % 2;
      const row = Math.floor(slot / 2);
      const x = marginX + col * colW;
      const y = rowTop + row * rowH;
      const cardX = x + 7;
      const cardY = y + 3;
      const cardW = colW - 14;

      // Card and accent bar
      doc.roundedRect(cardX, cardY, cardW, cardH, 13)
        .lineWidth(1).fillAndStroke('#FFFFFF', border);
      doc.roundedRect(cardX, cardY, cardW, 31, 13).fill(brown);
      doc.rect(cardX, cardY + 18, cardW, 13).fill(brown);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(10)
        .text('CAPE TOWN K HOTEL', cardX + 8, cardY + 10, { width: cardW - 16, align: 'center' });

      doc.fillColor(ink).font('Helvetica-Bold').fontSize(22)
        .text(`TABLE ${table.number}`, cardX + 10, cardY + 43, { width: cardW - 20, align: 'center' });
      if (table.label) {
        doc.fillColor(muted).font('Helvetica').fontSize(8)
          .text(String(table.label).slice(0, 42), cardX + 12, cardY + 69, { width: cardW - 24, align: 'center', lineBreak: false });
      }

      const qrSize = 126;
      const qrBuffer = await qrPng(table.qrToken, 900);
      const qrX = cardX + (cardW - qrSize) / 2;
      const qrY = cardY + 78;
      // White quiet-zone panel around every QR improves scan reliability.
      doc.roundedRect(qrX - 7, qrY - 7, qrSize + 14, qrSize + 14, 8)
        .fillAndStroke('#FFFFFF', '#F0E8E2');
      doc.image(qrBuffer, qrX, qrY, { width: qrSize, height: qrSize });

      const captionY = cardY + 218;
      doc.fillColor(brownDark).font('Helvetica-Bold').fontSize(8.5)
        .text('SCAN TO ORDER', cardX + 8, captionY, { width: cardW - 16, align: 'center', lineBreak: false });
      doc.fillColor(muted).font('Helvetica').fontSize(7)
        .text('Scannez pour commander  •  Kanda ugorebe urutonde', cardX + 8, captionY + 12, {
          width: cardW - 16, align: 'center', lineBreak: false, ellipsis: true
        });
    }

    doc.fillColor(muted).font('Helvetica').fontSize(7)
      .text('Place this sign on the table where guests can scan it easily.', marginX, pageH - 23, {
        width: pageW - marginX * 2, align: 'center'
      });
  }

  doc.end();
  await done;
  return Buffer.concat(chunks);
}
