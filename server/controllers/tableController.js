import { Table } from '../models/Table.js';
import { signTableToken, verifyTableToken } from '../utils/token.js';
import { qrPng, qrSheetPdf, tableUrl } from '../services/qrService.js';
import { audit } from '../models/AuditLog.js';
import { AppError } from '../utils/AppError.js';
import { asyncWrap } from '../utils/asyncWrap.js';

/** GET /api/tables — includes authenticated QR previews.
 * Repair active QR tokens that expired or were signed with an old/misconfigured
 * TABLE_TOKEN_SECRET. This is manager-only, and rotation invalidates old prints.
 */
export const listTables = asyncWrap(async (req, res) => {
  const tables = await Table.find().sort({ number: 1 });
  const data = await Promise.all(tables.map(async (table) => {
    if (table.isActive) {
      let tokenIsCurrent = false;
      try {
        const payload = verifyTableToken(table.qrToken);
        tokenIsCurrent = payload.table === String(table._id) && payload.v === table.tokenVersion;
      } catch {
        // Expired or signed with an older secret: replace it below.
      }

      if (!tokenIsCurrent) {
        const previousVersion = table.tokenVersion || 0;
        table.tokenVersion = previousVersion + 1;
        table.qrToken = signTableToken(table._id, table.tokenVersion);
        await table.save();
        await audit(req.staff, 'table.repair_token', 'Table', table._id, { tokenVersion: previousVersion }, {
          tokenVersion: table.tokenVersion,
          reason: 'expired_or_invalid_signature'
        });
      }
    }

    const png = await qrPng(table.qrToken, 640);
    return {
      ...table.toObject(),
      url: tableUrl(table.qrToken),
      qrDataUrl: `data:image/png;base64,${png.toString('base64')}`
    };
  }));
  res.json({ ok: true, data });
});

/** POST /api/tables */
export const createTable = asyncWrap(async (req, res) => {
  const existing = await Table.findOne({ number: req.body.number }).lean();
  if (existing) throw new AppError('TABLE_EXISTS', `Table ${req.body.number} already exists`, 409);

  const table = await Table.create({ ...req.body, qrToken: 'pending' });
  table.qrToken = signTableToken(table._id, 0);
  await table.save();
  await audit(req.staff, 'table.create', 'Table', table._id, null, { number: table.number });
  res.status(201).json({ ok: true, data: { ...table.toObject(), url: tableUrl(table.qrToken) } });
});

/** PATCH /api/tables/:id */
export const updateTable = asyncWrap(async (req, res) => {
  const changes = { ...req.body };
  delete changes.qrToken;
  delete changes.tokenVersion;
  delete changes._id;
  const before = await Table.findById(req.params.id).lean();
  const table = await Table.findByIdAndUpdate(req.params.id, changes, { new: true, runValidators: true });
  if (!table) throw new AppError('TABLE_NOT_FOUND', 'Table not found', 404);
  await audit(req.staff, 'table.update', 'Table', table._id, before, changes);
  res.json({ ok: true, data: { ...table.toObject(), url: tableUrl(table.qrToken) } });
});

/** DELETE /api/tables/:id */
export const deleteTable = asyncWrap(async (req, res) => {
  const table = await Table.findByIdAndDelete(req.params.id);
  if (!table) throw new AppError('TABLE_NOT_FOUND', 'Table not found', 404);
  await audit(req.staff, 'table.delete', 'Table', req.params.id, { number: table.number }, null);
  res.json({ ok: true, data: null });
});

/** POST /api/tables/:id/regenerate-token — revoke all printed QRs for the table. */
export const regenerateToken = asyncWrap(async (req, res) => {
  const table = await Table.findById(req.params.id);
  if (!table) throw new AppError('TABLE_NOT_FOUND', 'Table not found', 404);
  table.tokenVersion += 1;
  table.qrToken = signTableToken(table._id, table.tokenVersion);
  await table.save();
  await audit(req.staff, 'table.regen_token', 'Table', table._id, null, { tokenVersion: table.tokenVersion });
  res.json({ ok: true, data: { ...table.toObject(), url: tableUrl(table.qrToken) } });
});

/** GET /api/tables/:id/qr.png */
export const qrPngRoute = asyncWrap(async (req, res) => {
  const table = await Table.findById(req.params.id).lean();
  if (!table) throw new AppError('TABLE_NOT_FOUND', 'Table not found', 404);
  const buf = await qrPng(table.qrToken, 1024);
  res.set('Content-Type', 'image/png');
  res.set('Content-Disposition', `attachment; filename="cape-town-k-hotel-table-${table.number}.png"`);
  res.set('Cache-Control', 'private, no-store');
  res.send(buf);
});

/** GET /api/tables/qr-sheet.pdf?ids=1,2,3 (optional; default all active) */
export const qrSheet = asyncWrap(async (req, res) => {
  const filter = { isActive: true };
  if (req.query.ids) {
    const numbers = String(req.query.ids).split(',').map((s) => parseInt(s.trim(), 10)).filter(Number.isFinite);
    if (numbers.length) filter.number = { $in: numbers };
  }
  const tables = await Table.find(filter).sort({ number: 1 }).lean();
  if (!tables.length) throw new AppError('NO_TABLES', 'No tables match the selection', 404);
  const buf = await qrSheetPdf(tables);
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', 'attachment; filename="cape-town-k-hotel-qr-sheets.pdf"');
  res.set('Cache-Control', 'private, no-store');
  res.send(buf);
});
