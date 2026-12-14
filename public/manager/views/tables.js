import { $, el } from '../../shared/dom.js';
import { api, apiUrl } from '../../shared/api.js';
import { openModal, closeModal, field, toast, confirmAction } from '../ui.js';

export const title = 'Tables & QR';
let tables = [];

export async function render(root) {
  const intro = el('div', { class: 'qr-page-intro' },
    el('div', {},
      el('div', { class: 'eyebrow', text: 'GUEST ORDERING' }),
      el('h2', { text: 'Table QR codes' }),
      el('p', { class: 'muted', text: 'Each code opens the live menu for its table. Print the complete set or download individual signs.' })
    ),
    el('div', { class: 'qr-intro-actions' },
      el('button', { class: 'btn btn-primary', type: 'button', text: '↓ Download print-ready PDF', onclick: downloadQrSheet }),
      el('button', { class: 'btn btn-ghost', id: 'new-table', type: 'button', text: '+ Add table' })
    )
  );
  const grid = el('div', { class: 'qr-grid', id: 'qr-grid' });
  root.append(intro, grid);
  $('#new-table', root).addEventListener('click', () => tableEditor(null, grid));
  await load(grid);
}

function downloadQrSheet() {
  // Top-level navigation makes the Render host first-party for this request.
  // This avoids browser third-party-cookie restrictions on the httpOnly manager session.
  window.location.assign(apiUrl('/api/tables/qr-sheet.pdf'));
}

async function load(grid) {
  grid.replaceChildren(el('div', { class: 'spinner' }));
  try {
    tables = await api('/api/tables');
    draw(grid);
  } catch (err) {
    grid.replaceChildren(el('div', { class: 'panel text-danger', text: err.message }));
  }
}

function draw(grid) {
  grid.replaceChildren();
  if (!tables.length) {
    grid.append(el('div', { class: 'panel muted', text: 'No tables yet. Add your first table to generate a QR code.' }));
    return;
  }

  for (const t of tables) {
    const image = el('img', {
      class: 'qr-preview',
      src: t.qrDataUrl || '',
      alt: `Scannable ordering QR code for table ${t.number}`,
      loading: 'lazy',
      decoding: 'async'
    });
    if (!t.qrDataUrl) {
      image.alt = `QR code unavailable for table ${t.number}. Reload this page.`;
      image.classList.add('qr-preview-error');
    }
    const title = el('div', { class: 'qr-card-title', text: t.label || `Table ${t.number}` });
    const status = el('span', { class: `qr-status ${t.isActive ? 'is-active' : 'is-inactive'}`, text: t.isActive ? 'Active' : 'Inactive' });
    const actions = el('div', { class: 'qr-card-actions' },
      el('button', { class: 'btn btn-ghost btn-sm', text: 'Edit', onclick: () => tableEditor(t, grid) }),
      el('button', { class: 'btn btn-ghost btn-sm', text: 'New QR', onclick: () => regen(t, grid) }),
      el('a', {
        class: 'btn btn-ghost btn-sm',
        href: apiUrl(`/api/tables/${t._id}/qr.png`),
        download: `cape-town-table-${t.number}-qr.png`,
        text: '↓ PNG'
      })
    );
    const card = el('article', { class: 'qr-card' },
      el('div', { class: 'qr-card-top' }, el('span', { class: 'qr-card-kicker', text: 'TABLE CODE' }), status),
      el('div', { class: 'qr-preview-wrap' }, image),
      title,
      el('div', { class: 'qr-card-meta', text: `${t.capacity || '—'} seats · Table ${t.number}` }),
      actions,
      el('div', { class: 'qr-card-open' },
        el('a', { href: t.url, target: '_blank', rel: 'noopener', text: 'Open customer menu ↗' }),
        el('button', { class: 'qr-delete', text: 'Delete', onclick: async () => {
          if (!confirmAction(`Delete table ${t.number}?`)) return;
          try { await api(`/api/tables/${t._id}`, { method: 'DELETE' }); toast('Table deleted'); await load(grid); }
          catch (err) { toast(err.message); }
        }})
      )
    );
    grid.append(card);
  }
}

async function regen(t, grid) {
  if (!confirmAction(`Regenerate the QR token for table ${t.number}? Existing printed codes for this table will stop working.`)) return;
  try { await api(`/api/tables/${t._id}/regenerate-token`, { method: 'POST' }); toast('New QR code created'); await load(grid); }
  catch (err) { toast(err.message); }
}

function tableEditor(t, grid) {
  const number = el('input', { class: 'input', type: 'number', min: 1, value: (t && t.number != null ? t.number : tables.length + 1) });
  const label = el('input', { class: 'input', value: (t && t.label) || '' });
  const capacity = el('input', { class: 'input', type: 'number', min: 1, value: (t && t.capacity != null ? t.capacity : 4) });
  const active = el('input', { type: 'checkbox', checked: t ? t.isActive !== false : true });
  openModal({
    title: t ? `Edit table ${t.number}` : 'New table',
    body: el('div', { class: 'form-grid' },
      field('Number', number), field('Label', label), field('Capacity', capacity),
      el('label', { class: 'form-field' }, el('span', { text: 'Active' }), active)
    ),
    footer: [
      el('button', { class: 'btn btn-ghost', onclick: closeModal, text: 'Cancel' }),
      el('button', { class: 'btn btn-primary', text: 'Save', onclick: async () => {
        const payload = { number: Number(number.value), label: label.value.trim(), capacity: Number(capacity.value) || 1, isActive: active.checked };
        if (!payload.number) return toast('Number is required');
        try {
          if (t) await api(`/api/tables/${t._id}`, { method: 'PATCH', body: payload });
          else await api('/api/tables', { method: 'POST', body: payload });
          closeModal(); toast('Table saved'); await load(grid);
        } catch (err) { toast(err.message); }
      }})
    ]
  });
}
