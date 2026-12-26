// The month as a mesob, the coiled Ethiopian basket. Spending is woven in from the
// center outward, one colored run of stitches per payment, so the basket fills up
// as the month goes on. A full basket is the budget (or another given amount).
const NS = 'http://www.w3.org/2000/svg';
const INNER = 84, RINGS = 9, RING = 11, TURNS = 36, STITCHES = RINGS * TURNS;
const STEP = (2 * Math.PI) / TURNS;
const node = (tag, attrs, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const at = (r, turn) => `${(r * Math.sin(turn)).toFixed(1)},${(-r * Math.cos(turn)).toFixed(1)}`;
// A diamond between two radii, centered on a turn. Two offset sets interlock.
const diamond = (r, turn, trim = 0) => {
  const half = STEP * (0.5 - trim / 20), mid = r + RING / 2;
  return `M${at(r + trim, turn)}L${at(mid, turn + half)}L${at(r + RING - trim, turn)}L${at(mid, turn - half)}Z`;
};
const over = (i, trim) => diamond(INNER + Math.floor(i / TURNS) * RING, (i % TURNS) * STEP, trim);
const under = (i, trim) => diamond(INNER + (Math.floor(i / TURNS) + 0.5) * RING, ((i % TURNS) + 0.5) * STEP, trim);

// runs: [{ color, amount }] in order. onPick gets the index of a tapped run, or null.
export function drawBasket(target, { runs, full, label = '', onPick }) {
  const R = INNER + (RINGS + 0.5) * RING + 2;
  const root = node('svg', { viewBox: `${-R} ${-R} ${2 * R} ${2 * R}`, role: 'img', 'aria-label': label });
  const every = Array.from({ length: STITCHES }, (_, i) => i);
  root.append(node('path', { d: every.map((i) => over(i)).join(''), class: 'warp' }),
    node('path', { d: every.map((i) => under(i)).join(''), class: 'weft' }));

  const unit = full / STITCHES;
  const owner = []; // stitch -> run
  let sum = 0;
  runs.forEach(({ amount }, r) => {
    sum += amount;
    while (owner.length < STITCHES && (owner.length + 0.5) * unit < sum) owner.push(r);
  });
  const groups = runs.map(() => []);
  for (let i = 0; i < owner.length;) {
    // Short pieces, so the weaving animation follows the coil.
    const start = i, r = owner[i];
    let a = '', b = '';
    for (; i < owner.length && owner[i] === r && i - start < 6; i++) { a += over(i, 0.5); b += under(i, 0.5); }
    const g = node('g', { class: 'run', style: `fill:${runs[r].color};animation-delay:${Math.round(start * 3.6)}ms` },
      node('path', { d: b, class: 'shade' }), node('path', { d: a }));
    groups[r].push(g);
    root.append(g);
  }

  if (onPick) {
    let picked = null;
    root.addEventListener('click', (e) => {
      const box = root.getBoundingClientRect();
      const x = e.clientX - box.x - box.width / 2, y = e.clientY - box.y - box.height / 2;
      const ring = Math.floor((Math.hypot(x, y) * (2 * R / box.width) - INNER) / RING);
      const turn = (Math.round(Math.atan2(x, -y) / STEP) + TURNS) % TURNS;
      const hit = ring >= 0 ? owner[ring * TURNS + turn] : undefined;
      picked = hit === undefined || hit === picked ? null : hit;
      root.classList.toggle('picking', picked !== null);
      groups.forEach((list, r) => list.forEach((g) => g.classList.toggle('picked', r === picked)));
      onPick(picked);
    });
  }
  target.replaceChildren(root);
}
