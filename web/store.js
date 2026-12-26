// Holds the messages plus the user's edits. Everything derived is recomputed from
// the original text, so parser improvements also apply to older messages.
import { CATEGORIES, parseMessage } from './parser.js';

const PAIR_WINDOW_MS = 10 * 60e3;
const ms = (iso) => Date.parse(iso + 'Z');

export class Store {
  constructor(saved) {
    const state = saved ? JSON.parse(saved) : {};
    this.rules = state.rules ?? {};
    this.items = new Map();
    this.refs = new Set();
    for (const m of state.messages ?? []) this.#insert(m);
    this.#pairOwnTransfers();
  }

  serialize() {
    const messages = [...this.items.values()].map(({ parsed, pair, ...message }) => message);
    return JSON.stringify({ version: 1, rules: this.rules, messages });
  }

  #insert(message) {
    const parsed = parseMessage(message.body, message);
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

  #transactions() { return [...this.items.values()].filter((m) => m.parsed.status === 'tx'); }

  // Moving money between Telebirr and CBE is not spending: match a debit on one
  // side with an equal credit on the other within ten minutes.
  #pairOwnTransfers() {
    const all = this.#transactions().sort((a, b) => ms(a.parsed.at) - ms(b.parsed.at));
    for (const m of all) m.pair = null;
    const credits = all.filter((m) => m.parsed.direction === 'in');
    for (const debit of all.filter((m) => m.parsed.direction === 'out')) {
      const gap = (c) => Math.abs(ms(c.parsed.at) - ms(debit.parsed.at));
      const match = credits
        .filter((c) => !c.pair && c.source !== debit.source && c.parsed.amount === debit.parsed.amount && gap(c) <= PAIR_WINDOW_MS)
        .sort((a, b) => gap(a) - gap(b))[0];
      if (match) { match.pair = debit.id; debit.pair = match.id; }
    }
  }

  month(month) {
    const all = this.#transactions();
    const months = [...new Set(all.map((m) => m.parsed.at.slice(0, 7)))].sort().reverse();
    month ??= months[0] ?? null;
    const transactions = all.filter((m) => m.parsed.at.startsWith(month)).map((m) => ({
      ...m.parsed,
      id: m.id,
      body: m.body,
      note: m.note ?? '',
      category: m.category ?? (m.parsed.direction === 'out' ? this.rules[m.parsed.party] : undefined) ?? m.parsed.category,
      ownTransfer: !!m.pair,
      excluded: m.excluded ?? !!m.pair,
    })).sort((a, b) => (a.at < b.at ? 1 : -1));

    const totals = { spent: 0, received: 0, fees: 0 };
    const byCategory = {};
    const byDay = {};
    for (const t of transactions) {
      if (t.direction === 'in') { if (!t.excluded) totals.received += t.amount; continue; }
      // The fee for moving your own money is still spent.
      const cost = !t.excluded ? t.amount + t.fee : t.ownTransfer ? t.fee : 0;
      if (!cost) continue;
      const category = t.excluded ? 'Other' : t.category;
      const day = t.at.slice(0, 10);
      totals.spent += cost;
      totals.fees += t.fee;
      byCategory[category] = (byCategory[category] ?? 0) + cost;
      byDay[day] = (byDay[day] ?? 0) + cost;
    }
    return {
      month, months, transactions, totals, byDay,
      byCategory: Object.entries(byCategory).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
      review: [...this.items.values()].filter((m) => m.parsed.status === 'review' && !m.dismissed)
        .map(({ id, body, received }) => ({ id, body, received })).sort((a, b) => (a.received < b.received ? 1 : -1)),
    };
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
