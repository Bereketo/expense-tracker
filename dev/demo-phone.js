// Stands in for the phone in a desktop browser. All of this is made up.
const now = new Date(Date.now() + 3 * 3600e3);
const month = now.toISOString().slice(0, 7);
const [y, m] = month.split('-');
let n = 0;
const ref = () => `DEMO${String(++n).padStart(6, '0')}`;
const at = (d, t) => Date.parse(`${month}-${d}T${t}:00Z`) - 3 * 3600e3;
const messages = [];
const telebirr = (d, t, text) => messages.push({ address: '127', date: at(d, t), body: `Dear Demo\nYou have ${text(`${d}/${m}/${y} ${t}:00`)}. Your transaction number is ${ref()}. The service fee is ETB 0.00. Your current E-Money Account  balance is ETB ${(9000 - n * 7).toFixed(2)}.\n\nThank you for using telebirr\nEthio telecom` });
const buy = (d, t, amount, who) => telebirr(d, t, (w) => `paid ETB ${amount}.00 for goods purchased from 500000 - ${who} on ${w}`);
const debit = (d, t, amount) => messages.push({ address: 'CBE', date: at(d, t), body: `Dear Demo User A debit transaction of ETB ${amount}.00 has occurred on your account 1********0000. Service charge of ETB 10.00 and VAT(15%) of ETB 1.50 and Disaster Recovery(5%) of 0.50 with total of ETB ${amount + 12}.00. Your current balance is ETB ${(20000 - ++n * 9).toFixed(2)}. Thanks for Banking with CBE. https://mbreciept.cbe.com.et/demo${n}` });
messages.push({ address: 'CBE', date: at('01', '09:00'), body: 'Dear Demo your Account 1********0000 has been credited with ETB 38000.00. Your Current Balance is ETB 61000.00. Thank you for Banking with CBE! for Reciept https://apps.cbe.com.et:100/BranchReceipt/FT00000DEMO&00000000' });
buy('01', '13:05', 240, 'Demo Coffee'); buy('02', '17:30', 1860, 'Demo Supermarket'); buy('04', '08:15', 310, 'Demo Taxi');
buy('05', '19:40', 520, 'Demo Restaurant'); debit('07', '10:00', 1450); buy('09', '16:20', 680, 'Demo Pharmacy');
debit('11', '10:11'.slice(0, 5), 5000);
telebirr('11', '10:12', (w) => `received ETB 5,000.00 from Commercial Bank of Ethiopia to your telebirr Account on ${w}`);
buy('12', '18:05', 2340, 'Demo Supermarket'); telebirr('15', '12:27', (w) => `transferred ETB 3,000.00 to Sara Example (2519****0000) on ${w}`);
buy('19', '15:45', 1275, 'Demo Boutique'); buy('21', '20:10', 420, 'Demo Burger');
messages.push({ address: '127', date: at('16', '08:00'), body: 'telebirr: a notice with new wording about ETB 75.00' });

let allowed = !location.search.includes('welcome');
export const phone = {
  hasPermission: () => allowed,
  requestPermission: () => { allowed = true; window.onPermission(true); },
  openSettings: () => {},
  readMessages: () => JSON.stringify(messages),
  loadState: () => sessionStorage.getItem('state') ?? '',
  saveState: (s) => sessionStorage.setItem('state', s),
};
