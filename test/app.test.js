import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage } from '../web/parser.js';
import { Store } from '../web/store.js';
import { CBE, TELEBIRR } from './fixtures.js';

const parse = (body, source, received = '2026-12-13T08:01:00') => {
  const { status, source: s, ...rest } = parseMessage(body, { source, received });
  assert.equal(status, 'tx');
  return rest;
};

test('telebirr messages', () => {
  // Dates more than three days from arrival are distrusted, so pass matching ones.
  assert.deepEqual(parse(TELEBIRR.transfer, 'telebirr', '2026-12-10T14:20:15'), { direction: 'out', amount: 125000, fee: 200, party: 'Sara Example', at: '2026-12-10T14:20:11', balance: 552310, ref: 'CLA0000001', category: 'People' });
  assert.deepEqual(parse(TELEBIRR.merchant, 'telebirr'), { direction: 'out', amount: 32050, fee: 0, party: 'Example Coffee', at: '2026-12-11T09:05:00', balance: 520260, ref: 'CLB0000002', category: 'Food & drink' });
  assert.deepEqual(parse(TELEBIRR.airtime, 'telebirr'), { direction: 'out', amount: 5000, fee: 0, party: 'Airtime', at: '2026-12-12T18:00:00', balance: 515260, ref: 'CLC0000003', category: 'Airtime & internet' });
  assert.deepEqual(parse(TELEBIRR.received, 'telebirr'), { direction: 'in', amount: 200000, fee: 0, party: 'Commercial Bank of Ethiopia', at: '2026-12-13T08:02:00', balance: 715260, ref: 'CLD0000004', category: 'Income' });
});

test('cbe messages', () => {
  const at = '2026-12-13T08:01:00';
  assert.deepEqual(parse(CBE.debit, 'cbe'), { direction: 'out', amount: 200000, fee: 1200, party: null, at, balance: 63400, ref: null, category: 'Other' });
  assert.deepEqual(parse(CBE.credit, 'cbe'), { direction: 'in', amount: 3000000, fee: 0, party: null, at, balance: 3264600, ref: 'FT00000000CC', category: 'Income' });
  assert.deepEqual(parse(CBE.transfer, 'cbe'), { direction: 'out', amount: 100000, fee: 58, party: 'Kebede Example', at: '2026-12-14T10:11:12', balance: 2000000, ref: 'FT00000000AA00000000', category: 'People' });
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
