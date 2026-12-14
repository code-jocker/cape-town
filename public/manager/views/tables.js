import { $, el } from '../../shared/dom.js';
import { api, apiUrl, API_BASE_URL } from '../../shared/api.js';
import { openModal, closeModal, field, toast, confirmAction } from '../ui.js';

export const title = 'Tables & QR';
let tables = [];

export async function render(root) {
  const downloadButton = el('button', {
    class: 'btn btn-ghost btn-sm',
    type: 'button',
    text: 'Download QR sheet (PDF)',
    onclick: downloadQrSheet
  });
  const toolbar = el('div', { class: 'toolbar' },
    el('button', { class: 'btn btn-primary btn-sm', id: 'new-table', text: '+ New table' }),
    downloadButton
  );
  const grid = el('div', { class: 'qr-grid', id: 'qr-grid' });
  root.append(toolbar, el('div', { class: 'panel' }, grid));
  $('#new-table', root).addEventListener('click', () => tableEditor(null, grid));
  await load(grid);
}

async function downloadQrSheet() {
  const button = document.querySelector('#content .toolbar button:nth-child(2)');
  if (button) { button.disabled = true; button.textContent = 'Preparing PDF…'; }
  try {
    // Use an explicit API origin and authenticated fetch; never navigate to Firebase /api.
    const response = await fetch(`${API_BASE_URL}/api/tables/qr-sheet.pdf`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/pdf' }
    });
    if (!response.ok) {
      let message = `PDF download failed (${response.status})`;
      try { const data = await response.json(); message = data?.error?.message || message; } catch {}
      throw new Error(message);
    }
    const type = response.headers.get('content-type') || '';
    if (!type.includes('application/pdf')) throw new Error('The server did not return a PDF. Check your manager login and backend deployment.');
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = 'cape-town-k-hotel-qr-sheets.pdf';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    toast('QR sheet downloaded');
  } catch (error) {
    toast(error.message || 'Could not download QR sheet');
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Download QR sheet (PDF)'; }
  }
}

async function load(grid) {
  grid.innerHTML = '';
  grid.append(el('div', { class: 'spinner' }));
  try {
    tables = await api('/api/tables');
    draw(grid);
  } catch (err) {
    grid.innerHTML = '';
    grid.append(el('div', { class: 'text-danger', text: err.message }));
  }
}

function draw(grid) {
  grid.innerHTML = '';
  for (const t of tables) {
    const qrCard = el('div', { class: 'qr-card' },
      el('img', {
        alt: `QR for table ${t.number}`, loading: 'lazy', decoding: 'async',
        style: 'display:block;width:min(100%,240px);height:auto;aspect-ratio:1/1;object-fit:contain;background:#fff;padding:10px;margin:10px auto;border:1px solid #e5e7eb;border-radius:10px'
      }),
      el('div', { class: 't', text: t.label || `Table ${t.number}` }),
      el('div', { class: 'muted', style: 'font-size:0.72rem;word-break:break-all', text: `${t.capacity || '—'} seats · ${t.isActive ? 'active' : 'inactive'}` }),
      el('div', { style: 'display:flex;gap:4px;justify-content:center;margin-top:8px;flex-wrap:wrap' },
        el('button', { class: 'btn btn-ghost btn-sm', onclick: () => tableEditor(t, grid), text: 'Edit' }),
        el('button', { class: 'btn btn-ghost btn-sm', onclick: () => regen(t, grid), text: 'New QR' }),
        el('a', { class: 'btn btn-ghost btn-sm', href: t.url, target: '_blank', rel: 'noopener', text: 'Open' }),
        el('button', {
          class: 'btn btn-ghost btn-sm text-danger', text: 'Del',
          onclick: async () => {
            if (!confirmAction(`Delete table ${t.number}?`)) return;
            try { await api(`/api/tables/${t._id}`, { method: 'DELETE' }); toast('Table deleted'); await load(grid); }
            catch (err) { toast(err.message); }
          }
        })
      )
    );
    const qrImage = qrCard.querySelector('img');
    fetch(apiUrl(`/api/tables/${t._id}/qr.png`), { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`QR image request failed (${response.status})`);
        const blob = await response.blob();
        if (!blob.type.includes('image/')) throw new Error('QR endpoint did not return an image');
        qrImage.src = URL.createObjectURL(blob);
      })
      .catch(() => {
        qrImage.alt = `QR image unavailable for table ${t.number}. Refresh or sign in again.`;
        qrImage.style.border = '1px dashed #b91c1c';
      });
    grid.append(qrCard);
  }
}

async function regen(t, grid) {
  if (!confirmAction(`Regenerate the QR token for table ${t.number}? The old QR code will stop working.`)) return;
  try { await api(`/api/tables/${t._id}/regenerate-token`, { method: 'POST' }); toast('New QR token issued'); await load(grid); }
  catch (err) { toast(err.message); }
}

function tableEditor(t, grid) {
  const number = el('input', { class: 'input', type: 'number', min: 1, value: (t && t.number != null ? t.number : tables.length + 1) });
  const label = el('input', { class: 'input', value: (t && t.label) || '' });
  const capacity = el('input', { class: 'input', type: 'number', min: 1, value: (t && t.capacity != null ? t.capacity : 4) });
  const active = el('input', { type: 'checkbox', checked: t ? t.isActive !== false : true });
  openModal({
    title: t ? `Edit table ${t.number}` : 'New table',
    body: el('div', { class: 'form-grid' }, field('Number', number), field('Label', label), field('Capacity', capacity), el('label', { class: 'form-field' }, el('span', { text: 'Active' }), active)),
    footer: [
      el('button', { class: 'btn btn-ghost', onclick: closeModal, text: 'Cancel' }),
      el('button', {
        class: 'btn btn-primary', text: 'Save',
        onclick: async () => {
          const payload = { number: Number(number.value), label: label.value.trim(), capacity: Number(capacity.value) || 1, isActive: active.checked };
          if (!payload.number) return toast('Number is required');
          try {
            if (t) await api(`/api/tables/${t._id}`, { method: 'PATCH', body: payload });
            else await api('/api/tables', { method: 'POST', body: payload });
            closeModal(); toast('Saved'); await load(grid);
          } catch (err) { toast(err.message); }
        }
      })
    ]
  });
}
