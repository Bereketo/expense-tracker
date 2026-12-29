// Holds the messages plus the user's edits. Everything derived is recomputed from
// the original text, so parser improvements also apply to older messages.
import { CALENDARS } from './calendar.js';
import { CATEGORIES, parseMessage } from './parser.js';

const SOURCES = { telebirr: 'Telebirr', cbe: 'CBE', cash: 'Cash' };
const PAIR_WINDOW_MS = 10 * 60e3;
const ms = (iso) => Date.parse(iso + 'Z');

// What a payment took out of your money, fees included.
// The fee for moving your own money is still spent.
export const costOf = (t) => (t.direction === 'in' ? 0 : !t.excluded ? t.amount + t.fee : t.ownTransfer ? t.fee : 0);

function summarize(transactions, cal) {
  const totals = { spent: 0, received: 0, fees: 0 };
  const byCategory = {};
  const byDay = {}; // day of the month: { category: cents }
  for (const t of transactions) {
    if (t.direction === 'in') { if (!t.excluded) totals.received += t.amount; continue; }
    const cost = costOf(t);
    if (!cost) continue;
    const category = t.excluded ? 'Other' : t.category;
    const day = (byDay[cal.dayOf(t.at)] ??= {});
    totals.spent += cost;
    totals.fees += t.fee;
    byCategory[category] = (byCategory[category] ?? 0) + cost;
    day[category] = (day[category] ?? 0) + cost;
  }
  return {
    totals, byDay,
    byCategory: Object.entries(byCategory).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
  };
}

export const sum = (amounts) => Object.values(amounts ?? {}).reduce((a, v) => a + v, 0);

export class Store {
  constructor(saved) {
    const state = saved ? JSON.parse(saved) : {};
    this.rules = state.rules ?? {}; // category for every payment to a name
    this.budgets = state.budgets ?? {}; // cents per month, by category or 'total'
    this.settings = state.settings ?? {};
    this.items = new Map();
    this.refs = new Set();
    for (const m of state.messages ?? []) this.#insert(m);
    this.#pairOwnTransfers();
  }

  serialize() {
    const messages = [...this.items.values()].map(({ parsed, pair, ...message }) => message);
    return JSON.stringify({ version: 3, rules: this.rules, budgets: this.budgets, settings: this.settings, messages });
  }

  #insert(message) {
    const parsed = message.manual
      ? { status: 'tx', source: 'cash', fee: 0, balance: null, ref: null, account: null, ...message.manual }
      : parseMessage(message.body, message);
    if (parsed.status === 'ignored') return false;
    // The balance or reference makes a body unique; otherwise the time has to.
    const unique = parsed.ref || parsed.balance != null ? '' : message.received;
    const id = message.id ?? [message.source, message.body.replace(/\s+/g, ' ').trim(), unique].join('|');
    const ref = parsed.status === 'tx' && parsed.ref && [parsed.source, parsed.ref, parsed.direction, parsed.amount].join('|');
    if (this.items.has(id) || (ref && this.refs.has(ref))) return false;
    if (ref) this.refs.add(ref);
    this.items.set(id, { ...message, id, parsed, pair: null });
    return true;
  }

  // Returns how many messages were new.
  add(messages) {
    const added = messages.filter((m) => this.#insert(m)).length;
    if (added) this.#pairOwnTransfers();
    return added;
  }

  // Something not paid by phone, typed in by the user. Returns its id, or null.
  addManual({ direction, amount, party, category, date }) {
    const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(ms(`${date}T12:00:00`));
    if (!real || !Number.isSafeInteger(amount) || amount <= 0 || !CATEGORIES.includes(category)) return null;
    let n = 1;
    while (this.items.has(`cash|${n}`)) n++;
    const id = `cash|${n}`;
    const at = `${date}T12:00:00`;
    this.#insert({
      id, source: 'cash', body: '', received: at,
      manual: { direction: direction === 'in' ? 'in' : 'out', amount, party: party.trim().slice(0, 80) || null, at, category },
    });
    return id;
  }

  // A deleted message would come straight back on the next read, so only cash can go.
  remove(id) { if (this.items.get(id)?.manual) this.items.delete(id); }

  setBudget(name, amount) {
    if (name !== 'total' && !CATEGORIES.includes(name)) return;
    if (Number.isSafeInteger(amount) && amount > 0) this.budgets[name] = amount;
    else delete this.budgets[name];
  }

  #transactions() { return [...this.items.values()].filter((m) => m.parsed.status === 'tx'); }

  // Moving money between your own accounts is not spending: match a debit on one
  // with an equal credit on another within ten minutes.
  #pairOwnTransfers() {
    const all = this.#transactions().filter((m) => !m.manual).sort((a, b) => ms(a.parsed.at) - ms(b.parsed.at));
    for (const m of all) m.pair = null;
    const credits = all.filter((m) => m.parsed.direction === 'in');
    for (const debit of all.filter((m) => m.parsed.direction === 'out')) {
      const gap = (c) => Math.abs(ms(c.parsed.at) - ms(debit.parsed.at));
      const elsewhere = (c) => c.source !== debit.source ||
        (c.parsed.account && debit.parsed.account && c.parsed.account !== debit.parsed.account);
      const match = credits
        .filter((c) => !c.pair && elsewhere(c) && c.parsed.amount === debit.parsed.amount && gap(c) <= PAIR_WINDOW_MS)
        .sort((a, b) => gap(a) - gap(b))[0];
      if (match) { match.pair = debit.id; debit.pair = match.id; }
    }
  }

  // All transactions with the user's edits applied, newest first.
  #views() {
    return this.#transactions().map((m) => ({
      ...m.parsed,
      id: m.id,
      body: m.body,
      received: m.received,
      manual: !!m.manual,
      note: m.note ?? '',
      category: m.category ?? (m.parsed.direction === 'out' ? this.rules[m.parsed.party] : undefined) ?? m.parsed.category,
      ownTransfer: !!m.pair,
      excluded: m.excluded ?? !!m.pair,
    })).reverse().sort((a, b) => b.at.localeCompare(a.at));
  }

  // `today` (YYYY-MM-DD) lets a month in progress be compared over the same days.
  month(month, today = '', cal = CALENDARS.gregorian) {
    const all = this.#views();
    const months = [...new Set(all.map((t) => cal.monthOf(t.at)))].sort().reverse();
    month ??= months[0] ?? null;
    const inMonth = (m) => (m ? all.filter((t) => cal.monthOf(t.at) === m) : []);
    const transactions = inMonth(month);

    const previousMonth = month && cal.before(month);
    const previous = summarize(inMonth(previousMonth), cal);
    const lastDay = month && today && cal.monthOf(today) === month ? cal.dayOf(today) : 31;

    // One balance for Telebirr and one for CBE, from whichever message arrived last.
    const balances = new Map();
    for (const { source, balance, received } of all) {
      const known = balances.get(source);
      if (balance != null && (!known || received > known.at)) balances.set(source, { source, balance, at: received });
    }

    const parties = new Map();
    for (const t of transactions) {
      if (t.direction !== 'out' || t.excluded || !t.party) continue;
      const p = parties.get(t.party) ?? { name: t.party, amount: 0, count: 0 };
      p.amount += t.amount + t.fee;
      p.count++;
      parties.set(t.party, p);
    }

    const trend = [];
    for (let i = 5; month && i >= 0; i--) {
      const m = cal.shift(month, -i);
      if (m >= months.at(-1)) trend.push({ month: m, spent: summarize(inMonth(m), cal).totals.spent });
    }

    return {
      month, months, transactions, trend,
      ...summarize(transactions, cal),
      budgets: { ...this.budgets },
      previous: {
        month: previousMonth,
        exists: months.includes(previousMonth),
        byDay: previous.byDay,
        toDate: Object.entries(previous.byDay).reduce((a, [day, v]) => a + (day <= lastDay ? sum(v) : 0), 0),
      },
      balances: [...balances.values()].sort((a, b) => b.source.localeCompare(a.source)),
      parties: [...parties.values()].sort((a, b) => b.amount - a.amount),
      review: [...this.items.values()].filter((m) => m.parsed.status === 'review' && !m.dismissed)
        .map(({ id, body, received }) => ({ id, body, received })).sort((a, b) => b.received.localeCompare(a.received)),
    };
  }

  // Everything, oldest first, for a spreadsheet.
  csv() {
    const cell = (value) => {
      let s = String(value ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a spreadsheet would run these as formulas
      return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const head = ['Date', 'Time', 'Method', 'Direction', 'Amount (ETB)', 'Fees (ETB)', 'Name', 'Category', 'Note', 'Reference', 'Counted'];
    const rows = this.#views().reverse().map((t) => [
      t.at.slice(0, 10), t.at.slice(11, 16), SOURCES[t.source], t.direction === 'out' ? 'Out' : 'In',
      (t.amount / 100).toFixed(2), (t.fee / 100).toFixed(2), t.party, t.category, t.note, t.ref, t.excluded ? 'No' : 'Yes']);
    return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  update(id, { category, note, excluded, applyToParty }) {
    const m = this.items.get(id);
    if (!m) return;
    if (note !== undefined) m.note = note.trim().slice(0, 200) || undefined;
    if (excluded !== undefined) m.excluded = excluded;
    if (category === undefined || !CATEGORIES.includes(category)) return;
    if (applyToParty && m.parsed.party) {
      this.rules[m.parsed.party] = category;
      for (const o of this.items.values()) {
        if (o.parsed.party === m.parsed.party && o.parsed.direction === 'out') delete o.category;
      }
    } else m.category = category;
  }

  dismiss(id) { const m = this.items.get(id); if (m) m.dismissed = true; }
}
