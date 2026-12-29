import test from 'node:test';
import assert from 'node:assert/strict';
import { CALENDARS } from '../web/calendar.js';
import { TEXT } from '../web/text.js';
import { CATEGORIES, parseMessage } from '../web/parser.js';
import { costOf, Store } from '../web/store.js';
import { CBE, TELEBIRR } from './fixtures.js';

const parse = (body, source, received = '2026-12-13T08:01:00') => {
  const { status, source: s, ...rest } = parseMessage(body, { source, received });
  assert.equal(status, 'tx');
  return rest;
};

test('telebirr messages', () => {
  // Dates more than three days from arrival are distrusted, so pass matching ones.
  assert.deepEqual(parse(TELEBIRR.transfer, 'telebirr', '2026-12-10T14:20:15'), { direction: 'out', amount: 125000, fee: 200, party: 'Sara Example', at: '2026-12-10T14:20:11', balance: 552310, ref: 'CLA0000001', account: null, category: 'People' });
  assert.deepEqual(parse(TELEBIRR.merchant, 'telebirr'), { direction: 'out', amount: 32050, fee: 0, party: 'Example Coffee', at: '2026-12-11T09:05:00', balance: 520260, ref: 'CLB0000002', account: null, category: 'Food & drink' });
  assert.deepEqual(parse(TELEBIRR.airtime, 'telebirr'), { direction: 'out', amount: 5000, fee: 0, party: 'Airtime', at: '2026-12-12T18:00:00', balance: 515260, ref: 'CLC0000003', account: null, category: 'Airtime & internet' });
  assert.deepEqual(parse(TELEBIRR.received, 'telebirr'), { direction: 'in', amount: 200000, fee: 0, party: 'Commercial Bank of Ethiopia', at: '2026-12-13T08:02:00', balance: 715260, ref: 'CLD0000004', account: null, category: 'Income' });
});

test('cbe messages', () => {
  const at = '2026-12-13T08:01:00';
  assert.deepEqual(parse(CBE.debit, 'cbe'), { direction: 'out', amount: 200000, fee: 1200, party: null, at, balance: 63400, ref: null, account: '0000', category: 'Other' });
  assert.deepEqual(parse(CBE.credit, 'cbe'), { direction: 'in', amount: 3000000, fee: 0, party: null, at, balance: 3264600, ref: 'FT00000000CC', account: '0000', category: 'Income' });
  assert.deepEqual(parse(CBE.transfer, 'cbe'), { direction: 'out', amount: 100000, fee: 58, party: 'Kebede Example', at: '2026-12-14T10:11:12', balance: 2000000, ref: 'FT00000000AA00000000', account: '0000', category: 'People' });
});

test('unknown wording goes to review; codes and failures are ignored', () => {
  const status = (b) => parseMessage(b, { source: 'telebirr', received: '2026-12-01T00:00:00' }).status;
  assert.equal(status('something new, ETB 40.00'), 'review');
  assert.equal(status('ETB 40.00 was reversed, you received ETB 40.00'), 'review');
  assert.equal(status('Your verification code is 123456'), 'ignored');
  assert.equal(status('Your payment of ETB 10.00 failed'), 'ignored');
});

const inbox = [
  { source: 'telebirr', body: TELEBIRR.transfer, received: '2026-12-10T14:20:15' },
  { source: 'telebirr', body: TELEBIRR.merchant, received: '2026-12-11T09:05:02' },
  { source: 'telebirr', body: TELEBIRR.airtime, received: '2026-12-12T18:00:02' },
  { source: 'telebirr', body: TELEBIRR.received, received: '2026-12-13T08:02:02' },
  { source: 'cbe', body: CBE.debit, received: '2026-12-13T08:01:00' },
  { source: 'cbe', body: CBE.credit, received: '2026-12-01T12:30:11' },
];

test('store: totals, own transfers, duplicates, saved edits', () => {
  const s = new Store('');
  assert.equal(s.add(inbox), 6);
  assert.equal(s.add(inbox), 0);
  let d = s.month();
  // 1252.00 + 320.50 + 50.00 + the 12.00 fee for moving 2000 from CBE to Telebirr
  assert.deepEqual(d.totals, { spent: 163450, received: 3000000, fees: 1400 });
  assert.equal(d.transactions.filter((t) => t.ownTransfer).length, 2);
  assert.equal(d.byCategory.reduce((a, c) => a + c.amount, 0), d.totals.spent);

  const sara = d.transactions.find((t) => t.party === 'Sara Example');
  const coffee = d.transactions.find((t) => t.party === 'Example Coffee');
  s.update(sara.id, { category: 'Bills & utilities', applyToParty: true, note: ' Rent ' });
  s.update(coffee.id, { excluded: true });
  const again = new Store(s.serialize());
  assert.equal(again.add(inbox), 0);
  d = again.month('2026-12');
  assert.equal(d.totals.spent, 131400);
  const saved = d.transactions.find((t) => t.id === sara.id);
  assert.deepEqual([saved.category, saved.note], ['Bills & utilities', 'Rent']);
});

test('store: unreadable messages can be dismissed', () => {
  const s = new Store('');
  s.add([{ source: 'cbe', body: 'new wording ETB 5.00', received: '2026-12-01T00:00:00' }]);
  const [r] = s.month().review;
  s.dismiss(r.id);
  assert.equal(new Store(s.serialize()).month().review.length, 0);
});

test('store: balances, comparison, budgets and trend', () => {
  const s = new Store('');
  s.add(inbox);
  const nov = (day, amount, n) => ({ source: 'telebirr', received: `2026-11-${day}T10:00:00`, body: `You have paid ETB ${amount} for goods purchased from 500000 - Example Shop. Your transaction number is NOV000000${n}.` });
  s.add([nov('05', '1,000.00', 1), nov('25', '700.00', 2)]);
  s.setBudget('total', 500000);
  s.setBudget('Shopping', 100000);
  s.setBudget('Nope', 100);
  const d = s.month('2026-12', '2026-12-13');
  assert.deepEqual(d.balances.map((a) => [a.source, a.balance]), [['telebirr', 715260], ['cbe', 63400]]);
  assert.equal(d.previous.toDate, 100000, 'only compares the same days');
  assert.equal(s.month('2026-12', '2027-01-02').previous.toDate, 170000, 'finished months compare in full');
  assert.deepEqual(d.budgets, { total: 500000, Shopping: 100000 });
  assert.deepEqual(d.trend.map((t) => [t.month, t.spent]), [['2026-11', 170000], ['2026-12', 163450]]);
  assert.deepEqual(d.parties[0], { name: 'Sara Example', amount: 125200, count: 1 });
  s.setBudget('Shopping', 0);
  assert.deepEqual(new Store(s.serialize()).month().budgets, { total: 500000 });
});

test('store: cash entries can be added and deleted, and survive saving', () => {
  const s = new Store('');
  const entry = { direction: 'out', amount: 4500, party: ' Lunch ', category: 'Food & drink', date: '2026-12-03' };
  const id = s.addManual(entry);
  assert.equal(s.addManual({ ...entry, amount: 0 }), null);
  assert.equal(s.addManual({ ...entry, date: 'bad' }), null);
  assert.equal(s.addManual({ ...entry, date: '2026-13-41' }), null);
  assert.notEqual(s.addManual(entry), id, 'two identical purchases are both kept');
  const again = new Store(s.serialize());
  const t = again.month().transactions.find((x) => x.id === id);
  assert.deepEqual([t.source, t.amount, t.party, t.category, t.manual], ['cash', 4500, 'Lunch', 'Food & drink', true]);
  again.remove(id);
  assert.equal(again.month().transactions.length, 1);
});

test('store: only cash entries can be deleted', () => {
  const s = new Store('');
  s.add(inbox);
  s.remove(s.month().transactions[0].id);
  assert.equal(s.month().transactions.length, 6);
});

test('store: transfers between two accounts at the same bank are not spending', () => {
  const s = new Store('');
  s.add([
    { source: 'cbe', body: CBE.debit, received: '2026-12-13T08:01:00' },
    { source: 'cbe', body: CBE.credit.replace('********0000', '********1111').replace('30000.00', '2000.00'), received: '2026-12-13T08:01:30' },
  ]);
  assert.deepEqual(s.month().totals, { spent: 1200, received: 0, fees: 1200 });
});

test('csv: quotes text and defuses formulas', () => {
  const s = new Store('');
  s.addManual({ direction: 'out', amount: 123456, party: '=1+1, "x"', category: 'Other', date: '2026-12-03' });
  const [head, row] = s.csv().trim().split('\r\n');
  assert.match(head, /^Date,Time,/);
  assert.equal(row, `2026-12-03,12:00,Cash,Out,1234.56,0.00,"'=1+1, ""x""",Other,,,Yes`);
});

test('store: reads data saved by the first version', () => {
  const old = JSON.stringify({ version: 1, rules: { 'Sara Example': 'Transport' }, messages: [{ ...inbox[0], id: 'a', note: 'Trip' }] });
  const [t] = new Store(old).month().transactions;
  assert.deepEqual([t.category, t.note], ['Transport', 'Trip']);
});

test('ethiopian calendar agrees with the platform for ten years', () => {
  const cal = CALENDARS.ethiopian;
  const f = new Intl.DateTimeFormat('en-u-ca-ethiopic', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
  for (let t = Date.UTC(2020, 0, 1); t < Date.UTC(2030, 0, 1); t += 864e5) {
    const iso = new Date(t).toISOString().slice(0, 10);
    const want = Object.fromEntries(f.formatToParts(t).map((p) => [p.type, parseInt(p.value, 10)]));
    const got = cal.parts(iso);
    assert.deepEqual([got.year, got.month, got.day], [want.year, want.month, want.day], iso);
    assert.equal(cal.iso(cal.monthOf(iso), got.day), iso);
  }
  assert.deepEqual(cal.parts('2026-12-26'), { year: 2019, month: 4, day: 17 });
  assert.deepEqual([cal.daysIn('2015-13'), cal.daysIn('2016-13'), cal.daysIn('2016-12')], [6, 5, 30]);
  assert.deepEqual([cal.shift('2019-01', -1), cal.shift('2018-13', 1), cal.before('2019-01'), cal.before('2018-13')], ['2018-13', '2019-01', '2018-12', null]);
  assert.equal(CALENDARS.gregorian.shift('2026-01', -1), '2025-12');
});

test('store: groups by ethiopian month', () => {
  const s = new Store('');
  const add = (date) => s.addManual({ direction: 'out', amount: 1000, party: 'x', category: 'Other', date });
  ['2026-12-09', '2026-12-10', '2026-12-26'].forEach(add); // 30 Hidar, 1 and 17 Tahsas
  const d = s.month('2019-04', '2026-12-26', CALENDARS.ethiopian);
  assert.deepEqual(d.months, ['2019-04', '2019-03']);
  assert.deepEqual(d.byDay, { 1: { Other: 1000 }, 17: { Other: 1000 } });
  assert.equal(d.previous.toDate, 0, '30 Hidar is after the 17th');
  assert.deepEqual(d.trend.map((t) => t.spent), [1000, 2000]);
});

test('languages have the same texts, and the same blanks to fill', () => {
  const blanks = (s) => (s.match(/\{\w+\}/g) ?? []).sort();
  assert.deepEqual(Object.keys(TEXT.am).sort(), Object.keys(TEXT.en).sort());
  for (const k of Object.keys(TEXT.en)) assert.deepEqual(blanks(TEXT.am[k]), blanks(TEXT.en[k]), k);
  for (const c of CATEGORIES) assert.ok(TEXT.am[c], c);
});

test('store: one balance per source, from the last message to arrive', () => {
  const s = new Store('');
  s.add([
    { source: 'cbe', body: CBE.credit, received: '2026-12-01T12:30:11' },
    { source: 'cbe', body: CBE.debit.replace('********0000', '********1111'), received: '2026-12-13T08:01:00' },
    { source: 'cbe', body: 'You have received ETB 10.00. Your current balance is ETB 5.00.', received: '2026-12-12T08:00:00' },
    { source: 'telebirr', body: TELEBIRR.merchant, received: '2026-12-11T09:05:02' },
    { source: 'telebirr', body: TELEBIRR.transfer, received: '2026-12-10T14:20:15' },
  ]);
  assert.deepEqual(s.month('2026-11').balances, [
    { source: 'telebirr', balance: 520260, at: '2026-12-11T09:05:02' },
    { source: 'cbe', balance: 63400, at: '2026-12-13T08:01:00' },
  ]);
});

test("cbe: another person's account is not taken for the user's own", () => {
  const body = 'You have transferred ETB 100.00 to account 1********9999 from your account 1********0000. Your Current Balance is ETB 5.00.';
  assert.equal(parseMessage(body, { source: 'cbe', received: '2026-12-13T08:01:00' }).account, '0000');
});

test('store: an unknown account number does not make a transfer between own accounts', () => {
  const s = new Store('');
  s.add([
    { source: 'cbe', body: CBE.debit, received: '2026-12-13T08:01:00' },
    { source: 'cbe', body: 'You have received ETB 2,000.00. Your current balance is ETB 9.00.', received: '2026-12-13T08:03:00' },
  ]);
  assert.deepEqual(s.month().totals, { spent: 201200, received: 200000, fees: 1200 });
});

test('store: the payments of a day add up to its total in the month', () => {
  const s = new Store('');
  s.add([
    { source: 'cbe', body: CBE.debit, received: '2026-12-13T08:01:00' },
    { source: 'telebirr', body: TELEBIRR.received, received: '2026-12-13T08:02:00' }, // the same money arriving
    { source: 'telebirr', body: TELEBIRR.merchant, received: '2026-12-11T09:05:02' },
  ]);
  s.addManual({ direction: 'out', amount: 700, party: 'x', category: 'Other', date: '2026-12-13' });
  const d = s.month('2026-12');
  for (const [day, want] of [['13', 1900], ['11', 32050]]) {
    const cost = d.transactions.filter((t) => t.at.slice(8, 10) === day).reduce((a, t) => a + costOf(t), 0);
    assert.equal(cost, want);
    assert.equal(Object.values(d.byDay[+day]).reduce((a, v) => a + v, 0), want);
  }
});
