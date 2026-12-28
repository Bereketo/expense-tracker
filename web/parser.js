// Turns one Telebirr or CBE SMS into a transaction. Amounts are integer cents.
//
// Checked against real samples: Telebirr transfer, CBE debit, CBE credit.
// Other wording (merchant payments, airtime, money received) is a best guess.
// A message with an amount that can't be read is returned as "review", so it is
// shown to the user and never silently dropped.

const NUM = String.raw`(\d[\d,]*(?:\.\d{1,2})?)`;
const CUR = String.raw`(?:ETB|Birr|Br\.?)\s*`;
const MONEY = new RegExp(`${CUR}${NUM}|${NUM}\\s*(?:ETB|Birr)`, 'i');

const OUT = new RegExp(
  String.raw`\b(transferr?ed|paid|sent|recharged|withdrawn|withdrew|purchased|bought|debited|debit transaction)\b(?:(?!${CUR}\d)[^\d]){0,60}?${CUR}${NUM}`, 'i');
const IN = new RegExp(
  String.raw`\b(received|credited|credit transaction|deposited|refunded)\b(?:(?!${CUR}\d)[^\d]){0,60}?${CUR}${NUM}`, 'i');

export const cents = (s) => Math.round(parseFloat(s.replaceAll(',', '')) * 100);

export function detectSource(body) {
  if (/banking with CBE|cbe\.com\.et|\bCBE\b/i.test(body)) return 'cbe';
  if (/telebirr|ethio ?telecom|E-Money/i.test(body)) return 'telebirr';
  if (/your account \d\*+\d+/i.test(body)) return 'cbe';
  return null;
}

function textDate(body) {
  const pad = (n) => String(n).padStart(2, '0');
  let y, m, d, rest;
  let hit = body.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b(.{0,16})/s);
  if (hit) [, d, m, y, rest] = hit;
  else {
    hit = body.match(/\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b(.{0,16})/s);
    if (!hit) return null;
    [, y, m, d, rest] = hit;
  }
  const check = new Date(Date.UTC(+y, +m - 1, +d));
  if (check.getUTCMonth() !== +m - 1 || check.getUTCDate() !== +d) return null;
  const t = rest.match(/^\s*(?:at\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP])M)?/i);
  let hour = t ? +t[1] : 0;
  if (t?.[4]) hour = (hour % 12) + (t[4].toUpperCase() === 'P' ? 12 : 0);
  return {
    at: `${y}-${pad(m)}-${pad(d)}T${pad(hour)}:${t ? t[2] : '00'}:${t?.[3] ?? '00'}`,
    hasTime: Boolean(t),
  };
}

// Prefer the date in the message, unless it is implausibly far from when the
// SMS arrived (which would mean the date format was misread).
function when(body, received) {
  const found = textDate(body);
  if (!found) return received ?? null;
  if (!received) return found.at;
  if (!found.hasTime) return received;
  const gap = Math.abs(Date.parse(found.at + 'Z') - Date.parse(received + 'Z'));
  return gap <= 3 * 86400e3 ? found.at : received;
}

function feeOf(body, amount) {
  const total = body.match(new RegExp(String.raw`total\s*(?:amount\s*)?(?:of|is)?\s*${CUR}${NUM}`, 'i'));
  if (total && cents(total[1]) >= amount) return cents(total[1]) - amount;
  const fee = body.match(new RegExp(String.raw`(?:service fee|s\.?\s?charge|service charge)\s*(?:is|of)?\s*${CUR}${NUM}`, 'i'));
  const vat = body.match(new RegExp(String.raw`VAT[^.]*?${CUR}${NUM}`, 'i'));
  return (fee ? cents(fee[1]) : 0) + (vat ? cents(vat[1]) : 0);
}

const clean = (s) => s.replace(/^\s*\d{3,}\s*-\s*/, '').replace(/\s+/g, ' ').replace(/[\s.,;:-]+$/, '').trim();

function partyOf(rest, direction) {
  // "rest" is the text after the amount; names end at a bracket, date or clause.
  const end = String.raw`(?=\s*(?:\(|,|\s+on\s+\d|\s+at\s+\d|\s+with\s|\s+from your|\s+to your|\s+by transaction|\s+account number|\s+for\s|\.\s|\.?$|\n))`;
  const patterns = direction === 'out'
    ? [String.raw`purchased from\s+(.+?)`, String.raw`\bto\s+(?!your\b)(.+?)`, String.raw`\bfor package\s+(.+?)`]
    : [String.raw`\bfrom\s+(?!your\b)(.+?)`, String.raw`\bby\s+(?!transaction\b)(.+?)`];
  const clause = rest.split(/your (?:transaction number|current|new|available)|https?:/i)[0];
  for (const p of patterns) {
    const m = clause.match(new RegExp(p + end, 'is'));
    if (m && clean(m[1])) return clean(m[1]).slice(0, 80);
  }
  return null;
}

export function parseMessage(body, { source, received } = {}) {
  source ??= detectSource(body);
  if (!MONEY.test(body)) return { status: 'ignored' };
  if (/\b(OTP|verification code|one[- ]time|failed|unsuccessful|insufficient|declined)\b/i.test(body)) {
    return { status: 'ignored' };
  }
  const review = { status: 'review', source, at: when(body, received) };
  if (!source || /\brevers(?:ed|al)\b/i.test(body)) return review;

  const out = body.match(OUT);
  const inn = body.match(IN);
  if (!out && !inn) return review;
  const direction = !inn || (out && out.index < inn.index) ? 'out' : 'in';
  const hit = direction === 'out' ? out : inn;
  const amount = cents(hit[2]);
  if (!amount || !review.at) return review;

  const rest = body.slice(hit.index + hit[0].length);
  const balance = body.match(new RegExp(String.raw`balance\s*(?:is|:)?\s*${CUR}${NUM}`, 'i'));
  const ref = body.match(/(?:transaction (?:number|id)(?: is)?|ref(?:erence)?\.?\s*(?:no|number)?\.?(?: is)?)\s*:?\s*([A-Z0-9]{8,})/i)
    ?? body.match(/[?&]id=([A-Z0-9]{8,})/i)
    ?? body.match(/receipt\/([A-Z0-9]{8,})/i);
  // Only the user's own account: a message can also show the other person's.
  const account = source === 'cbe' ? body.match(/your account\s+(?:number\s+)?\d\*+(\d{4})\b/i) : null;
  const airtime = /recharged|airtime/i.test(body);
  const cash = /withdr(?:awn|ew|awal)|\bATM\b/i.test(body);

  return {
    status: 'tx',
    source,
    direction,
    amount,
    fee: direction === 'out' ? feeOf(body, amount) : 0,
    party: partyOf(rest, direction) ?? (airtime ? 'Airtime' : cash ? 'Cash withdrawal' : null),
    at: review.at,
    balance: balance ? cents(balance[1]) : null,
    ref: ref ? ref[1].toUpperCase() : null,
    account: account ? account[1] : null,
    category: direction === 'in' ? 'Income' : categorize(body, { airtime, cash }),
  };
}

export const CATEGORIES = ['Food & drink', 'Transport', 'Shopping', 'Airtime & internet',
  'Bills & utilities', 'Health', 'People', 'Cash', 'Other', 'Income'];

function categorize(body, { airtime, cash }) {
  if (airtime || /\bfor package\b|data package|internet package/i.test(body)) return 'Airtime & internet';
  if (cash) return 'Cash';
  // Ignore the boilerplate after the transaction details ("Ethio telecom" sign-off etc.)
  const text = body.split(/your (?:transaction number|current|new|available)|https?:|thank you/i)[0];
  if (/caf[eé]|restaurant|coffee|burger|pizza|bakery|\bfood\b|kitchen/i.test(text)) return 'Food & drink';
  if (/\bride\b|\btaxi\b|\bfuel\b|feres|yango|petroleum|\btotalenerg|\bbus\b|airlines/i.test(text)) return 'Transport';
  if (/pharmacy|hospital|clinic|medical/i.test(text)) return 'Health';
  if (/electric|water (?:and|&) sewer|utility|school fee|\bbill\b/i.test(text)) return 'Bills & utilities';
  if (/supermarket|\bmarket\b|\bshop\b|\bstore\b|boutique|\bmall\b|goods purchased/i.test(text)) return 'Shopping';
  if (/transferr?ed|\bsent\b/i.test(text)) return 'People';
  return 'Other';
}
