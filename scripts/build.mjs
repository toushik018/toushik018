// Weaves the public contribution calendar into the SVGs in /assets and updates
// the numbers in README.md. No dependencies: node scripts/build.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const LOGIN = 'toushik018';
const FIRST_YEAR = 2020; // year the account was created
const CHART_FROM = 2023; // first year with regular activity
const ROOT = new URL('../', import.meta.url);
const ROLE = 'Software engineer, Bangladesh';
const { text } = JSON.parse(await readFile(new URL('glyphs.json', import.meta.url), 'utf8'));
const NAME = (await readFile(new URL('name.txt', import.meta.url), 'utf8')).trim().split(/\r?\n\r?\n/).map((block) => {
  const [head, ...rows] = block.split(/\r?\n/);
  return { base: Number(head.split(' ')[1]), rows };
});

const COLOR = {
  cloth: '#0C4A3E', warp: '#0B463A', ghost: '#3B8270',
  muslin: '#EFF4EC', marigold: '#F4B740', rani: '#F2708F', quiet: '#A9CDBF',
};

// ---------- data ----------

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(Date.parse(s) + n * 864e5));
const years = (today) => {
  const last = Number(today.slice(0, 4));
  return Array.from({ length: last - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i);
};

async function fromGraphQL(token, today) {
  const parts = years(today).map((y) =>
    `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
      contributionCalendar { weeks { contributionDays { date contributionCount } } } }`);
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-weave' },
    body: JSON.stringify({ query: `{ user(login: "${LOGIN}") { ${parts.join('\n')} } }` }),
  });
  if (!res.ok) throw new Error(`GraphQL answered ${res.status}`);
  const { data, errors } = await res.json();
  if (errors) throw new Error(errors[0].message);
  const days = {};
  for (const c of Object.values(data.user))
    for (const w of c.contributionCalendar.weeks)
      for (const d of w.contributionDays) days[d.date] = d.contributionCount;
  return days;
}

async function fromPublicPage(today) {
  const pages = await Promise.all(years(today).map(async (y) => {
    const res = await fetch(`https://github.com/users/${LOGIN}/contributions?from=${y}-01-01&to=${y}-12-31`,
      { headers: { 'x-requested-with': 'XMLHttpRequest' } });
    if (!res.ok) throw new Error(`Contribution page for ${y} answered ${res.status}`);
    return [y, await res.text()];
  }));
  const days = {};
  for (const [y, html] of pages) {
    const tip = {};
    for (const m of html.matchAll(/for="(contribution-day-component-[\d-]+)"[^>]*>([^<]*)</g)) tip[m[1]] = m[2];
    for (const m of html.matchAll(/data-date="([\d-]+)" id="([^"]+)"/g))
      if (m[1].startsWith(String(y))) days[m[1]] = parseInt((tip[m[2]] ?? '').replace(/,/g, ''), 10) || 0;
  }
  return days;
}

export async function loadDays(today) {
  let days;
  const token = process.env.GITHUB_TOKEN;
  if (token) {
    try { days = await fromGraphQL(token, today); }
    catch (e) { console.warn(`${e.message}. Reading the public page instead.`); }
  }
  days ??= await fromPublicPage(today);
  for (const d of Object.keys(days)) if (d > today) delete days[d];
  // Never overwrite good artwork with a broken or empty response.
  const total = Object.values(days).reduce((a, b) => a + b, 0);
  if (Object.keys(days).length < 365 || total === 0) throw new Error('Contribution data looks incomplete. Nothing was changed.');
  return days;
}

export function summarise(days, today) {
  const keys = Object.keys(days).sort();
  const byYear = {};
  let run = 0, best = { length: 0 };
  for (const k of keys) {
    byYear[k.slice(0, 4)] = (byYear[k.slice(0, 4)] ?? 0) + days[k];
    run = days[k] ? run + 1 : 0;
    if (run > best.length) best = { length: run, end: k, start: addDays(k, 1 - run) };
  }
  const year = today.slice(0, 4);
  return {
    byYear, best, year,
    total: keys.reduce((s, k) => s + days[k], 0),
    active: keys.filter((k) => k.startsWith(year) && days[k]).length,
  };
}

// ---------- lettering ----------

const r = (n) => Number(n.toFixed(2));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function measure(face, s, size) {
  let w = 0;
  [...s].forEach((c, i) => { w += face.glyphs[c][0] + (face.kern[c + s[i + 1]] ?? 0); });
  return (w * size) / face.em;
}

function write(face, s, x, y, size, fill, anchor = 'start') {
  const w = measure(face, s, size);
  const left = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
  let pen = 0;
  const glyphs = [...s].map((c, i) => {
    const [adv, d] = face.glyphs[c];
    const out = d ? `<path d="${d}"${pen ? ` transform="translate(${pen})"` : ''}/>` : '';
    pen += adv + (face.kern[c + s[i + 1]] ?? 0);
    return out;
  }).join('');
  return `<g fill="${fill}" transform="translate(${r(left)} ${r(y)}) scale(${(size / face.em).toFixed(5)})">${glyphs}</g>`;
}

// The name is woven, not typeset: name.txt holds one character per stitch.
// Each run of stitches is one dashed line, so every dash is a stitch.
function weaveWord({ rows, base }, x, baseline, pitch) {
  const threads = { '#': COLOR.muslin, o: COLOR.marigold, r: COLOR.rani };
  const paths = Object.entries(threads).map(([ch, color]) => {
    let d = '';
    rows.forEach((row, y) => { for (const m of row.matchAll(new RegExp(`${ch}+`, 'g'))) d += `M${m.index} ${y}.5h${m[0].length}`; });
    return d && `<path stroke="${color}" d="${d}"/>`;
  }).join('');
  return `<g fill="none" stroke-width=".86" stroke-dasharray=".86 .14" transform="translate(${r(x)} ${r(baseline - base * pitch)}) scale(${pitch})">${paths}</g>`;
}
function weaveName(o) {
  const [first, last] = NAME;
  const gap = 10 * o.pitch;
  return weaveWord(first, o.nameX, o.nameY, o.pitch)
    + weaveWord(last, o.stacked ? o.nameX : o.nameX + first.rows[0].length * o.pitch + gap, o.stacked ? o.nameY + o.stacked : o.nameY, o.pitch);
}

// ---------- motifs ----------

const PITCH = 2.15, STITCH = 1.8;
const stitches = (cells, p = PITCH, s = STITCH) =>
  cells.map(([x, y]) => `M${r(x * p - s / 2)} ${r(y * p - s / 2)}h${s}v${s}h-${s}z`).join('');

function ring(n) { // stitches exactly n steps from the centre
  const out = [];
  for (let x = -n; x <= n; x++) for (const y of new Set([n - Math.abs(x), Math.abs(x) - n])) out.push([x, y]);
  return out;
}
const layers = [
  [['ghost', [0]]],
  [['muslin', [0, 1]]],
  [['muslin', [3]], ['marigold', [0]]],
  [['muslin', [4]], ['marigold', [2]], ['muslin', [0]]],
  [['muslin', [6]], ['marigold', [4]], ['rani', [0, 1, 2]]],
];
const motifDefs = layers.map((l, i) => `<g id="m${i}">${l.map(([c, rings]) =>
  `<path fill="${COLOR[c]}" d="${stitches(rings.flatMap(ring))}"/>`).join('')}</g>`).join('');
const level = (n) => (n === 0 ? 0 : n < 5 ? 1 : n < 10 ? 2 : n < 20 ? 3 : 4);
const LEGEND = [[1, '1–4'], [2, '5–9'], [3, '10–19'], [4, '20+']];

const cloth = (w, h) => `
<pattern id="muslin" width="3" height="3" patternUnits="userSpaceOnUse"><path fill="${COLOR.warp}" d="M0 0h1v3H0zM0 1h3v1H0z"/></pattern>
<clipPath id="edge"><rect width="${w}" height="${h}" rx="6"/></clipPath>`;

// A sari's woven border: stepped temple points along the lower edge.
function border(w, h) {
  const step = 15;
  let d = '';
  for (let x = (w % step) / 2 - step; x < w + step; x += step)
    for (let i = 0; i < 4; i++) d += `M${r(x + i * 1.9)} ${r(h - 5 - (i + 1) * 2.4)}h${r(step - i * 3.8 - 1.2)}v2h-${r(step - i * 3.8 - 1.2)}z`;
  return `<path fill="${COLOR.marigold}" d="${d}M0 ${h - 4}h${w}v4H0z"/>`;
}

// ---------- the year, woven ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function weave(days, today, o) {
  const HALF = 15; // lattice step; neighbouring weeks interlock by half a row
  const sunday = addDays(today, -new Date(today).getUTCDay());
  const first = addDays(sunday, -7 * (o.weeks - 1));
  const x0 = (o.w - (o.weeks - 1) * HALF) / 2;
  let columns = '', months = '', lastLabel = -99;
  for (let c = 0; c < o.weeks; c++) {
    let uses = '';
    for (let d = 0; d < 7; d++) {
      const day = addDays(first, c * 7 + d);
      if (day > today) break;
      uses += `<use href="#m${level(days[day] ?? 0)}" x="${r(x0 + c * HALF)}" y="${o.top + d * HALF * 2 + (c % 2) * HALF}"/>`;
      if (Number(day.slice(8)) === 1 && c - lastLabel > 2 && c < o.weeks - 1) {
        months += write(text, MONTHS[Number(day.slice(5, 7)) - 1], x0 + c * HALF, o.monthsY, o.small, COLOR.quiet, 'middle');
        lastLabel = c;
      }
    }
    columns += `<g class="c" style="animation-delay:${Math.round((c / o.weeks) * 1500)}ms">${uses}</g>`;
  }
  let x = o.legendX, legend = '';
  for (const [l, label] of o.legendEnd ? [...LEGEND].reverse() : LEGEND) {
    if (o.legendEnd) {
      const w = measure(text, label, o.small);
      legend += write(text, label, x, o.legendY, o.small, COLOR.quiet, 'end') + `<use href="#m${l}" x="${r(x - w - 20)}" y="${o.legendY - o.small * 0.32}"/>`;
      x -= w + 52;
    } else {
      legend += `<use href="#m${l}" x="${r(x + 13)}" y="${o.legendY - o.small * 0.32}"/>` + write(text, label, x + 32, o.legendY, o.small, COLOR.quiet);
      x += measure(text, label, o.small) + 50;
    }
  }
  const total = Object.keys(days).filter((k) => k >= first).reduce((s, k) => s + days[k], 0);
  const label = `Tayeb Hossain. ${ROLE}. ${total.toLocaleString('en')} GitHub contributions in ${o.weeks} weeks, woven as one motif per day.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${o.w} ${o.h}" width="${o.w}" height="${o.h}" role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>
<style>.c{animation:w .45s ease-out backwards}@keyframes w{from{opacity:.18}}@media (prefers-reduced-motion:reduce){.c{animation:none}}</style>
<defs>${cloth(o.w, o.h)}${motifDefs}</defs>
<g clip-path="url(#edge)"><rect width="${o.w}" height="${o.h}" fill="${COLOR.cloth}"/><rect width="${o.w}" height="${o.h}" fill="url(#muslin)"/>
${weaveName(o)}
${write(text, ROLE, o.nameX, o.roleY, o.role, COLOR.muslin)}
${legend}
${columns}
${months}
${border(o.w, o.h)}</g>
</svg>
`;
}

export const WIDE = { w: 846, h: 466, weeks: 53, top: 202, nameX: 32, nameY: 98, pitch: 2.5, roleY: 148, role: 21,
  legendX: 814, legendEnd: true, legendY: 147, small: 14, monthsY: 430 };
export const NARROW = { w: 400, h: 518, weeks: 25, top: 252, nameX: 20, nameY: 78, pitch: 2.1, stacked: 72, roleY: 180, role: 19,
  legendX: 20, legendEnd: false, legendY: 212, small: 15, monthsY: 482 };

// ---------- contributions by year ----------

export function yearsChart(stats, theme, o) {
  const ink = theme === 'dark' ? '#F0F6FC' : '#1F2328';
  const quiet = theme === 'dark' ? '#9198A1' : '#59636E';
  const thread = theme === 'dark' ? '#F4B740' : '#0C6B55';
  const rows = Object.entries(stats.byYear).filter(([y]) => Number(y) >= CHART_FROM);
  const unit = Math.max(o.unit, Math.ceil(Math.max(...rows.map(([, n]) => n)) / o.maxUnits / 50) * 50);
  const h = rows.length * o.row + 34;
  const mark = `<path id="u" fill="${thread}" d="${stitches([...ring(2), [0, 0]], 2.1, 1.75)}"/>`;
  let body = '';
  rows.forEach(([y, n], i) => {
    const cy = 16 + i * o.row, base = cy + o.size * 0.33, count = Math.max(1, Math.round(n / unit));
    body += write(text, y, 0, base, o.size, quiet);
    for (let k = 0; k < count; k++) body += `<use href="#u" x="${r(o.x + k * o.step)}" y="${cy}"/>`;
    body += write(text, n.toLocaleString('en'), o.x + count * o.step + 4, base, o.size, ink);
  });
  body += write(text, `One motif is about ${unit} contributions`, 0, h - 6, o.note, quiet);
  const label = `Contributions by year: ${rows.map(([y, n]) => `${y}, ${n.toLocaleString('en')}`).join('; ')}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${o.w} ${h}" width="${o.w}" height="${h}" role="img" aria-label="${label}">
<title>${label}</title><defs>${mark}</defs>
${body}
</svg>
`;
}
export const YEARS_WIDE = { w: 846, row: 32, size: 17, note: 14, x: 62, step: 13.2, unit: 50, maxUnits: 54 };
export const YEARS_NARROW = { w: 400, row: 32, size: 17, note: 15, x: 58, step: 11, unit: 100, maxUnits: 26 };

// ---------- project swatches ----------

const SWATCHES = {
  // a bowl of food, steam rising
  ordering: { ground: '#7A1F35', warp: '#741D32', art: `
......o....o......
.....o....o.......
......o....o......
.....o....o.......
..................
....oooooooooo....
..oo..........oo..
##################
##.#.#.#.#.#.#.#.#
.################.
.################.
..##############..
...############...
.....########.....
......######......
....##########....` },
  // the section sign that opens every German statute
  law: { ground: '#23356F', warp: '#21326A', art: `
...#####...
..##...##..
..##...##..
..###......
...#####...
..##..###..
.##....###.
.##..o..##.
.##.ooo.##.
.##..o..##.
.###....##.
..###..##..
...#####...
......###..
..##...##..
..##...##..
...#####...` },
  // a shopping bag with a woven motif
  commerce: { ground: '#0C4A3E', warp: '#0B463A', art: `
.....oooo.....
....o....o....
...o......o...
...o......o...
##############
##############
######..######
#####....#####
####..oo..####
###..oooo..###
####..oo..####
#####....#####
######..######
##############
##############` },
};

export function swatch({ ground, warp, art }) {
  const SIZE = 132, GAP = 22, p = 5, s = 4.2; // GAP keeps the text beside it off the cloth
  const rows = art.trim().split('\n');
  const width = Math.max(...rows.map((l) => l.length));
  const ox = SIZE / 2 - ((width - 1) * p) / 2, oy = SIZE / 2 - ((rows.length - 1) * p) / 2;
  const pick = (ch) => rows.flatMap((l, y) => [...l].flatMap((c, x) => (c === ch
    ? [`M${r(ox + x * p - s / 2)} ${r(oy + y * p - s / 2)}h${s}v${s}h-${s}z`] : []))).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE + GAP} ${SIZE}" width="${SIZE + GAP}" height="${SIZE}" aria-hidden="true">
<defs>${cloth(SIZE, SIZE).replace(COLOR.warp, warp)}</defs>
<g clip-path="url(#edge)"><rect width="${SIZE}" height="${SIZE}" fill="${ground}"/><rect width="${SIZE}" height="${SIZE}" fill="url(#muslin)"/>
<path fill="${COLOR.muslin}" d="${pick('#')}"/><path fill="${COLOR.marigold}" d="${pick('o')}"/></g>
</svg>
`;
}

// ---------- README numbers ----------

const longDate = (d) => `${Number(d.slice(8))} ${new Date(d).toLocaleString('en', { month: 'long', timeZone: 'UTC' })}`;

export function statsLine(s) {
  const n = (x) => x.toLocaleString('en');
  const { best } = s;
  const from = best.start.slice(0, 4) === best.end.slice(0, 4) ? longDate(best.start) : `${longDate(best.start)} ${best.start.slice(0, 4)}`;
  return `**${n(s.byYear[s.year] ?? 0)} contributions so far in ${s.year}**, spread over ${n(s.active)} days. `
    + `My longest unbroken run is ${best.length} days, from ${from} to ${longDate(best.end)} ${best.end.slice(0, 4)}. `
    + `The total since ${FIRST_YEAR} is ${n(s.total)}.`;
}

export function updateReadme(md, line) {
  const re = /(<!-- stats:start -->)[\s\S]*?(<!-- stats:end -->)/;
  if (!re.test(md)) throw new Error('README.md has lost its stats markers.');
  return md.replace(re, (_, a, b) => `${a}\n${line}\n${b}`);
}

// ---------- run ----------

async function main() {
  const today = iso(new Date());
  const days = await loadDays(today);
  const stats = summarise(days, today);
  const readme = new URL('README.md', ROOT);
  const nextReadme = updateReadme(await readFile(readme, 'utf8'), statsLine(stats));
  const files = {
    'weave.svg': weave(days, today, WIDE),
    'weave-narrow.svg': weave(days, today, NARROW),
    'years-dark.svg': yearsChart(stats, 'dark', YEARS_WIDE),
    'years-light.svg': yearsChart(stats, 'light', YEARS_WIDE),
    'years-dark-narrow.svg': yearsChart(stats, 'dark', YEARS_NARROW),
    'years-light-narrow.svg': yearsChart(stats, 'light', YEARS_NARROW),
    ...Object.fromEntries(Object.entries(SWATCHES).map(([k, v]) => [`project-${k}.svg`, swatch(v)])),
  };
  await Promise.all(Object.entries(files).map(([f, svg]) => writeFile(new URL(`assets/${f}`, ROOT), svg)));
  await writeFile(readme, nextReadme);
  console.log(statsLine(stats));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
