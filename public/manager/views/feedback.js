import { el } from '../../shared/dom.js';
import { api } from '../../shared/api.js';
import { money } from '../../shared/format.js';

export const title = 'Customer feedback';

export async function render(root) {
  root.append(el('div', { class: 'feedback-intro' },
    el('div', {}, el('p', { class: 'eyebrow', text: 'GUEST EXPERIENCE' }), el('h2', { text: 'Customer feedback' }), el('p', { class: 'muted', text: 'Review guest ratings and comments submitted after completed orders.' }))
  ));
  const summary = el('div', { class: 'kpi-grid feedback-kpis' });
  const panel = el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', { text: 'Recent reviews' }), el('span', { class: 'muted', text: 'Latest 100' })));
  const list = el('div', { class: 'feedback-list', role: 'region', 'aria-live': 'polite' });
  panel.append(list);
  root.append(summary, panel);
  list.append(el('div', { class: 'spinner', role: 'status', 'aria-label': 'Loading feedback' }));
  try {
    const data = await api('/api/orders/feedback?limit=100');
    const rows = data.rows || [];
    summary.append(
      kpi('Average rating', rows.length ? (data.averageRating || 0).toFixed(1) + ' / 5' : '—'),
      kpi('Reviews', String(data.total || 0)),
      kpi('5-star reviews', String(data.fiveStar || 0)),
      kpi('Needs attention', String(data.lowRatings || 0))
    );
    list.replaceChildren();
    if (!rows.length) {
      list.append(el('div', { class: 'empty-state' }, el('strong', { text: 'No feedback yet' }), el('p', { class: 'muted', text: 'Guest ratings will appear here after customers submit feedback on served orders.' })));
      return;
    }
    for (const row of rows) {
      const stars = '★'.repeat(row.feedback.rating) + '☆'.repeat(5 - row.feedback.rating);
      list.append(el('article', { class: 'feedback-card' },
        el('div', { class: 'feedback-card-head' },
          el('div', {}, el('strong', { text: 'Order ' + row.orderNumber }), el('span', { class: 'muted', text: ' · Table ' + (row.table?.number ?? '—') })),
          el('time', { class: 'muted', dateTime: row.feedback.createdAt, text: new Date(row.feedback.createdAt).toLocaleString() })
        ),
        el('div', { class: 'feedback-stars', 'aria-label': row.feedback.rating + ' out of 5 stars', text: stars }),
        el('p', { class: 'feedback-comment', text: row.feedback.comment || 'No written comment.' }),
        el('div', { class: 'feedback-order-meta', text: (row.status || '').replaceAll('_', ' ') + ' · ' + money(row.total, data.currency || 'RWF') })
      ));
    }
  } catch (err) {
    list.replaceChildren(el('div', { class: 'empty-state text-danger', role: 'alert', text: 'Could not load customer feedback: ' + err.message }));
  }
}
function kpi(label, value) {
  return el('div', { class: 'kpi' }, el('div', { class: 'label', text: label }), el('div', { class: 'value', text: value }));
}
