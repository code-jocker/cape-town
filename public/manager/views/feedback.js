import { el } from '../../shared/dom.js';
import { api } from '../../shared/api.js';

export const title = 'Customer feedback';
let page = 1;

export async function render(root) {
  const header = el('div', { class: 'panel-head' },
    el('div', {}, el('h2', { text: 'Customer feedback' }), el('p', { class: 'muted', text: 'Ratings and comments submitted after completed orders.' })),
    el('button', { class: 'btn btn-ghost btn-sm', text: 'Refresh', onclick: () => load(root) })
  );
  const summary = el('div', { id: 'feedback-summary', class: 'kpi-grid' });
  const list = el('div', { id: 'feedback-list' });
  const pager = el('div', { id: 'feedback-pager', class: 'toolbar' });
  root.append(header, summary, el('div', { class: 'panel' }, el('h3', { text: 'Recent reviews' }), list, pager));
  await load(root);
}

async function load(root) {
  const summary = root.querySelector('#feedback-summary');
  const list = root.querySelector('#feedback-list');
  const pager = root.querySelector('#feedback-pager');
  summary.replaceChildren(el('div', { class: 'panel muted', text: 'Loading customer ratings…' }));
  list.replaceChildren();
  pager.replaceChildren();
  try {
    const data = await api(`/api/orders/feedback?page=${page}&limit=25`);
    summary.replaceChildren(
      metric('Average rating', data.averageRating ? `${data.averageRating.toFixed(1)} / 5` : '—', 'Across all submitted ratings'),
      metric('Total reviews', String(data.total), 'Customer submissions'),
      ...[5,4,3,2,1].map((rating) => metric(`${rating} stars`, String(data.ratingCounts?.[rating] || 0), 'Reviews'))
    );
    if (!data.rows.length) {
      list.append(el('div', { class: 'empty-state muted', text: 'No customer feedback yet. Ratings will appear here after guests submit feedback from their order tracker.' }));
    } else {
      for (const row of data.rows) {
        const stars = '★'.repeat(row.feedback.rating) + '☆'.repeat(5 - row.feedback.rating);
        const date = row.feedback.createdAt || row.createdAt;
        list.append(el('article', { class: 'feedback-review' },
          el('div', { class: 'feedback-review-head' },
            el('strong', { text: `Order ${row.orderNumber || '—'} · Table ${row.table?.number ?? '—'}` }),
            el('time', { class: 'muted', text: date ? new Date(date).toLocaleString() : '' })
          ),
          el('div', { class: 'feedback-stars', 'aria-label': `${row.feedback.rating} out of 5 stars`, text: stars }),
          el('p', { class: 'feedback-comment', text: row.feedback.comment || 'No written comment.' })
        ));
      }
    }
    const pages = Math.max(1, data.pages || 1);
    pager.append(
      el('span', { class: 'muted', text: `Page ${data.page} of ${pages} · ${data.total} reviews` }),
      el('button', { class: 'btn btn-ghost btn-sm', text: 'Previous', disabled: page <= 1, onclick: () => { page = Math.max(1, page - 1); load(root); } }),
      el('button', { class: 'btn btn-primary btn-sm', text: 'Next', disabled: page >= pages, onclick: () => { page = Math.min(pages, page + 1); load(root); } })
    );
  } catch (error) {
    summary.replaceChildren();
    list.replaceChildren(el('div', { class: 'panel text-danger', role: 'alert', text: error.message || 'Could not load feedback.' }));
  }
}

function metric(label, value, sub) {
  return el('div', { class: 'kpi' }, el('div', { class: 'label', text: label }), el('div', { class: 'value', text: value }), el('div', { class: 'sub', text: sub }));
}
