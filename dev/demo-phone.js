// Stands in for the phone in a desktop browser. All of this is made up.
// ?welcome starts before access is allowed, ?empty has no messages.
const now = new Date(Date.now() + 3 * 3600e3);
const messages = [];
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const two = (n) => String(n).padStart(2, '0');
const f = (n) => n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let n = 0;
let birr = 6000;
let bank = 24000;

for (let back = 5; back >= 0; back--) {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  const y = first.getUTCFullYear(), m = two(first.getUTCMonth() + 1);
  const end = back ? new Date(Date.UTC(y, first.getUTCMonth() + 1, 0)).getUTCDate() : now.getUTCDate();
  const at = (d, t) => Date.parse(`${y}-${m}-${two(d)}T${t}:00Z`) - 3 * 3600e3;
  const telebirr = (d, t, change, text) => {
    birr += change;
    const ref = `DEMO${String(++n).padStart(6, '0')}`;
    messages.push({ address: '127', date: at(d, t), body: `Dear Demo\nYou have ${text} on ${two(d)}/${m}/${y} ${t}:00. Your transaction number is ${ref}. Your current E-Money Account  balance is ETB ${f(birr)}.\n\nThank you for using telebirr\nEthio telecom` });
  };
  const debit = (d, t, amount) => {
    bank -= amount + 12;
    messages.push({ address: 'CBE', date: at(d, t), body: `Dear Demo User A debit transaction of ETB ${f(amount)} has occurred on your account 1********0000. Service charge of ETB 10.00 and VAT(15%) of ETB 1.50 and Disaster Recovery(5%) of 0.50 with total of ETB ${f(amount + 12)}. Your current balance is ETB ${f(bank)}. Thanks for Banking with CBE. https://mbreciept.cbe.com.et/demo${++n}` });
  };
  const topUp = (d) => { debit(d, '10:11', 6000); telebirr(d, '10:12', 6000, 'received ETB 6,000.00 from Commercial Bank of Ethiopia to your telebirr Account'); };
  for (let d = 1; d <= end; d++) {
    if (d === 1) {
      bank += 26000;
      messages.push({ address: 'CBE', date: at(1, '09:00'), body: `Dear Demo your Account 1********0000 has been credited with ETB 26000.00. Your Current Balance is ETB ${bank.toFixed(2)}. Thank you for Banking with CBE! for Reciept https://apps.cbe.com.et:100/BranchReceipt/FT0000DEMO${++n}&00000000` });
    }
    if (d === 3 || d === 16) topUp(d);
    if (d === 8) debit(d, '15:20', 2400);
    if (d === 6) telebirr(d, '18:00', -100, 'recharged ETB 100.00 airtime for 251900000000');
    if (d === 15) telebirr(d, '12:27', -1500, 'transferred ETB 1,500.00 to Sara Example (2519****0000)');
    const shops = [['Demo Coffee', 90, 180], ['Demo Supermarket', 600, 1500], ['Demo Taxi', 120, 350], ['Demo Restaurant', 300, 750], ['Demo Pharmacy', 200, 600]];
    if (random() < 0.55) {
      const [who, low, high] = shops[Math.floor(random() ** 1.4 * shops.length)];
      const amount = Math.round(low + random() * (high - low));
      telebirr(d, `${two(8 + Math.floor(random() * 12))}:${two(Math.floor(random() * 60))}`, -amount, `paid ETB ${f(amount)} for goods purchased from 500000 - ${who}`);
    }
  }
  if (!back) messages.push({ address: '127', date: at(Math.max(1, end - 1), '08:00'), body: 'telebirr: a notice with new wording about ETB 75.00' });
}

const flag = (name) => location.search.includes(name);
let allowed = !flag('welcome');
export const phone = {
  hasPermission: () => allowed,
  requestPermission: () => { allowed = true; window.onPermission(true); },
  openSettings: () => {},
  readMessages: () => JSON.stringify(flag('empty') ? [] : messages),
  loadState: () => sessionStorage.getItem('state') ?? '',
  saveState: (s) => sessionStorage.setItem('state', s),
  theme: () => sessionStorage.getItem('theme') ?? 'system',
  setTheme: (theme) => { sessionStorage.setItem('theme', theme); location.hash = 'settings'; location.reload(); },
  exportFile: (name, text) => { window.exported = { name, text }; window.onExport(true); },
};
