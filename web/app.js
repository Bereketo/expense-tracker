import { CATEGORIES } from './parser.js';
import { Store } from './store.js';

// Provided by MainActivity on the phone, or by made-up data in `npm run demo`.
const phone = window.Phone ?? (await import('/demo-phone.js')).phone;

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const money = (c) => (c / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (iso, o) => new Date(iso.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const addisTime = (epoch) => new Date(epoch + 3 * 3600e3).toISOString().slice(0, 19);
const METHOD = { telebirr: 'Telebirr', cbe: 'CBE' };
const nameOf = (t) => t.party ?? `${METHOD[t.source]} ${t.direction === 'out' ? 'payment' : 'money received'}`;

const store = new Store(phone.loadState());
let data;
let month; // undefined follows the latest month
let editing;

function refresh() {
  const allowed = phone.hasPermission();
  $('welcome').hidden = allowed;
  if (!allowed) { $('content').hidden = $('empty').hidden = true; return; }
  const messages = JSON.parse(phone.readMessages()).map(({ address, body, date }) => ({
    source: address.toUpperCase() === 'CBE' ? 'cbe' : 'telebirr', body, received: addisTime(date),
  }));
  if (store.add(messages)) phone.saveState(store.serialize());
  render();
}
window.refresh = refresh;
window.onPermission = (granted) => { $('denied').hidden = granted; refresh(); };
// The phone's back button closes an open sheet first.
window.closeSheet = () => { const open = $('edit').open; $('edit').close(); return open; };

function render() {
  data = store.month(month);
  const any = data.months.length || data.review.length;
  $('empty').hidden = !!any;
  $('content').hidden = !any;
  $('month').textContent = data.month ? date(data.month + '-01', { month: 'long', year: 'numeric' }) : '';
  const i = data.months.indexOf(data.month);
  $('prev').disabled = i < 0 || i >= data.months.length - 1;
  $('next').disabled = i <= 0;
  $('spent').textContent = `ETB ${money(data.totals.spent)}`;
  $('received').textContent = `ETB ${money(data.totals.received)}`;
  $('fees').textContent = data.totals.fees ? `Includes ETB ${money(data.totals.fees)} in fees` : '';
  drawDays(); drawCategories(); drawRows();
  $('review').hidden = !data.review.length;
  $('review-list').replaceChildren(...data.review.map((r) => el('li', {}, r.body,
    el('button', { textContent: 'Dismiss', onclick: () => { store.dismiss(r.id); save(); } }))));
}

function save() { phone.saveState(store.serialize()); render(); }

function drawDays() {
  $('tip').hidden = true;
  if (!data.month) return $('days').replaceChildren();
  const [y, m] = data.month.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const key = (d) => `${data.month}-${String(d + 1).padStart(2, '0')}`;
  const values = Array.from({ length: count }, (_, d) => data.byDay[key(d)] ?? 0);
  const max = Math.max(...values, 100) / 100;
  const pow = 10 ** Math.floor(Math.log10(max / 2));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => max / s <= 4) ?? 10 * pow;
  const top = Math.ceil(max / step) * step;
  const W = $('days').clientWidth, H = 180, L = 44, B = 22, T = 8;
  const yOf = (v) => T + (H - B - T) * (1 - v / top);
  const slot = (W - L) / count, w = Math.min(24, slot - 2);
  const root = svg('svg', { width: W, height: H, role: 'group', 'aria-label': 'Spent per day' });
  for (let v = 0; v <= top + step / 2; v += step) {
    root.append(svg('line', { x1: L, x2: W, y1: yOf(v), y2: yOf(v), class: v ? 'grid' : 'axis' }),
      svg('text', { x: L - 8, y: yOf(v) + 4, 'text-anchor': 'end' }, top >= 10000 && v ? `${+(v / 1000).toFixed(1)}K` : v.toLocaleString('en')));
  }
  values.forEach((v, d) => {
    const x = L + d * slot + (slot - w) / 2;
    if (d === 0 || (d + 1) % 5 === 0) root.append(svg('text', { x: x + w / 2, y: H - 5, 'text-anchor': 'middle' }, String(d + 1)));
    if (!v) return;
    const y0 = yOf(0), y1 = yOf(v / 100), r = Math.min(4, w / 2, y0 - y1);
    const label = `${date(key(d), { day: 'numeric', month: 'short' })}: ETB ${money(v)}`;
    const g = svg('g', { tabindex: 0, role: 'img', 'aria-label': label },
      svg('rect', { x: L + d * slot, y: T, width: slot, height: H - B - T, class: 'hit' }),
      svg('path', { class: 'bar', d: `M${x},${y0}V${y1 + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${y0}Z` }));
    const show = () => {
      const box = g.querySelector('.bar').getBoundingClientRect();
      $('tip').textContent = label;
      $('tip').hidden = false;
      const tw = $('tip').offsetWidth;
      $('tip').style.left = `${Math.max(4, Math.min(innerWidth - tw - 4, box.x + box.width / 2 - tw / 2))}px`;
      $('tip').style.top = `${box.y - 34}px`;
    };
    const hide = () => { $('tip').hidden = true; };
    g.addEventListener('pointerenter', show); g.addEventListener('focus', show); g.addEventListener('click', show);
    g.addEventListener('blur', hide);
    g.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
    root.append(g);
  });
  $('days').replaceChildren(root);
}

function drawCategories() {
  const max = data.byCategory[0]?.amount;
  $('cats').replaceChildren(...(max ? data.byCategory.map((c) => {
    const bar = el('i');
    bar.style.width = `${(c.amount / max) * 58}%`;
    return el('div', { className: 'cat' }, el('span', { textContent: c.name }), el('div', {}, bar, el('b', { textContent: money(c.amount) })));
  }) : [el('p', { textContent: 'No spending this month.' })]));
}

function drawRows() {
  const q = $('search').value.trim().toLowerCase();
  const rows = data.transactions.filter((t) => (!$('source').value || t.source === $('source').value) &&
    (!q || `${nameOf(t)} ${t.note} ${t.category} ${t.ref ?? ''} ${money(t.amount)}`.toLowerCase().includes(q)));
  $('no-rows').hidden = rows.length > 0;
  $('rows').replaceChildren(...rows.map((t) => {
    const out = t.direction === 'out';
    const status = t.ownTransfer ? 'Between your accounts' : t.excluded ? 'Not counted' : t.category;
    const details = [date(t.at, { day: 'numeric', month: 'short' }) + ', ' + t.at.slice(11, 16), METHOD[t.source], status];
    return el('li', {}, el('button', { className: t.excluded ? 'off' : '', onclick: () => edit(t) },
      el('span', { className: 'name', textContent: t.note || nameOf(t) }),
      el('span', { className: 'amount', textContent: `${out ? '−' : '+'}${money(t.amount + t.fee)}` }),
      el('small', { textContent: details.join(' · ') })));
  }));
}

function edit(t) {
  editing = t;
  const out = t.direction === 'out';
  $('edit-title').textContent = nameOf(t);
  $('edit-info').textContent = `ETB ${money(t.amount)}${t.fee ? ` plus ${money(t.fee)} in fees` : ''}, ${date(t.at, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  $('category-field').hidden = !out;
  $('category').replaceChildren(...CATEGORIES.filter((c) => c !== 'Income').map((c) => el('option', { textContent: c, selected: c === t.category })));
  $('party-field').hidden = !out || !t.party;
  $('apply').checked = false;
  $('apply-text').textContent = `Use this category for every payment to ${t.party}`;
  $('note').value = t.note;
  $('counted').checked = !t.excluded;
  $('edit-body').textContent = t.body;
  $('edit').querySelector('details').open = false;
  $('edit').showModal();
}

$('save').onclick = () => {
  const changes = { note: $('note').value };
  if ($('counted').checked === editing.excluded) changes.excluded = !editing.excluded;
  if (editing.direction === 'out' && ($('category').value !== editing.category || $('apply').checked)) {
    changes.category = $('category').value;
    changes.applyToParty = $('apply').checked;
  }
  store.update(editing.id, changes);
  $('edit').close();
  save();
};
$('cancel').onclick = () => $('edit').close();
$('allow').onclick = () => phone.requestPermission();
$('settings').onclick = () => phone.openSettings();
const move = (by) => { month = data.months[data.months.indexOf(data.month) + by]; render(); };
$('prev').onclick = () => move(1);
$('next').onclick = () => move(-1);
$('search').oninput = $('source').onchange = drawRows;
addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width && data) { width = innerWidth; drawDays(); } });
refresh();
