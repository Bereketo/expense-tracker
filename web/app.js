import { CALENDARS } from './calendar.js';
import { CATEGORIES } from './parser.js';
import { costOf, Store, sum } from './store.js';
import { monthName, shortMonth, shortWeekdays, translate, weekday } from './text.js';

// Provided by MainActivity on the phone, or by made-up data in `npm run demo`.
const phone = window.Phone ?? (await import('/demo-phone.js')).phone;

const $ = (id) => document.getElementById(id);
const all = (selector) => document.querySelectorAll(selector);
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

const ICON = {
  'Food & drink': 'food', Transport: 'transport', Shopping: 'shopping', 'Airtime & internet': 'airtime',
  'Bills & utilities': 'bills', Health: 'health', People: 'people', Cash: 'cash', Other: 'other', Income: 'income',
};
const SPENDING = CATEGORIES.filter((c) => c !== 'Income');
const badge = (icon) => el('span', { className: 'badge' }, svg('svg', { 'aria-hidden': 'true' }, svg('use', { href: `#c-${icon}` })));

const store = new Store(phone.loadState());
const { settings } = store; // language, calendar, hidden (all amounts), hiddenBalances (by source)
settings.hiddenBalances ??= {};
// Version 0.3.1 kept these for each account number, as "cbe|1234".
for (const [key, hidden] of Object.entries(settings.hiddenBalances)) {
  if (!key.includes('|')) continue;
  if (hidden) settings.hiddenBalances[key.split('|')[0]] = true;
  delete settings.hiddenBalances[key];
}
const amharicPhone = navigator.language.startsWith('am');
settings.language ??= amharicPhone ? 'am' : 'en';
settings.calendar ??= amharicPhone ? 'ethiopian' : 'gregorian';
// The phone keeps this one: its status bar and date picker need it before this page loads.
const theme = phone.theme(); // system, light or dark
document.documentElement.dataset.theme = theme;

let data;
let month; // undefined follows the current month
let tab = 'home';
let pickedDate = null; // YYYY-MM-DD, on the calendar page
let filter = null; // { source } or { category }
let editing;
let limiting;
let manualIn = false;

// ---- Words, amounts and dates

const t = (key, blanks) => translate(settings.language, key, blanks);
const cal = () => CALENDARS[settings.calendar];
const nameOfMonth = (key) => monthName(settings.language, settings.calendar, key);

const digits = (c, places) => (settings.hidden ? '••••' : (c / 100).toLocaleString('en', { minimumFractionDigits: places, maximumFractionDigits: places }));
const exact = (c) => digits(c, 2);
const round = (c) => digits(c, 0);
const birr = (c) => t('money', { n: round(c) });
const exactBirr = (c) => t('money', { n: exact(c) });
const short = (v) => (settings.hidden ? '••' : v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 10000 ? `${+(v / 1000).toFixed(1)}K` : v.toLocaleString('en'));
const cents = (text) => {
  const s = text.replace(/[,\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Math.round(parseFloat(s) * 100) : 0;
};

const addisTime = (epoch) => new Date(epoch + 3 * 3600e3).toISOString().slice(0, 19);
const today = () => addisTime(Date.now()).slice(0, 10);
const dayMonth = (iso) => {
  const name = nameOfMonth(cal().monthOf(iso));
  const day = cal().dayOf(iso);
  return settings.language === 'am' ? `${name} ${day}` : `${day} ${name}`;
};
const shortDate = (iso) => {
  const name = shortMonth(settings.language, settings.calendar, cal().monthOf(iso));
  const day = cal().dayOf(iso);
  return settings.language === 'am' ? `${name} ${day}` : `${day} ${name}`;
};
const fullDate = (iso) => `${dayMonth(iso)}${settings.language === 'am' ? '፣' : ''} ${cal().parts(iso).year}`;
const withWeekday = (iso) => `${weekday(settings.language, iso)}${settings.language === 'am' ? '፣' : ''} ${dayMonth(iso)}`;

const nameOf = (x) => {
  if (x.party && x.party !== 'Airtime' && x.party !== 'Cash withdrawal') return x.party;
  if (x.party) return t(x.party === 'Airtime' ? 'Airtime & internet' : 'withdrawals');
  if (x.manual) return t(x.direction === 'out' ? 'cashOut' : 'cashIn');
  return t(x.direction === 'out' ? 'payment' : 'moneyIn', { account: t(x.source) });
};

function fillWords() {
  document.documentElement.lang = settings.language;
  for (const n of all('[data-t]')) n.textContent = t(n.dataset.t);
  for (const n of all('[data-label]')) n.ariaLabel = t(n.dataset.label);
  for (const n of all('[data-hint]')) n.placeholder = t(n.dataset.hint);
  const options = {
    theme: ['system', 'light', 'dark'].map((value) => [value, t(value)]),
    language: [['en', 'English'], ['am', 'አማርኛ']],
    calendar: [['gregorian', t('gregorian')], ['ethiopian', t('ethiopian')]],
  };
  for (const n of all('[data-setting]')) {
    const name = n.dataset.setting;
    n.role = 'group';
    n.ariaLabel = t(name);
    n.replaceChildren(...options[name].map(([value, label]) => {
      const current = name === 'theme' ? theme : settings[name];
      const b = el('button', { textContent: label, ariaPressed: String(current === value) });
      b.onclick = () => {
        if (current === value) return;
        if (name === 'theme') { phone.setTheme(value); return; } // starts the page again, at #settings
        settings[name] = value;
        if (name === 'calendar') month = undefined;
        phone.saveState(store.serialize());
        fillWords();
        if (!$('app').hidden) render(true);
      };
      return b;
    }));
  }
}

// ---- Reading and saving

function refresh() {
  const allowed = phone.hasPermission();
  const opening = $('app').hidden;
  $('welcome').hidden = allowed;
  $('app').hidden = !allowed;
  if (!allowed) return;
  const messages = JSON.parse(phone.readMessages()).map(({ address, body, date }) => ({
    source: address.toUpperCase() === 'CBE' ? 'cbe' : 'telebirr', body, received: addisTime(date),
  }));
  const added = store.add(messages);
  if (added) phone.saveState(store.serialize());
  render(opening || added > 0);
}
window.refresh = refresh;
window.onPermission = (granted) => { $('denied').hidden = granted; refresh(); };
window.onExport = (saved) => { if (saved) toast(t('exported')); };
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
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2500);
}

// ---- Screens

function go(name) {
  tab = name;
  render(true);
  scrollTo(0, 0);
}

// Charts move only when there is something new to see, not on every redraw.
function render(animate = false) {
  const now = cal().monthOf(today());
  data = store.month(month ?? now, today(), cal());
  document.body.classList.toggle('animate', animate);
  $('tip').hidden = true;
  $('month').textContent = `${nameOfMonth(data.month)} ${data.month.split('-')[0]}`;
  $('prev').disabled = !data.months.length || data.month <= data.months.at(-1);
  $('next').disabled = data.month >= now;
  $('hide').ariaLabel = t(settings.hidden ? 'show' : 'hide');
  $('hide').querySelector('use').setAttribute('href', settings.hidden ? '#i-eye-off' : '#i-eye');
  for (const name of ['home', 'calendar', 'activity', 'trends', 'budget']) $(name).hidden = name !== tab;
  for (const b of all('#tabs [data-go]')) b.dataset.go === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  ({ home: drawHome, calendar: drawCalendar, activity: drawActivity, trends: drawTrends, budget: drawBudget })[tab](animate);
}

function daysLeft() {
  return cal().monthOf(today()) === data.month ? cal().daysIn(data.month) - cal().dayOf(today()) + 1 : 0;
}

function budgetText() {
  const { total } = data.budgets;
  const rest = total - data.totals.spent;
  const left = daysLeft();
  if (rest < 0) return t('overBudget', { amount: birr(-rest) });
  return left ? t('leftPerDay', { amount: birr(rest), daily: birr(rest / left) }) : t('left', { amount: birr(rest) });
}

let counting;
function countTo(node, to, animate) {
  cancelAnimationFrame(counting);
  node.textContent = exact(to);
  // Long amounts shrink to stay on one line.
  node.style.setProperty('--size', `${Math.min(58, 470 / Math.max(node.textContent.length, 6))}px`);
  if (!animate || settings.hidden || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const start = performance.now();
  const step = (time) => {
    const p = Math.min(1, Math.max(0, time - start) / 800);
    node.textContent = exact(p < 1 ? Math.round(to * (1 - (1 - p) ** 4)) : to);
    if (p < 1) counting = requestAnimationFrame(step);
  };
  counting = requestAnimationFrame(step);
}

function drawHome(animate) {
  const { totals, budgets, previous, byCategory } = data;
  const headline = (day) => {
    $('hero-label').textContent = day ? dayMonth(cal().iso(data.month, day)) : t('spent');
    countTo($('spent'), day ? sum(data.byDay[day]) : totals.spent, !day && animate);
  };
  $('hero-unit').textContent = settings.language === 'am' ? 'ብር' : 'ETB';
  headline(null);
  drawDays(headline);

  const diff = totals.spent - previous.toDate;
  $('compare').hidden = !previous.exists;
  if (previous.exists) {
    const key = Math.abs(diff) < 100 ? 'same' : (diff > 0 ? 'more' : 'less') + (daysLeft() ? 'SoFar' : '');
    $('compare').textContent = t(key, { amount: birr(Math.abs(diff)), month: nameOfMonth(previous.month) });
  }
  $('hero-track').hidden = !budgets.total;
  $('hero-track').classList.toggle('over', totals.spent > budgets.total);
  $('hero-track').firstElementChild.style.width = `${Math.min(100, (totals.spent / (budgets.total || 1)) * 100)}%`;
  $('hero-budget').textContent = budgets.total ? budgetText() : t('setBudget');
  $('hero-budget').onclick = () => (budgets.total ? go('budget') : editLimit('total'));
  $('received').textContent = exactBirr(totals.received);
  $('fees').textContent = exactBirr(totals.fees);

  $('accounts').hidden = !data.balances.length;
  $('accounts').replaceChildren(...data.balances.map((a) => {
    const name = t(a.source);
    const hidden = isBalanceHidden(a);
    const eye = el('button', { className: 'icon', ariaLabel: t(hidden ? 'showBalance' : 'hideBalance', { account: name }) },
      svg('svg', { 'aria-hidden': 'true' }, svg('use', { href: hidden ? '#i-eye-off' : '#i-eye' })));
    eye.hidden = !!settings.hidden; // the eye at the top already covers everything
    eye.onclick = () => { settings.hiddenBalances[a.source] = !hidden; save(); };
    return el('div', { className: `account ${a.source}` },
      el('span', { textContent: t('balance', { account: name }) }), eye,
      el('b', { textContent: hidden ? '••••' : exact(a.balance) }),
      el('small', { textContent: t('asOf', { date: `${shortDate(a.at)}, ${a.at.slice(11, 16)}` }) }));
  }));

  $('empty').hidden = data.months.length > 0 || data.review.length > 0;
  $('home-cats-card').hidden = !byCategory.length;
  $('share').replaceChildren(...SPENDING.map((c) => byCategory.find((x) => x.name === c)).filter(Boolean).map((c) => {
    const part = el('i', { className: `c-${ICON[c.name]}` });
    part.style.flexGrow = c.amount;
    return part;
  }));
  $('home-cats').replaceChildren(...byCategory.slice(0, 4).map((c) => categoryRow(c)));
  $('recent-card').hidden = !data.transactions.length;
  $('recent').replaceChildren(...data.transactions.slice(0, 5).map((x) => row(x, true)));
  $('review').hidden = !data.review.length;
  $('review-title').textContent = t('unread', { count: data.review.length });
  $('review-list').replaceChildren(...data.review.map((r) => el('li', {}, settings.hidden ? r.body.replace(/\d/g, '•') : r.body,
    el('button', { textContent: t('dismiss'), onclick: () => { store.dismiss(r.id); save(); } }))));
}

const isBalanceHidden = (x) => !!settings.hiddenBalances[x.source];

// One bar for each day of the month. Tapping a day shows its total above.
function drawDays(onPick) {
  const count = cal().daysIn(data.month);
  const totals = Array.from({ length: count }, (_, i) => sum(data.byDay[i + 1]));
  const max = Math.max(...totals, 1);
  const last = daysLeft() ? cal().dayOf(today()) : count;
  let picked = null;
  const bars = totals.map((v, i) => {
    const bar = el('i', { className: i >= last ? 'later' : v ? 'spent' : '' });
    bar.style.height = v ? `${Math.max(6, (v / max) * 100)}%` : '3px';
    bar.style.setProperty('--i', i);
    return bar;
  });
  const chart = el('div', { className: 'bars', role: 'img', ariaLabel: t('byDay') }, ...bars);
  chart.onclick = (e) => {
    const box = chart.getBoundingClientRect();
    const day = Math.max(1, Math.min(count, Math.ceil(((e.clientX - box.x) / box.width) * count)));
    picked = day === picked || day > last ? null : day;
    chart.classList.toggle('picking', picked !== null);
    bars.forEach((bar, i) => bar.classList.toggle('picked', i + 1 === picked));
    onPick(picked);
  };
  $('days').replaceChildren(chart, el('div', { className: 'ends' }, el('span', { textContent: '1' }), el('span', { textContent: count })));
}

// The month as a calendar. Tapping a date shows its total and payments below.
function drawCalendar() {
  const now = today();
  const totals = Array.from({ length: cal().daysIn(data.month) }, (_, i) => sum(data.byDay[i + 1]));
  const max = Math.max(...totals, 1);
  $('weekdays').replaceChildren(...shortWeekdays(settings.language).map((name) => el('span', { textContent: name })));
  const dates = totals.map((spent, i) => {
    const iso = cal().iso(data.month, i + 1);
    const button = el('button', {
      className: `${spent ? 'spent' : ''} ${iso === now ? 'today' : ''}`, disabled: iso > now,
      ariaLabel: `${withWeekday(iso)}: ${spent ? birr(spent) : t('nothing')}`,
      onclick: () => { pickedDate = iso; showPicked(); },
    }, el('b', { textContent: i + 1 }), el('small', { textContent: spent ? short(Math.round(spent / 100)) : '' }));
    button.dataset.date = iso;
    button.style.setProperty('--share', `${Math.round(12 + 33 * (spent / max))}%`);
    return button;
  });
  dates[0].style.gridColumnStart = new Date(`${dates[0].dataset.date}T00:00:00Z`).getUTCDay() + 1;
  $('dates').replaceChildren(...dates);
  // Another month starts with nothing picked, and this one with today.
  if (!pickedDate || cal().monthOf(pickedDate) !== data.month) pickedDate = cal().monthOf(now) === data.month ? now : null;
  showPicked();
}

function showPicked() {
  for (const b of $('dates').children) b.ariaPressed = String(b.dataset.date === pickedDate);
  const items = pickedDate ? data.transactions.filter((x) => x.at.slice(0, 10) === pickedDate) : [];
  const spent = items.reduce((a, x) => a + costOf(x), 0);
  $('picked').replaceChildren(...(pickedDate ? [
    el('span', { textContent: pickedDate === today() ? t('today') : withWeekday(pickedDate) }),
    el('b', { textContent: spent ? exactBirr(spent) : t('nothing') }),
  ] : [el('span', { textContent: t('pickDate') })]));
  $('picked-rows').replaceChildren(...items.map((x) => row(x, false)));
}

function categoryRow(c, max) {
  const share = Math.round((c.amount / data.totals.spent) * 100);
  const kids = [badge(ICON[c.name]), el('span', { textContent: t(c.name) }), el('span', { className: 'value', textContent: exact(c.amount) })];
  if (max) {
    const bar = el('i', { className: 'bar' });
    bar.style.width = `${(c.amount / max) * 100}%`;
    kids.push(bar);
  } else kids.push(el('span', { className: 'sub', textContent: share ? `${share}%` : '<1%' }));
  return el('button', { className: `cat c-${ICON[c.name]}`, onclick: () => { filter = { category: c.name }; $('search').value = ''; go('activity'); } }, ...kids);
}

function row(x, withDate) {
  const out = x.direction === 'out';
  const icon = x.ownTransfer ? 'move' : ICON[x.category];
  const status = t(x.ownTransfer ? 'ownTransfer' : x.excluded ? 'notCounted' : x.category);
  const when = [withDate && shortDate(x.at), !x.manual && x.at.slice(11, 16)].filter(Boolean).join(', ');
  return el('button', { className: `c-${icon} ${out ? '' : 'in'} ${x.excluded ? 'off' : ''}`, onclick: () => edit(x) },
    badge(icon),
    el('span', { className: 'name', textContent: x.note || nameOf(x) }),
    el('span', { className: 'amount', textContent: `${out ? '−' : '+'}${exact(x.amount + x.fee)}` }),
    el('small', { textContent: [when, t(x.source), status].filter(Boolean).join(' · ') }));
}

function drawActivity() {
  const options = [[t('all'), null], ...['telebirr', 'cbe', 'cash'].map((source) => [t(source), { source }]),
    ...data.byCategory.map((c) => [t(c.name === 'Cash' ? 'withdrawals' : c.name), { category: c.name }])];
  const same = (a, b) => a?.source === b?.source && a?.category === b?.category;
  if (!options.some(([, f]) => same(f, filter))) filter = null;
  $('chips').replaceChildren(...options.map(([label, f]) => el('button', {
    textContent: label, ariaPressed: String(same(f, filter)), onclick: () => { filter = f; render(); },
  })));
  const pressed = $('chips').querySelector('[aria-pressed=true]');
  $('chips').scrollLeft = pressed.offsetLeft - ($('chips').clientWidth - pressed.offsetWidth) / 2;

  const q = $('search').value.trim().toLowerCase();
  const plain = (c) => (c / 100).toLocaleString('en', { minimumFractionDigits: 2 });
  const list = data.transactions.filter((x) => (!filter?.source || x.source === filter.source) &&
    (!filter?.category || (x.category === filter.category && x.direction === 'out')) &&
    (!q || `${nameOf(x)} ${x.note} ${t(x.category)} ${x.ref ?? ''} ${plain(x.amount)} ${x.amount / 100}`.toLowerCase().includes(q)));
  $('no-rows').hidden = list.length > 0;
  $('rows').replaceChildren(...[...Map.groupBy(list, (x) => x.at.slice(0, 10))].flatMap(([day, items]) => {
    const spent = items.reduce((a, x) => a + costOf(x), 0);
    return [el('div', { className: 'day' }, el('span', { textContent: day === today() ? t('today') : withWeekday(day) }), el('span', { textContent: spent ? exactBirr(spent) : '' })),
      el('div', { className: 'card rows' }, ...items.map((x) => row(x, false)))];
  }));
}

// ---- Charts

function frame(id, label, max, H) {
  const pow = 10 ** Math.floor(Math.log10(max / 2));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => max / s <= 4) ?? 10 * pow;
  const top = Math.ceil(max / step) * step;
  const W = $(id).clientWidth, L = 42, B = 24, T = 16;
  const y = (v) => T + (H - B - T) * (1 - v / top);
  const root = svg('svg', { width: W, height: H, role: 'group', 'aria-label': label });
  for (let v = 0; v <= top + step / 2; v += step) {
    root.append(svg('line', { x1: L, x2: W, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis' }),
      svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, top >= 10000 && v ? (settings.hidden ? '••' : `${v / 1000}K`) : short(v)));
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
  const none = () => [el('p', { textContent: t('noSpending') })];
  const max = data.byCategory[0]?.amount;
  $('cats').replaceChildren(...(max ? data.byCategory.map((c) => categoryRow(c, max)) : none()));
  $('parties').replaceChildren(...(data.parties.length ? data.parties.slice(0, 6).map((p) => el('div', { className: 'row c-move' }, badge('people'),
    el('span', { className: 'name', textContent: nameOf({ party: p.name }) }), el('span', { className: 'amount', textContent: exact(p.amount) }),
    el('small', { textContent: t('payments', { count: p.count }) }))) : none()));
}

// Running total by day, this month against the one before.
function drawPace() {
  const { month: m, previous, budgets } = data;
  const run = (byDay, last) => {
    let total = 0;
    return Array.from({ length: last }, (_, i) => (total += sum(byDay[i + 1])) / 100);
  };
  const now = run(data.byDay, daysLeft() ? cal().dayOf(today()) : cal().daysIn(m));
  const then = previous.exists ? run(previous.byDay, cal().daysIn(previous.month)) : [];
  const limit = budgets.total ? budgets.total / 100 : 0;
  const count = Math.max(cal().daysIn(m), then.length);
  const f = frame('pace', t('pace'), Math.max(now.at(-1), then.at(-1) ?? 0, limit, 100), 210);
  const x = (d) => f.L + 6 + ((f.W - f.L - 12) * (d - 1)) / (count - 1);
  const path = (list) => list.map((v, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)},${f.y(v).toFixed(1)}`).join('');
  for (const d of [1, 10, 20, 30].filter((n) => n <= count)) f.root.append(svg('text', { x: x(d), y: f.H - 5, 'text-anchor': 'middle' }, String(d)));
  if (then.length) f.root.append(svg('path', { class: 'then', d: path(then) }));
  if (limit) f.root.append(svg('line', { class: 'limit', x1: f.L, x2: f.W, y1: f.y(limit), y2: f.y(limit) }));
  f.root.append(svg('path', { class: 'area', d: `${path(now)}L${x(now.length)},${f.y(0)}L${x(1)},${f.y(0)}Z` }),
    svg('path', { class: 'now', pathLength: 100, d: path(now) }));
  const cross = svg('line', { class: 'axis', y1: f.T, y2: f.H - f.B, visibility: 'hidden' });
  const hit = svg('rect', { class: 'hit', x: f.L, y: 0, width: f.W - f.L, height: f.H });
  f.root.append(cross, svg('circle', { class: 'dot', r: 5.5, cx: x(now.length), cy: f.y(now.at(-1)) }), hit);
  const scrub = (e) => {
    const box = f.root.getBoundingClientRect();
    const d = Math.max(1, Math.min(count, Math.round(((e.clientX - box.x - f.L - 6) / (f.W - f.L - 12)) * (count - 1)) + 1));
    cross.setAttribute('x1', x(d)); cross.setAttribute('x2', x(d)); cross.setAttribute('visibility', 'visible');
    const lines = [t('day', { day: d })];
    if (now[d - 1] !== undefined) lines.push(`${nameOfMonth(m)}: ${birr(now[d - 1] * 100)}`);
    if (then[d - 1] !== undefined) lines.push(`${nameOfMonth(previous.month)}: ${birr(then[d - 1] * 100)}`);
    showTip(lines.join('\n'), box.x + x(d), box.y + f.T);
  };
  hit.addEventListener('pointerdown', scrub);
  hit.addEventListener('pointermove', scrub);
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); $('tip').hidden = true; });
  const key = (cls, text) => el('span', {}, el('i', { className: cls }), text);
  $('pace-legend').replaceChildren(key('now', `${nameOfMonth(m)}, ${birr(data.totals.spent)}`),
    ...(then.length ? [key('', `${nameOfMonth(previous.month)}, ${birr(then.at(-1) * 100)}`)] : []),
    ...(limit ? [el('span', { textContent: t('dashed') })] : []));
}

function drawMonths() {
  const f = frame('months', t('eachMonth'), Math.max(...data.trend.map((m) => m.spent), 10000) / 100, 190);
  const slot = (f.W - f.L) / Math.max(data.trend.length, 4), w = 24;
  data.trend.forEach((m, i) => {
    const x = f.L + i * slot + (slot - w) / 2, y0 = f.y(0), y1 = f.y(m.spent / 100), r = Math.min(6, y0 - y1);
    const current = m.month === data.month;
    const g = svg('g', { tabindex: 0, role: 'button', class: current ? '' : 'dim', style: `--i:${i}`, 'aria-label': `${nameOfMonth(m.month)}: ${birr(m.spent)}` },
      svg('rect', { class: 'hit', x: f.L + i * slot + 1, y: 0, width: slot - 2, height: f.H, rx: 6 }),
      svg('path', { class: 'bar', d: `M${x},${y0}V${y1 + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${y0}Z` }),
      svg('text', { x: x + w / 2, y: f.H - 5, 'text-anchor': 'middle', class: current ? 'strong' : '' }, nameOfMonth(m.month).slice(0, 3)),
      svg('text', { x: x + w / 2, y: y1 - 6, 'text-anchor': 'middle', class: current ? 'strong' : '' }, short(Math.round(m.spent / 100))));
    g.onclick = () => { month = m.month; render(true); };
    g.onkeydown = (e) => { if (e.key === 'Enter') g.onclick(); };
    f.root.append(g);
  });
}

// ---- Budget

// A half circle of stitches that fill from the left as the budget is used.
function gauge(spent, limit) {
  const root = svg('svg', { viewBox: '-170 -165 340 170', 'aria-hidden': 'true' });
  const COLUMNS = 31, on = Math.round(Math.min(1, spent / limit) * COLUMNS);
  const point = (r, a) => `${(-r * Math.cos(a)).toFixed(1)},${(-r * Math.sin(a)).toFixed(1)}`;
  const step = Math.PI / (COLUMNS - 1);
  for (let i = 0; i < COLUMNS; i++) {
    let d = '';
    for (const r of [122, 135, 148]) d += `M${point(r, i * step)}L${point(r + 6, (i + 0.46) * step)}L${point(r + 12, i * step)}L${point(r + 6, (i - 0.46) * step)}Z`;
    root.append(svg('path', { d, class: i < on ? 'on' : '', style: `--i:${i}` }));
  }
  return el('div', { className: `gauge ${spent > limit ? 'over' : ''}` }, root, el('div', {},
    el('span', { textContent: t('spent') }), el('b', { textContent: round(spent) }), el('span', { textContent: t('ofLimit', { spent: '', limit: birr(limit) }).trim() })));
}

function drawBudget() {
  const { budgets, totals } = data;
  const spentOn = Object.fromEntries(data.byCategory.map((c) => [c.name, c.amount]));
  $('budget-total').replaceChildren(el('h2', { textContent: t('monthlyBudget') }), ...(budgets.total ? [
    gauge(totals.spent, budgets.total),
    el('p', { textContent: budgetText() }),
    el('button', { textContent: t('changeBudget'), onclick: () => editLimit('total') }),
  ] : [
    el('p', { textContent: t('budgetHint') }),
    el('button', { className: 'primary', textContent: t('setBudget'), onclick: () => editLimit('total') }),
  ]));
  const order = [...SPENDING].sort((a, b) => !!budgets[b] - !!budgets[a] || (spentOn[b] ?? 0) - (spentOn[a] ?? 0));
  $('budget-cats').replaceChildren(...order.map((c) => {
    const spent = spentOn[c] ?? 0, limit = budgets[c];
    const kids = [badge(ICON[c]), el('span', { textContent: t(c) }),
      el('span', { className: 'value', textContent: limit ? t('ofLimit', { spent: round(spent), limit: round(limit) }) : round(spent) })];
    if (limit) {
      const bar = el('i');
      bar.style.width = `${Math.min(100, (spent / limit) * 100)}%`;
      kids.push(el('div', { className: 'track' }, bar), el('span', {
        className: `sub ${spent > limit ? 'over' : ''}`, textContent: t(spent > limit ? 'over' : 'left', { amount: birr(Math.abs(limit - spent)) }),
      }));
    } else kids.push(el('span', { className: 'sub', textContent: t('noLimit') }));
    return el('button', { className: `cat c-${ICON[c]}`, onclick: () => editLimit(c) }, ...kids);
  }));
}

function editLimit(name) {
  limiting = name;
  const { previous, budgets } = data;
  const last = Object.values(previous.byDay).reduce((a, amounts) => a + sum(amounts), 0);
  $('limit-title').textContent = name === 'total' ? t('monthlyBudget') : t('limitFor', { category: t(name) });
  $('limit-hint').textContent = name === 'total' && last ? t('youSpent', { amount: birr(last), month: nameOfMonth(previous.month) }) : t('repeats');
  $('l-amount').value = budgets[name] ? String(budgets[name] / 100) : '';
  $('l-remove').textContent = t(budgets[name] ? 'remove' : 'cancel');
  $('l-error').hidden = true;
  $('limit').showModal();
}
$('l-save').onclick = () => {
  const amount = cents($('l-amount').value);
  if (!amount) { $('l-error').textContent = t('badLimit'); $('l-error').hidden = false; return; }
  store.setBudget(limiting, amount);
  $('limit').close();
  phone.saveState(store.serialize());
  render(true);
};
$('l-remove').onclick = () => { store.setBudget(limiting, 0); $('limit').close(); save(); };

// ---- Editing a transaction

const categoryOptions = (current) => SPENDING.map((c) => el('option', { value: c, textContent: t(c), selected: c === current }));

function edit(x) {
  editing = x;
  const out = x.direction === 'out';
  $('edit-title').textContent = nameOf(x);
  $('edit-info').textContent = `${exactBirr(x.amount)}${x.fee ? ` ${t('plusFees', { amount: exact(x.fee) })}` : ''}, ${fullDate(x.at)}`;
  $('category-field').hidden = !out;
  $('category').replaceChildren(...categoryOptions(x.category));
  $('party-field').hidden = !out || !x.party;
  $('apply').checked = false;
  $('apply-text').textContent = t('applyTo', { name: nameOf(x) });
  $('note').value = x.note;
  $('counted').checked = !x.excluded;
  $('edit-original').hidden = x.manual || settings.hidden; // the message shows amounts
  $('edit-original').open = false;
  $('edit-body').textContent = isBalanceHidden(x) ? x.body.replace(/(balance\s*(?:is|:)?\s*(?:ETB|Birr)\s*)[\d,.]*\d/gi, '$1••••') : x.body;
  $('delete').hidden = !x.manual;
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
$('delete').onclick = () => { store.remove(editing.id); $('edit').close(); save(); toast(t('deleted')); };

// ---- Adding cash

function setManual(isIn) {
  manualIn = isIn;
  $('m-out').ariaPressed = String(!isIn);
  $('m-in').ariaPressed = String(isIn);
  $('m-category-field').hidden = isIn;
  $('m-party-label').textContent = t(isIn ? 'whoFrom' : 'whatFor');
}
$('m-out').onclick = () => setManual(false);
$('m-in').onclick = () => setManual(true);
// The phone's date picker is Gregorian, so say which Ethiopian day was picked.
$('m-date').oninput = () => {
  const day = $('m-date').value;
  $('m-date-note').textContent = settings.calendar === 'ethiopian' && day ? `(${fullDate(day)})` : '';
};
$('add').onclick = () => {
  setManual(false);
  $('m-amount').value = $('m-party').value = '';
  $('m-category').replaceChildren(...categoryOptions('Food & drink'));
  $('m-date').value = $('m-date').max = today();
  $('m-date').oninput();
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
    $('m-error').textContent = t(amount ? 'badDate' : 'badAmount');
    $('m-error').hidden = false;
    return;
  }
  $('manual').close();
  month = cal().monthOf(day);
  pickedDate = day;
  phone.saveState(store.serialize());
  render(true);
  toast(t('added'));
};

// ---- Everything else

for (const b of all('[data-go]')) b.onclick = () => { filter = null; $('search').value = ''; go(b.dataset.go); };
for (const b of all('[data-close]')) b.onclick = () => b.closest('dialog').close();
for (const d of all('dialog')) d.onclick = (e) => { if (e.target === d && e.clientY < d.getBoundingClientRect().top) d.close(); };
$('allow').onclick = () => phone.requestPermission();
$('settings').onclick = () => phone.openSettings();
$('hide').onclick = () => { settings.hidden = !settings.hidden; save(); };
$('open-more').onclick = () => $('more').showModal();
$('export').onclick = () => { $('more').close(); phone.exportFile(`expenses-${today()}.csv`, store.csv()); };
$('prev').onclick = () => { month = cal().shift(data.month, -1); render(true); };
$('next').onclick = () => { month = cal().shift(data.month, 1); render(true); };
$('search').oninput = () => render();
addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true });
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width && data) { width = innerWidth; render(); } });

fillWords();
refresh();
if (location.hash === '#settings' && !$('app').hidden) $('more').showModal();
