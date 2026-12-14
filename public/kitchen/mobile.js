/* Mobile navigation for the kitchen display. Desktop keeps the full three-column board. */
const nav = document.getElementById('k-mobile-nav');
if (nav) {
  const destinations = [
    ['new', 'New', '＋'],
    ['preparing', 'Preparing', '◷'],
    ['ready', 'Ready', '✓'],
    ['stock', 'Stock', '▦']
  ];
  const columns = [...document.querySelectorAll('.board .col')];
  function activate(key) {
    for (const column of columns) column.classList.toggle('is-current', column.dataset.col === key);
    for (const button of nav.querySelectorAll('button')) {
      const active = button.dataset.kMobile === key;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    if (key === 'stock') document.getElementById('stock-btn')?.click();
    else {
      const panel = document.getElementById('stock-panel');
      if (panel) panel.hidden = true;
    }
  }
  for (const [key, label, icon] of destinations) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kMobile = key;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', 'false');
    const glyph = document.createElement('span');
    glyph.className = 'ico';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = icon;
    const text = document.createElement('span');
    text.textContent = label;
    const badge = document.createElement('span');
    badge.className = 'k-mobile-count';
    badge.dataset.countFor = key;
    badge.hidden = true;
    button.append(glyph, text, badge);
    button.addEventListener('click', () => activate(key));
    nav.append(button);
  }
  activate('new');
  function syncCounts() {
    for (const key of ['new', 'preparing', 'ready']) {
      const source = document.querySelector('[data-count="' + key + '"]');
      const badge = nav.querySelector('[data-count-for="' + key + '"]');
      if (!source || !badge) continue;
      const value = Number(source.textContent || 0);
      badge.textContent = value > 99 ? '99+' : String(value);
      badge.hidden = value === 0;
    }
  }
  syncCounts();
  window.setInterval(syncCounts, 1500);
}
