import { $, el, delegate } from '../../shared/dom.js';
import { api, apiUrl, assetUrl } from '../../shared/api.js';
import { money } from '../../shared/format.js';
import { openModal, closeModal, field, toast, confirmAction } from '../ui.js';

export const title = 'Menu';

let categories = [];
let items = [];
let currency = 'RWF';

export async function render(root) {
  try {
    const s = await api('/api/settings');
    currency = s.currency || 'RWF';
  } catch (e) {}
  await reload();

  const toolbar = el(
    'div',
    { class: 'toolbar' },
    el('button', { class: 'btn btn-primary btn-sm', id: 'new-item', text: '+ New item' }),
    el('button', { class: 'btn btn-ghost btn-sm', id: 'new-cat', text: '+ New category' }),
    el('button', { class: 'btn btn-ghost btn-sm', id: 'stock-history', text: 'Stock history' })
  );
  const catPanel = el('div', { class: 'panel' }, el('h3', { text: 'Categories' }));
  const catList = el('div', { id: 'cat-list' });
  catPanel.append(catList);
  const itemPanel = el('div', { class: 'panel' }, el('h3', { text: 'Items' }));
  const itemList = el('div', { id: 'item-list' });
  itemPanel.append(itemList);
  root.append(toolbar, catPanel, itemPanel);

  $('#new-item', root).addEventListener('click', () => itemEditor(null));
  $('#new-cat', root).addEventListener('click', () => categoryEditor(null));
  $('#stock-history', root).addEventListener('click', showStockHistory);

  drawCats(catList);
  drawItems(itemList);

  delegate(itemList, 'click', '[data-edit-item]', (e, b) => itemEditor(items.find((i) => String(i._id) === b.dataset.editItem)));
  delegate(itemList, 'click', '[data-del-item]', async (e, b) => {
    if (!confirmAction('Delete this item?')) return;
    try {
      await api(`/api/menu/items/${b.dataset.delItem}`, { method: 'DELETE' });
      toast('Item deleted');
      await reload();
      drawItems(itemList);
    } catch (err) {
      toast(err.message);
    }
  });
  delegate(itemList, 'click', '[data-avail]', async (e, b) => {
    const id = b.dataset.avail;
    const item = items.find((i) => String(i._id) === id);
    try {
      await api(`/api/menu/items/${id}/availability`, { method: 'PATCH', body: { isAvailable: !item.isAvailable } });
      item.isAvailable = !item.isAvailable;
      drawItems(itemList);
    } catch (err) {
      toast(err.message);
    }
  });
}

async function showStockHistory() {
  try {
    const result = await api('/api/menu/stock-movements?limit=50');
    const rows = result.rows || [];
    const table = el('table', { class: 'data-table' });
    table.append(el('thead', {}, el('tr', {}, ['Date', 'Menu item', 'Movement', 'Before → after', 'Reason', 'Staff'].map((label) => el('th', { text: label })))));
    const body = el('tbody');
    for (const movement of rows) {
      const itemName = movement.menuItem?.name?.en || 'Deleted menu item';
      const orderLabel = movement.order?.orderNumber ? 'Order ' + movement.order.orderNumber : '';
      body.append(el('tr', {},
        el('td', { text: new Date(movement.createdAt).toLocaleString() }),
        el('td', { text: itemName }),
        el('td', { text: movement.type.replaceAll('_', ' ') + ' (' + movement.quantity + ')' }),
        el('td', { text: movement.beforeQuantity + ' → ' + movement.afterQuantity }),
        el('td', { text: [movement.reason, orderLabel].filter(Boolean).join(' · ') || '—' }),
        el('td', { text: movement.performedBy?.name || 'System' })
      ));
    }
    if (!rows.length) body.append(el('tr', {}, el('td', { colspan: '6', text: 'No stock movements recorded yet.' })));
    table.append(body);
    const content = el('div', { style: 'max-width:100%;overflow:auto' }, table);
    openModal({ title: 'Stock movement history', body: content, footer: [el('button', { class: 'btn btn-primary', text: 'Close', onclick: closeModal })] });
  } catch (err) {
    toast(err.message || 'Could not load stock history');
  }
}
async function reload() {
  const [c, i] = await Promise.all([api('/api/menu/categories'), api('/api/menu/items')]);
  categories = c;
  items = i;
}

function drawCats(list) {
  list.innerHTML = '';
  if (!categories.length) list.append(el('div', { class: 'muted', text: 'No categories.' }));
  for (const c of categories) {
    const count = items.filter((i) => String(i.category) === String(c._id)).length;
    list.append(
      el(
        'div',
        { class: 'stock-row', style: 'margin-bottom:6px' },
        el('div', {}, el('div', { class: 'name', text: (c.name && c.name.en) || '' }), el('div', { class: 'st', text: `${count} items · ${c.isActive ? 'active' : 'hidden'}` })),
        el(
          'div',
          { style: 'display:flex;gap:6px' },
          el('button', { class: 'btn btn-ghost btn-sm', 'data-cat-edit': String(c._id), text: 'Edit' }),
          el('button', {
            class: 'btn btn-ghost btn-sm',
            'data-cat-del': String(c._id),
            text: 'Delete',
            onclick: async () => {
              if (!confirmAction('Delete this category? Items must be moved first.')) return;
              try {
                await api(`/api/menu/categories/${c._id}`, { method: 'DELETE' });
                toast('Category deleted');
                await reload();
                drawCats(list);
              } catch (err) {
                toast(err.message);
              }
            }
          })
        )
      )
    );
  }
  delegate(list, 'click', '[data-cat-edit]', (e, b) => categoryEditor(categories.find((c) => String(c._id) === b.dataset.catEdit)));
}

function drawItems(list) {
  list.innerHTML = '';
  if (!items.length) {
    list.append(el('div', { class: 'muted', text: 'No items.' }));
    return;
  }
  const tbl = el('table', { class: 'data-table menu-items-table' });
  tbl.append(el('thead', {}, el('tr', {}, ['', 'Name', 'Category', 'Price', 'Station', 'Available', ''].map((h) => el('th', { text: h })))));
  const tb = el('tbody');
    const catName = (id) => {
      const cat = categories.find((c) => String(c._id) === String(id));
      return (cat && cat.name && cat.name.en) || '—';
    };
  for (const i of items) {
    tb.append(
      el(
        'tr',
        {},
        el('td', { 'data-label': 'Photo' }, (() => { const photo = el('img', { class: 'thumb menu-admin-thumb', src: assetUrl((i.image && (i.image.thumbUrl || i.image.url)) || ''), alt: (i.name && i.name.en) || 'Menu item', loading: 'lazy', decoding: 'async' }); photo.addEventListener('error', () => { photo.classList.add('thumb-missing'); photo.removeAttribute('src'); }); return photo; })()),
        el('td', { 'data-label': 'Name', text: (i.name && i.name.en) || '' }),
        el('td', { 'data-label': 'Category', text: catName(i.category) }),
        el('td', { 'data-label': 'Price', text: money(i.price, currency) }),
        el('td', { 'data-label': 'Station', text: i.station }),
        el('td', { 'data-label': 'Available' }, el('button', { class: `switch ${i.isAvailable ? 'on' : 'off'}`, 'data-avail': String(i._id), text: i.isAvailable ? 'Yes' : 'No' })),
        el(
          'td',
          { 'data-label': 'Actions', class: 'menu-row-actions', style: 'white-space:nowrap' },
          el('button', { class: 'btn btn-ghost btn-sm', 'data-edit-item': String(i._id), text: 'Edit' }),
          el('button', { class: 'btn btn-ghost btn-sm text-danger', 'data-del-item': String(i._id), text: 'Del' })
        )
      )
    );
  }
  tbl.append(tb);
  list.append(tbl);
}

/* ---------------- category editor ---------------- */
function categoryEditor(cat) {
  const en = el('input', { class: 'input', value: (cat && cat.name && cat.name.en) || '' });
  const fr = el('input', { class: 'input', value: (cat && cat.name && cat.name.fr) || '' });
  const rw = el('input', { class: 'input', value: (cat && cat.name && cat.name.rw) || '' });
  const sort = el('input', { class: 'input', type: 'number', value: (cat && cat.sortOrder != null ? cat.sortOrder : categories.length )});
  const active = el('input', { type: 'checkbox', checked: cat ? cat.isActive !== false : true });
  const body = el(
    'div',
    { class: 'form-grid' },
    field('Name (EN)', en),
    field('Name (FR)', fr),
    field('Name (RW)', rw),
    field('Sort order', sort),
    el('label', { class: 'form-field' }, el('span', { text: 'Active' }), active)
  );
  openModal({
    title: cat ? 'Edit category' : 'New category',
    body,
    footer: [
      el('button', { class: 'btn btn-ghost', onclick: closeModal, text: 'Cancel' }),
      el('button', {
        class: 'btn btn-primary',
        text: 'Save',
        onclick: async () => {
          if (!en.value.trim()) return toast('Name (EN) is required');
          const payload = { name: { en: en.value.trim(), fr: fr.value.trim(), rw: rw.value.trim() }, sortOrder: Number(sort.value) || 0, isActive: active.checked };
          try {
            if (cat) await api(`/api/menu/categories/${cat._id}`, { method: 'PATCH', body: payload });
            else await api('/api/menu/categories', { method: 'POST', body: payload });
            closeModal();
            toast('Saved');
            await reload();
            drawCats(document.querySelector('#cat-list'));
            drawItems(document.querySelector('#item-list'));
          } catch (err) {
            toast(err.message);
          }
        }
      })
    ]
  });
}

/* ---------------- item editor ---------------- */
function itemEditor(item) {
  const f = {
    en: el('input', { class: 'input', value: (item && item.name && item.name.en) || '' }),
    fr: el('input', { class: 'input', value: (item && item.name && item.name.fr) || '' }),
    rw: el('input', { class: 'input', value: (item && item.name && item.name.rw) || '' }),
    descEn: el('textarea', { class: 'input', rows: 2 }, (item && item.description && item.description.en) || ''),
    descFr: el('textarea', { class: 'input', rows: 2 }, (item && item.description && item.description.fr) || ''),
    descRw: el('textarea', { class: 'input', rows: 2 }, (item && item.description && item.description.rw) || ''),
    price: el('input', { class: 'input', type: 'number', min: 0, value: (item && item.price != null ? item.price : 0 )}),
    category: el('select', { class: 'input' }),
    station: el('select', { class: 'input' }),
    prep: el('input', { class: 'input', type: 'number', min: 0, max: 180, value: (item && item.prepTimeMinutes != null ? item.prepTimeMinutes : 10 )}),
    from: el('input', { class: 'input', type: 'time', value: (item && item.availableFrom) || '' }),
    to: el('input', { class: 'input', type: 'time', value: (item && item.availableTo) || '' }),
    available: el('input', { type: 'checkbox', checked: item ? item.isAvailable !== false : true }),
    trackStock: el('input', { type: 'checkbox', checked: (item && item.trackStock) || false }),
    stockQty: el('input', { class: 'input', type: 'number', min: 0, value: (item && item.stockQty != null ? item.stockQty : 0 )}),
    lowStock: el('input', { class: 'input', type: 'number', min: 0, value: (item && item.lowStockThreshold != null ? item.lowStockThreshold : 3 )}),
    tags: el('input', { class: 'input', value: ((item && item.tags) || []).join(', '), placeholder: 'vegetarian, spicy, popular, new' })
  };
  for (const c of categories) f.category.append(el('option', { value: String(c._id), text: (c.name && c.name.en) || '', selected: item && String(item.category) === String(c._id) }));
  for (const s of ['kitchen', 'bar', 'dessert']) f.station.append(el('option', { value: s, text: s, selected: ((item && item.station) || 'kitchen') === s }));

  // image
  let image = (item && item.image) ? { ...item.image } : { url: '', thumbUrl: '' };
  const previewWrap = el('div', { class: 'image-preview-wrap' });
  const setPreview = (src) => {
    previewWrap.replaceChildren();
    if (src) previewWrap.append(el('img', { class: 'thumb', src: assetUrl(src), style: 'width:80px;height:80px;object-fit:cover', alt: '' }));
    else previewWrap.append(el('div', { class: 'thumb', style: 'width:80px;height:80px' }));
  };
  setPreview(image.thumbUrl);
  const imageCredit = el('small', { class: 'muted', style: 'font-size:0.75rem;max-width:260px;overflow-wrap:anywhere', text: image.attribution ? `Image credit: ${image.attribution}` : '' });
  const file = el('input', { type: 'file', accept: 'image/*' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    const fd = new FormData();
    fd.append('image', file.files[0]);
    try {
      const res = await fetch(apiUrl('/api/upload/image'), { method: 'POST', body: fd, credentials: 'include' });
      const json = await res.json();
      if (!json.ok) throw new Error((json.error && json.error.message) || 'Upload failed');
      image = { ...json.data, source: 'upload' };
      setPreview(image.thumbUrl);
      imageCredit.textContent = '';
      toast('Image uploaded');
    } catch (err) {
      toast(err.message);
    }
  });


  // Search Wikimedia Commons for reusable food photography.
  const commonsQuery = el('input', { class: 'input', placeholder: 'Search Wikimedia Commons (e.g. grilled chicken, cappuccino)…', value: (item && item.name && item.name.en) || '' });
  const commonsSearch = el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Search Commons' });
  const commonsStatus = el('p', { class: 'muted', style: 'margin:6px 0;font-size:0.8rem' });
  const commonsResults = el('div', { class: 'full', style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;max-height:260px;overflow:auto' });
  const commonsPanel = el('div', { class: 'full', style: 'display:grid;gap:8px;padding:10px;border:1px solid var(--border,#ddd);border-radius:10px' },
    el('strong', { text: 'Search Wikimedia Commons' }),
    el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, commonsQuery, commonsSearch),
    commonsStatus, commonsResults,
    el('small', { class: 'muted', text: 'Images are imported into your restaurant image storage. Check each file’s licence and attribution requirements before publishing.' })
  );
  commonsSearch.addEventListener('click', async () => {
    const query = commonsQuery.value.trim();
    if (query.length < 2) return toast('Enter at least 2 characters to search');
    commonsSearch.disabled = true;
    commonsStatus.textContent = 'Searching Wikimedia Commons…';
    commonsResults.replaceChildren();
    try {
      const data = await api('/api/upload/wikimedia/search?q=' + encodeURIComponent(query));
      const results = data.results || [];
      commonsStatus.textContent = results.length ? `${results.length} images found. Select one to import it.` : 'No matching images found. Try another search.';
      for (const result of results) {
        const card = el('div', { style: 'display:grid;gap:6px;align-content:start;min-width:0;padding:8px;border:1px solid var(--border,#ddd);border-radius:8px' });
        const photo = el('img', { src: result.thumbUrl, alt: result.title, loading: 'lazy', style: 'width:100%;height:105px;object-fit:cover;border-radius:6px;background:#eee' });
        const title = el('div', { text: result.title, style: 'font-size:0.78rem;font-weight:600;overflow-wrap:anywhere' });
        const credit = el('div', { text: [result.author, result.license].filter(Boolean).join(' · ') || 'Licence details unavailable', style: 'font-size:0.7rem;color:var(--muted,#666);overflow-wrap:anywhere' });
        const use = el('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Use this image' });
        use.addEventListener('click', async () => {
          use.disabled = true;
          use.textContent = 'Importing…';
          try {
            const stored = await api('/api/upload/image/url', { method: 'POST', body: { url: result.thumbUrl } });
            image = {
              ...stored, source: 'wikimedia_commons', sourcePageUrl: result.sourcePageUrl, title: result.title,
              author: result.author, license: result.license, licenseUrl: result.licenseUrl,
              attribution: result.attribution, attributionRequired: result.attributionRequired
            };
            setPreview(image.thumbUrl);
            imageCredit.textContent = image.attribution ? `Image credit: ${image.attribution}` : 'Wikimedia Commons image selected';
            toast('Commons image imported. Attribution will be shown on the customer menu.');
          } catch (err) {
            toast(err.message || 'Could not import this Commons image');
            use.disabled = false;
            use.textContent = 'Use this image';
          }
        });
        card.append(photo, title, credit, use);
        commonsResults.append(card);
      }
    } catch (err) {
      commonsStatus.textContent = err.message || 'Image search failed. Please try again.';
    } finally {
      commonsSearch.disabled = false;
    }
  });

  // Select a real, public food photograph from the connected Cloudinary library.
  const cloudinaryPhotos = [
    ['samples/food/fish-vegetables', 'Fish with vegetables'],
    ['samples/food/pot-mussels', 'Seafood pot'],
    ['samples/food/dessert', 'Dessert plate'],
    ['samples/breakfast', 'Breakfast plate'],
    ['samples/food/spices', 'Spices']
  ];
  const cloudinaryLibrary = el('select', { class: 'input' },
    el('option', { value: '', text: 'Choose a Cloudinary food photo…' }),
    ...cloudinaryPhotos.map(([id, label]) => el('option', { value: id, text: label }))
  );
  const useCloudinaryImage = el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Use selected photo' });
  useCloudinaryImage.addEventListener('click', () => {
    const selected = cloudinaryPhotos.find(([id]) => id === cloudinaryLibrary.value);
    if (!selected) return toast('Choose a photo first');
    const url = `https://res.cloudinary.com/dhzb3n6s8/image/upload/f_auto,q_auto,w_900,c_limit/${selected[0]}.jpg`;
    image = { url, thumbUrl: url, storage: 'cloudinary', source: 'cloudinary' };
    setPreview(url);
    imageCredit.textContent = '';
    toast('Cloudinary photo selected. Save the menu item to apply it.');
  });

  // Import a Pixabay or Cloudinary image URL and store an optimized copy.
  const remoteImageUrl = el('input', { class: 'input', placeholder: 'Paste a Pixabay or Cloudinary image URL…' });
  const importImageBtn = el('button', { class: 'btn btn-ghost btn-sm', text: 'Import image URL' });
  importImageBtn.addEventListener('click', async () => {
    const url = remoteImageUrl.value.trim();
    if (!url) return toast('Paste an image URL first');
    importImageBtn.disabled = true;
    try {
      const data = await api('/api/upload/image/url', { method: 'POST', body: { url } });
      image = { ...data, source: url.includes('pixabay') ? 'pixabay' : (url.includes('cloudinary') ? 'cloudinary' : undefined) };
      setPreview(image.thumbUrl);
      imageCredit.textContent = '';
      toast('Image imported and optimized');
    } catch (err) {
      toast(err.message || 'Image import failed');
    } finally {
      importImageBtn.disabled = false;
    }
  });

  // options editor
  let options = ((item && item.options) || []).map((o) => ({ ...o, choices: o.choices.map((c) => ({ ...c })) }));
  const optWrap = el('div', { class: 'full' });
  function drawOptions() {
    optWrap.innerHTML = '';
    optWrap.append(el('label', { text: 'Option groups' }));
    options.forEach((opt, oi) => {
      const choicesWrap = el('div');
      opt.choices.forEach((ch, ci) => {
        const lbl = el('input', { class: 'input', value: ch.label, placeholder: 'Choice', style: 'flex:1' });
        const price = el('input', { class: 'input', type: 'number', value: (ch.extraPrice != null ? ch.extraPrice : 0), style: 'width:90px' });
        lbl.addEventListener('input', () => (ch.label = lbl.value));
        price.addEventListener('input', () => (ch.extraPrice = Number(price.value)));
        choicesWrap.append(
          el('div', { style: 'display:flex;gap:6px;margin-bottom:4px' }, lbl, price, el('button', { class: 'btn btn-ghost btn-sm', text: '✕', onclick: () => (opt.choices.splice(ci, 1), drawOptions()) }))
        );
      });
      const nameI = el('input', { class: 'input', value: opt.name, placeholder: 'Group name (e.g. Size)' });
      nameI.addEventListener('input', () => (opt.name = nameI.value));
      const reqC = el('input', { type: 'checkbox', checked: opt.required });
      reqC.addEventListener('change', () => (opt.required = reqC.checked));
      const mulC = el('input', { type: 'checkbox', checked: opt.multiple });
      mulC.addEventListener('change', () => (opt.multiple = mulC.checked));
      optWrap.append(
        el(
          'div',
          { class: 'panel', style: 'padding:10px;margin-bottom:8px' },
          el('div', { style: 'display:flex;gap:6px;margin-bottom:6px' }, nameI, el('label', { style: 'font-size:0.75rem' }, reqC, 'Required'), el('label', { style: 'font-size:0.75rem' }, mulC, 'Multiple'), el('button', { class: 'btn btn-ghost btn-sm', text: 'Remove', onclick: () => (options.splice(oi, 1), drawOptions()) })),
          choicesWrap,
          el('button', { class: 'btn btn-ghost btn-sm', text: '+ Add choice', onclick: () => (opt.choices.push({ label: '', extraPrice: 0 }), drawOptions()) })
        )
      );
    });
    optWrap.append(el('button', { class: 'btn btn-ghost btn-sm', text: '+ Add option group', onclick: () => (options.push({ name: '', required: false, multiple: false, choices: [] }), drawOptions()) }));
  }
  drawOptions();

  const body = el(
    'div',
    { class: 'form-grid' },
    field('Name (EN)', f.en),
    field('Name (FR)', f.fr),
    field('Name (RW)', f.rw),
    field('Description (EN)', f.descEn, { full: true }),
    field('Description (FR)', f.descFr),
    field('Description (RW)', f.descRw),
    field('Price', f.price),
    field('Category', f.category),
    field('Station', f.station),
    field('Prep minutes', f.prep),
    field('Available from', f.from),
    field('Available to', f.to),
    field('Tags (comma sep)', f.tags, { full: true }),
    el('div', { class: 'full', style: 'display:flex;gap:16px;align-items:center;flex-wrap:wrap' }, previewWrap, imageCredit, file, cloudinaryLibrary, useCloudinaryImage, remoteImageUrl, importImageBtn),
    commonsPanel,
    el('label', { class: 'form-field' }, el('span', { text: 'Is available' }), f.available),
    el('label', { class: 'form-field' }, el('span', { text: 'Track stock' }), f.trackStock),
    field('Stock qty', f.stockQty),
    field('Low-stock threshold', f.lowStock),
    optWrap
  );

  openModal({
    title: item ? 'Edit item' : 'New item',
    body,
    footer: [
      el('button', { class: 'btn btn-ghost', onclick: closeModal, text: 'Cancel' }),
      el('button', {
        class: 'btn btn-primary',
        text: 'Save',
        onclick: async () => {
          if (!f.en.value.trim()) return toast('Name (EN) is required');
          if (!f.category.value) return toast('Pick a category');
          const payload = {
            name: { en: f.en.value.trim(), fr: f.fr.value.trim(), rw: f.rw.value.trim() },
            description: { en: f.descEn.value.trim(), fr: f.descFr.value.trim(), rw: f.descRw.value.trim() },
            price: Number(f.price.value) || 0,
            category: f.category.value,
            station: f.station.value,
            prepTimeMinutes: Number(f.prep.value) || 0,
            availableFrom: f.from.value || '',
            availableTo: f.to.value || '',
            isAvailable: f.available.checked,
            trackStock: f.trackStock.checked,
            stockQty: Number(f.stockQty.value) || 0,
            lowStockThreshold: Number(f.lowStock.value) || 0,
            tags: f.tags.value.split(',').map((t) => t.trim()).filter((t) => ['vegetarian', 'spicy', 'popular', 'new'].includes(t)),
            image,
            options: options.filter((o) => o.name.trim()).map((o) => ({ name: o.name.trim(), required: !!o.required, multiple: !!o.multiple, choices: o.choices.filter((c) => c.label.trim()).map((c) => ({ label: c.label.trim(), extraPrice: Number(c.extraPrice) || 0 })) }))
          };
          try {
            if (item) await api(`/api/menu/items/${item._id}`, { method: 'PATCH', body: payload });
            else await api('/api/menu/items', { method: 'POST', body: payload });
            closeModal();
            toast('Saved');
            await reload();
            drawItems(document.querySelector('#item-list'));
            drawCats(document.querySelector('#cat-list'));
          } catch (err) {
            toast(err.message);
          }
        }
      })
    ]
  });
}
