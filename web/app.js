import { CATEGORIES } from './parser.js';
import { Store, shiftMonth } from './store.js';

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
const badge = (icon) => el('span', { className: 'badge' }, svg('svg', { 'aria-hidden': 'true' }, svg('use', { href: `#c-${icon}` })));

const money = (c) => (c / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round = (c) => Math.round(c / 100).toLocaleString('en');
const short = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 10000 ? `${+(v / 1000).toFixed(1)}K` : v.toLocaleString('en'));
const cents = (text) => {
  const s = text.replace(/[,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Math.round(parseFloat(s) * 100) : 0;
};
const date = (iso, o) => new Date(iso.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const monthName = (m, o = { month: 'long' }) => date(`${m}-01`, o);
const daysIn = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
const dayKey = (m, d) => `${m}-${String(d).padStart(2, '0')}`;
const addisTime = (epoch) => new Date(epoch + 3 * 3600e3).toISOString().slice(0, 19);
const today = () => addisTime(Date.now()).slice(0, 10);

const METHOD = { telebirr: 'Telebirr', cbe: 'CBE', cash: 'Cash' };
const ICON = {
  'Food & drink': 'food', Transport: 'transport', Shopping: 'shopping', 'Airtime & internet': 'airtime',
  'Bills & utilities': 'bills', Health: 'health', People: 'people', Cash: 'cash', Other: 'other', Income: 'income',
};
const SPENDING = CATEGORIES.filter((c) => c !== 'Income');
const nameOf = (t) => t.party ?? (t.manual ? (t.direction === 'out' ? 'Cash spending' : 'Cash received')
  : `${METHOD[t.source]} ${t.direction === 'out' ? 'payment' : 'money received'}`);

const store = new Store(phone.loadState());
let data;
let month; // undefined follows the current month
let tab = 'home';
let filter = null; // { source } or { category }
let editing;
let limiting;
let manualIn = false;

// ---- Reading and saving

function refresh() {
  const allowed = phone.hasPermission();
  $('welcome').hidden = allowed;
  $('app').hidden = !allowed;
  if (!allowed) return;
  const messages = JSON.parse(phone.readMessages()).map(({ address, body, date: sent }) => ({
    source: address.toUpperCase() === 'CBE' ? 'cbe' : 'telebirr', body, received: addisTime(sent),
  }));
  if (store.add(messages)) phone.saveState(store.serialize());
  render();
}
window.refresh = refresh;
window.onPermission = (granted) => { $('denied').hidden = granted; refresh(); };
window.onExport = (saved) => { if (saved) toast('Saved your spreadsheet file'); };
// The phone's back button closes a sheet, then returns to Home, then leaves.
window.goBack = () => {
  const open = document.querySelector('dialog[open]');
  if (open) { open.close(); return true; }
  if (tab !== 'home' && !$('app').hidden) { go('home'); return true; }
  return false;
};

function save() { phone.saveState(store.serialize()); render(); }

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3000);
}

// ---- Screens

function go(name) {
  tab = name;
  render();
  scrollTo(0, 0);
}

function render() {
  const now = today().slice(0, 7);
  data = store.month(month ?? now, today());
  $('tip').hidden = true;
  $('month').textContent = monthName(data.month, { month: 'long', year: 'numeric' });
  $('prev').disabled = !data.months.length || data.month <= data.months.at(-1);
  $('next').disabled = data.month >= now;
  for (const name of ['home', 'activity', 'trends', 'budget']) $(name).hidden = name !== tab;
  $('add').hidden = tab !== 'home' && tab !== 'activity';
  for (const b of $('tabs').children) b.dataset.go === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  ({ home: drawHome, activity: drawActivity, trends: drawTrends, budget: drawBudget })[tab]();
}

function daysLeft() {
  const now = today();
  return now.startsWith(data.month) ? daysIn(data.month) - +now.slice(8) + 1 : 0;
}

function drawHome() {
  const { totals, budgets, previous } = data;
  $('spent').replaceChildren(el('small', { textContent: 'ETB' }), money(totals.spent));
  $('received').textContent = `ETB ${money(totals.received)}`;
  $('fees').textContent = `ETB ${money(totals.fees)}`;

  const left = daysLeft();
  const diff = totals.spent - previous.toDate;
  const when = left ? `than this time in ${monthName(previous.month)}` : `than in ${monthName(previous.month)}`;
  $('compare').hidden = !previous.exists;
  $('compare').textContent = Math.abs(diff) < 100 ? `About the same as ${monthName(previous.month)}` : `ETB ${round(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} ${when}`;

  const total = budgets.total;
  $('hero-budget').hidden = !total;
  $('hero-set').hidden = !!total;
  if (total) {
    const rest = total - totals.spent;
    $('hero-bar').style.width = `${Math.min(100, (totals.spent / total) * 100)}%`;
    $('hero-left').textContent = rest < 0 ? `ETB ${round(-rest)} over your ETB ${round(total)} budget`
      : left ? `ETB ${round(rest)} left, about ${round(rest / left)} a day` : `ETB ${round(rest)} under your ETB ${round(total)} budget`;
  }

  $('accounts').hidden = !data.accounts.length;
  const several = data.accounts.filter((a) => a.source === 'cbe').length > 1;
  $('accounts').replaceChildren(...data.accounts.map((a) => el('div', { className: 'card' },
    el('span', { textContent: `${METHOD[a.source]} balance${several && a.account ? ` (${a.account})` : ''}` }),
    el('b', { textContent: money(a.balance) }),
    el('small', { textContent: `As of ${date(a.at, { day: 'numeric', month: 'short' })}, ${a.at.slice(11, 16)}` }))));

  $('empty').hidden = data.months.length > 0 || data.review.length > 0;
  $('review').hidden = !data.review.length;
  $('review-title').textContent = data.review.length === 1 ? "1 message I couldn't read" : `${data.review.length} messages I couldn't read`;
  $('review-list').replaceChildren(...data.review.map((r) => el('li', {}, r.body,
    el('button', { textContent: 'Dismiss', onclick: () => { store.dismiss(r.id); save(); } }))));
  $('home-cats-card').hidden = !data.byCategory.length;
  $('home-cats').replaceChildren(...categoryBars(data.byCategory.slice(0, 4)));
  $('recent-card').hidden = !data.transactions.length;
  $('recent').replaceChildren(...data.transactions.slice(0, 5).map((t) => row(t, true)));
}

function categoryBars(list) {
  const max = data.byCategory[0]?.amount;
  return list.map((c) => {
    const bar = el('i', { className: 'bar' });
    bar.style.width = `${(c.amount / max) * 100}%`;
    return el('button', { className: 'cat', onclick: () => { filter = { category: c.name }; $('search').value = ''; go('activity'); } },
      badge(ICON[c.name]), el('span', { textContent: c.name }), el('span', { className: 'value', textContent: money(c.amount) }), bar);
  });
}

function row(t, withDate) {
  const out = t.direction === 'out';
  const status = t.ownTransfer ? 'Between your accounts' : t.excluded ? 'Not counted' : t.category;
  const time = t.manual ? '' : t.at.slice(11, 16);
  const details = [[withDate && date(t.at, { day: 'numeric', month: 'short' }), time].filter(Boolean).join(', '), METHOD[t.source], status];
  return el('button', { className: `${out ? '' : 'in'} ${t.excluded ? 'off' : ''}`, onclick: () => edit(t) },
    badge(t.ownTransfer ? 'move' : ICON[t.category]),
    el('span', { className: 'name', textContent: t.note || nameOf(t) }),
    el('span', { className: 'amount', textContent: `${out ? '−' : '+'}${money(t.amount + t.fee)}` }),
    el('small', { textContent: details.filter(Boolean).join(' · ') }));
}

function drawActivity() {
  const options = [['All', null], ['Telebirr', { source: 'telebirr' }], ['CBE', { source: 'cbe' }], ['Cash', { source: 'cash' }],
    ...data.byCategory.map((c) => [c.name === 'Cash' ? 'Cash withdrawals' : c.name, { category: c.name }])];
  const same = (a, b) => a?.source === b?.source && a?.category === b?.category;
  if (!options.some(([, f]) => same(f, filter))) filter = null;
  $('chips').replaceChildren(...options.map(([label, f]) => {
    const b = el('button', { textContent: label, onclick: () => { filter = f; drawActivity(); } });
    b.setAttribute('aria-pressed', same(f, filter));
    return b;
  }));
  const pressed = $('chips').querySelector('[aria-pressed=true]');
  $('chips').scrollLeft = pressed.offsetLeft - ($('chips').clientWidth - pressed.offsetWidth) / 2;

  const q = $('search').value.trim().toLowerCase();
  const list = data.transactions.filter((t) => (!filter?.source || t.source === filter.source) &&
    (!filter?.category || (t.category === filter.category && t.direction === 'out')) &&
    (!q || `${nameOf(t)} ${t.note} ${t.category} ${t.ref ?? ''} ${money(t.amount)} ${t.amount / 100}`.toLowerCase().includes(q)));
  $('no-rows').hidden = list.length > 0;
  const days = Map.groupBy(list, (t) => t.at.slice(0, 10));
  $('rows').replaceChildren(...[...days].flatMap(([day, items]) => {
    const spent = items.reduce((a, t) => a + (t.direction === 'out' && !t.excluded ? t.amount + t.fee : 0), 0);
    const label = day === today() ? 'Today' : date(day, { weekday: 'long', day: 'numeric', month: 'long' });
    return [el('div', { className: 'day' }, el('span', { textContent: label }), el('span', { textContent: spent ? `ETB ${money(spent)}` : '' })),
      el('div', { className: 'card rows' }, ...items.map((t) => row(t, false)))];
  }));
}

// ---- Charts

function scale(max) {
  const pow = 10 ** Math.floor(Math.log10(max / 2));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => max / s <= 4) ?? 10 * pow;
  return { step, top: Math.ceil(max / step) * step };
}

function frame(id, label, max, H = 200) {
  const { step, top } = scale(max);
  const W = $(id).clientWidth, L = 42, B = 24, T = 10;
  const y = (v) => T + (H - B - T) * (1 - v / top);
  const root = svg('svg', { width: W, height: H, role: 'group', 'aria-label': label });
  for (let v = 0; v <= top + step / 2; v += step) {
    root.append(svg('line', { x1: L, x2: W, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis' }),
      svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, top >= 10000 && v ? short(v).replace(/^(\d+)$/, (n) => `${n / 1000}K`) : v.toLocaleString('en')));
  }
  $(id).replaceChildren(root);
  return { root, W, H, L, B, T, y };
}

function showTip(text, x, top) {
  $('tip').textContent = text;
  $('tip').hidden = false;
  const w = $('tip').offsetWidth;
  $('tip').style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x - w / 2))}px`;
  $('tip').style.top = `${Math.max(8, top - $('tip').offsetHeight - 10)}px`;
}

function drawTrends() {
  drawPace();
  drawMonths();
  const none = () => [el('p', { textContent: 'No spending this month.' })];
  $('cats').replaceChildren(...(data.byCategory.length ? categoryBars(data.byCategory) : none()));
  $('parties').replaceChildren(...(data.parties.length ? data.parties.slice(0, 6).map((p) => el('div', { className: 'row' }, badge('people'),
    el('span', { className: 'name', textContent: p.name }), el('span', { className: 'amount', textContent: money(p.amount) }),
    el('small', { textContent: p.count === 1 ? '1 payment' : `${p.count} payments` }))) : none()));
}

// Running total by day, this month against the one before.
function drawPace() {
  const { month: m, previous, budgets } = data;
  const run = (byDay, key, last) => {
    let sum = 0;
    return Array.from({ length: last }, (_, i) => (sum += byDay[dayKey(key, i + 1)] ?? 0) / 100);
  };
  const now = run(data.byDay, m, today().startsWith(m) ? +today().slice(8) : daysIn(m));
  const then = previous.exists ? run(previous.byDay, previous.month, daysIn(previous.month)) : [];
  const limit = budgets.total ? budgets.total / 100 : 0;
  const count = Math.max(daysIn(m), then.length);
  const f = frame('pace', 'Running total by day', Math.max(now.at(-1), then.at(-1) ?? 0, limit, 100));
  const x = (d) => f.L + 6 + ((f.W - f.L - 12) * (d - 1)) / (count - 1);
  const path = (list) => list.map((v, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)},${f.y(v).toFixed(1)}`).join('');
  for (const d of [1, 10, 20, 30].filter((n) => n <= count)) f.root.append(svg('text', { x: x(d), y: f.H - 5, 'text-anchor': 'middle' }, String(d)));
  if (then.length) f.root.append(svg('path', { class: 'then', d: path(then) }));
  if (limit) f.root.append(svg('line', { class: 'limit', x1: f.L, x2: f.W, y1: f.y(limit), y2: f.y(limit) }));
  f.root.append(svg('path', { class: 'area', d: `${path(now)}L${x(now.length)},${f.y(0)}L${x(1)},${f.y(0)}Z` }), svg('path', { class: 'now', d: path(now) }));
  const dot = svg('circle', { class: 'dot', r: 5, cx: x(now.length), cy: f.y(now.at(-1)) });
  const cross = svg('line', { class: 'axis', y1: f.T, y2: f.H - f.B, visibility: 'hidden' });
  const hit = svg('rect', { class: 'hit', x: f.L, y: 0, width: f.W - f.L, height: f.H });
  f.root.append(cross, dot, hit);
  const scrub = (e) => {
    const box = f.root.getBoundingClientRect();
    const d = Math.max(1, Math.min(count, Math.round(((e.clientX - box.x - f.L - 6) / (f.W - f.L - 12)) * (count - 1)) + 1));
    cross.setAttribute('x1', x(d)); cross.setAttribute('x2', x(d)); cross.setAttribute('visibility', 'visible');
    const lines = [`Day ${d}`];
    if (now[d - 1] !== undefined) lines.push(`${monthName(m)}: ETB ${Math.round(now[d - 1]).toLocaleString('en')}`);
    if (then[d - 1] !== undefined) lines.push(`${monthName(previous.month)}: ETB ${Math.round(then[d - 1]).toLocaleString('en')}`);
    showTip(lines.join('\n'), box.x + x(d), box.y + f.T);
  };
  hit.addEventListener('pointerdown', scrub);
  hit.addEventListener('pointermove', scrub);
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); $('tip').hidden = true; });
  const key = (cls, text) => el('span', {}, el('i', { className: cls }), text);
  $('pace-legend').replaceChildren(key('now', `${monthName(m)}, ETB ${round(data.totals.spent)}`),
    ...(then.length ? [key('', `${monthName(previous.month)}, ETB ${Math.round(then.at(-1)).toLocaleString('en')}`)] : []),
    ...(limit ? [el('span', { textContent: `Dashed: budget, ETB ${round(budgets.total)}` })] : []));
}

function drawMonths() {
  const f = frame('months', 'Spent each month', Math.max(...data.trend.map((t) => t.spent), 10000) / 100, 180);
  const slot = (f.W - f.L) / Math.max(data.trend.length, 4), w = 24;
  data.trend.forEach((t, i) => {
    const x = f.L + i * slot + (slot - w) / 2, y0 = f.y(0), y1 = f.y(t.spent / 100), r = Math.min(4, y0 - y1);
    const current = t.month === data.month;
    const g = svg('g', { tabindex: 0, role: 'button', class: current ? '' : 'dim', 'aria-label': `${monthName(t.month)}: ETB ${money(t.spent)}` },
      svg('rect', { class: 'hit', x: f.L + i * slot + 1, y: 0, width: slot - 2, height: f.H, rx: 6 }),
      svg('path', { class: 'bar', d: `M${x},${y0}V${y1 + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${y0}Z` }),
      svg('text', { x: x + w / 2, y: f.H - 5, 'text-anchor': 'middle', class: current ? 'strong' : '' }, monthName(t.month, { month: 'short' })),
      svg('text', { x: x + w / 2, y: y1 - 6, 'text-anchor': 'middle', class: current ? 'strong' : '' }, short(Math.round(t.spent / 100))));
    g.onclick = () => { month = t.month; render(); };
    g.onkeydown = (e) => { if (e.key === 'Enter') g.onclick(); };
    f.root.append(g);
  });
}

// ---- Budget

function progress(spent, limit) {
  const bar = el('i');
  bar.style.width = `${Math.min(100, (spent / limit) * 100)}%`;
  return el('div', { className: `track ${spent > limit ? 'over' : ''}` }, bar);
}
const remaining = (spent, limit) => (spent > limit ? `ETB ${round(spent - limit)} over` : `ETB ${round(limit - spent)} left`);

function drawBudget() {
  const { budgets, totals } = data;
  const spentOn = Object.fromEntries(data.byCategory.map((c) => [c.name, c.amount]));
  const left = daysLeft();
  $('budget-total').replaceChildren(...(budgets.total ? [
    el('div', { className: 'big' }, `ETB ${round(totals.spent)} `, el('small', { textContent: `of ${round(budgets.total)}` })),
    progress(totals.spent, budgets.total),
    el('p', { textContent: remaining(totals.spent, budgets.total) + (left && budgets.total > totals.spent ? `, about ${round((budgets.total - totals.spent) / left)} a day for ${left === 1 ? 'today' : `${left} days`}` : '') }),
    el('button', { textContent: 'Change budget', onclick: () => editLimit('total') }),
  ] : [
    el('p', { textContent: 'Set how much you want to spend in a month, and the app shows what you can still spend each day.' }),
    el('button', { className: 'primary', textContent: 'Set a monthly budget', onclick: () => editLimit('total') }),
  ]));
  const order = [...SPENDING].sort((a, b) => !!budgets[b] - !!budgets[a] || (spentOn[b] ?? 0) - (spentOn[a] ?? 0));
  $('budget-cats').replaceChildren(...order.map((c) => {
    const spent = spentOn[c] ?? 0, limit = budgets[c];
    return el('button', { className: 'cat', onclick: () => editLimit(c) }, badge(ICON[c]), el('span', { textContent: c }),
      el('span', { className: 'value', textContent: limit ? `${round(spent)} of ${round(limit)}` : round(spent) }),
      ...(limit ? [progress(spent, limit), el('span', { className: `sub ${spent > limit ? 'over' : ''}`, textContent: remaining(spent, limit) })]
        : [el('span', { className: 'sub', textContent: 'No limit' })]));
  }));
}

function editLimit(name) {
  limiting = name;
  const { previous, budgets } = data;
  $('limit-title').textContent = name === 'total' ? 'Monthly budget' : `${name} limit`;
  const last = Object.values(previous.byDay).reduce((a, v) => a + v, 0);
  $('limit-hint').textContent = name === 'total' && last ? `You spent ETB ${round(last)} in ${monthName(previous.month)}.` : 'This repeats every month.';
  $('l-amount').value = budgets[name] ? String(budgets[name] / 100) : '';
  $('l-remove').textContent = budgets[name] ? 'Remove' : 'Cancel';
  $('l-error').hidden = true;
  $('limit').showModal();
}
$('l-save').onclick = () => {
  const amount = cents($('l-amount').value);
  if (!amount) { $('l-error').textContent = 'Enter an amount, such as 5000.'; $('l-error').hidden = false; return; }
  store.setBudget(limiting, amount);
  $('limit').close();
  save();
};
$('l-remove').onclick = () => { store.setBudget(limiting, 0); $('limit').close(); save(); };

// ---- Editing a transaction

function edit(t) {
  editing = t;
  const out = t.direction === 'out';
  $('edit-title').textContent = nameOf(t);
  $('edit-info').textContent = `ETB ${money(t.amount)}${t.fee ? ` plus ${money(t.fee)} in fees` : ''}, ${date(t.at, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  $('category-field').hidden = !out;
  $('category').replaceChildren(...SPENDING.map((c) => el('option', { textContent: c, selected: c === t.category })));
  $('party-field').hidden = !out || !t.party;
  $('apply').checked = false;
  $('apply-text').textContent = `Use this category for every payment to ${t.party}`;
  $('note').value = t.note;
  $('counted').checked = !t.excluded;
  $('edit-original').hidden = t.manual;
  $('edit-original').open = false;
  $('edit-body').textContent = t.body;
  $('delete').hidden = !t.manual;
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
$('delete').onclick = () => { store.remove(editing.id); $('edit').close(); save(); toast('Entry deleted'); };

// ---- Adding cash

function setManual(isIn) {
  manualIn = isIn;
  $('m-out').setAttribute('aria-pressed', !isIn);
  $('m-in').setAttribute('aria-pressed', isIn);
  $('m-category-field').hidden = isIn;
  $('m-party-label').textContent = isIn ? 'Who from' : 'What for';
}
$('m-out').onclick = () => setManual(false);
$('m-in').onclick = () => setManual(true);
$('add').onclick = () => {
  setManual(false);
  $('m-amount').value = $('m-party').value = '';
  $('m-category').replaceChildren(...SPENDING.map((c) => el('option', { textContent: c })));
  $('m-date').value = $('m-date').max = today();
  $('m-error').hidden = true;
  $('manual').showModal();
};
$('m-save').onclick = () => {
  const day = $('m-date').value;
  const amount = cents($('m-amount').value);
  const id = day <= today() && store.addManual({
    direction: manualIn ? 'in' : 'out', amount, party: $('m-party').value,
    category: manualIn ? 'Income' : $('m-category').value, date: day,
  });
  if (!id) {
    $('m-error').textContent = amount ? "Choose a date that isn't in the future." : 'Enter an amount, such as 150.';
    $('m-error').hidden = false;
    return;
  }
  $('manual').close();
  month = day.slice(0, 7);
  save();
  toast('Added');
};

// ---- Everything else

for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => { filter = null; $('search').value = ''; go(b.dataset.go); };
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
for (const d of document.querySelectorAll('dialog')) d.onclick = (e) => { if (e.target === d && e.clientY < d.getBoundingClientRect().top) d.close(); };
$('allow').onclick = () => phone.requestPermission();
$('settings').onclick = () => phone.openSettings();
$('hero-set').onclick = () => editLimit('total');
$('open-more').onclick = () => $('more').showModal();
$('export').onclick = () => { $('more').close(); phone.exportFile(`expenses-${today()}.csv`, store.csv()); };
$('prev').onclick = () => { month = shiftMonth(data.month, -1); render(); };
$('next').onclick = () => { month = shiftMonth(data.month, 1); render(); };
$('search').oninput = drawActivity;
addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width && data) { width = innerWidth; render(); } });
refresh();
