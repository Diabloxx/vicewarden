// Small DOM helpers. Text always goes in as text nodes: player names and log lines are untrusted.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
export function svg(tag, attrs, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  el.append(...children);
  return el;
}
export const fill = (el, ...children) => { el.replaceChildren(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false)); return el; };

export async function get(path, params) {
  const q = params ? `?${new URLSearchParams(params)}` : '';
  return answer(await fetch(`/api/${path}${q}`));
}
export async function post(path, body = {}) {
  return answer(await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify(body) }));
}
async function answer(res) {
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && !res.url.endsWith('/login')) window.dispatchEvent(new Event('signed-out'));
  throw new Error(data.error || 'The panel did not answer');
}

export function toast(message, bad = false) {
  const el = h('div', { class: bad ? 'toast bad' : 'toast' }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), bad ? 9000 : 4500);
}
/** Runs an action from a button or form: disabled while busy, result as a toast. */
export async function act(el, job, done) {
  const button = el instanceof HTMLFormElement ? el.querySelector('[type=submit]') : el;
  if (button) button.disabled = true;
  try {
    const r = await job();
    const message = typeof done === 'function' ? done(r) : done;
    if (message) toast(message);
    return true;
  } catch (err) { toast(err.message, true); return false; } finally { if (button) button.disabled = false; }
}
export const button = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, label);
export const field = (label, input, hint) => h('label', { class: 'field' }, label, input, hint && h('span', { class: 'hint' }, hint));
export const check = (label, props) => h('label', { class: 'check' }, h('input', { type: 'checkbox', ...props }), label);
export const select = (props, options, value) => h('select', props, options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
export const values = (form) => Object.fromEntries([...form.elements].filter((e) => e.name).map((e) => [e.name, e.type === 'checkbox' ? e.checked : e.value]));

/** A dialog with a form. submit(values) runs on confirm; the dialog stays open when it fails. */
export function ask({ title, text, fields = [], confirm, danger, wide, submit }) {
  const form = h('form', { class: 'stack', onsubmit: async (e) => { e.preventDefault(); if (await act(form, () => submit(values(form)), (r) => r?.message || r)) dialog.close(); } },
    h('h2', {}, title), text && h('p', { class: 'muted' }, text), fields,
    h('div', { class: 'row end' }, button('Cancel', () => dialog.close()), h('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, confirm)));
  const dialog = h('dialog', { class: wide && 'wide', onclose: () => dialog.remove() }, form);
  document.body.append(dialog);
  dialog.showModal();
}

/** Copies text. Browsers only offer the clipboard on HTTPS and localhost, so a selected text box does it elsewhere. */
export async function copy(text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const box = h('textarea', { class: 'sr', readonly: true }, text), focus = document.activeElement;
  (document.querySelector('dialog[open]') || document.body).append(box);
  box.select();
  const done = document.execCommand('copy');
  box.remove(); focus?.focus();
  if (!done) throw new Error('The browser blocked copying. Select the text instead.');
}

export const table = (heads, rows, empty) => rows.length
  ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((x) => (Array.isArray(x) ? h('th', { class: x[1] }, x[0]) : h('th', {}, x))))), h('tbody', {}, rows)))
  : h('p', { class: 'empty' }, empty);
export const tr = (...cells) => h('tr', {}, cells.map((c) => (c && c.num !== undefined ? h('td', { class: 'num' }, c.num) : h('td', {}, c))));

export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const bytes = (n) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(n < 10 << 20 ? 1 : 0)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const money = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const when = (ms) => (ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
export const clock = (ms, seconds) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined, hourCycle: 'h23' });
export function span(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'under 1 min';
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}

// On a phone a wide chart is drawn narrow, so its text stays readable.
const wideWidth = () => (innerWidth < 1020 ? Math.max(320, innerWidth - 54) : 1160);
/** At most n points: each is the average of its slice of time. Gaps stay gaps. */
function thin(points, from, to, n = 360) {
  if (points.length <= n) return points;
  const slices = new Map();
  for (const p of points) { const i = Math.floor(((p.t - from) / (to - from)) * n); slices.has(i) ? slices.get(i).push(p) : slices.set(i, [p]); }
  return [...slices.values()].map((s) => (s.some((p) => p.v === null) ? { t: s[0].t, v: null } : { t: s.at(-1).t, v: s.reduce((a, p) => a + p.v, 0) / s.length }));
}
// Tick time levels for the background of a chart. Fixed, so a colour always means the same and a fast server looks calm.
const HEAT = [[1, 'under 1 ms'], [5, '1–5 ms'], [20, '5–20 ms'], [50, '20–50 ms'], [Infinity, 'over 50 ms']];
export const heatLegend = () => h('div', { class: 'legend heat' }, h('span', { class: 'muted' }, 'Background: tick time'), HEAT.map(([, label], i) => h('span', { class: `key h${i}` }, label)));
/** One line over time, with a crosshair, a keyboard-readable summary and gaps where there is no data. */
export function lineChart({ label, points, format, min = 1, unit = 1, from, to, integer, width: W, height: H, heat }) {
  const L = 52, R = 12, T = 10, B = 24;
  points = thin(points, from, to);
  const known = points.filter((p) => p.v !== null);
  const box = h('div', { class: heat ? 'chart fit on-heat' : 'chart fit' });
  if (known.length < 2) return h('p', { class: 'empty' }, 'Collecting data. The chart appears after about a minute.');
  const peak = Math.max(min, ...known.map((p) => p.v));
  const raw = peak / unit / Math.max(2, Math.round(H / 90)), mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) * unit;
  if (integer) step = Math.max(1, Math.ceil(step));
  const top = step * Math.ceil(peak / step);
  const x = (t) => L + ((t - from) / (to - from)) * (W - L - R), y = (v) => H - B - (v / top) * (H - T - B);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${label}: now ${format(known.at(-1).v)}, highest ${format(Math.max(...known.map((p) => p.v)))}` });
  // Each column shows its slowest minute, so a short hiccup is still visible in a whole day.
  const slices = Math.max(1, Math.min(Math.floor((W - L - R) / 6), Math.floor((to - from) / 60e3))), slice = (t) => Math.min(slices - 1, Math.floor(((t - from) / (to - from)) * slices)), slow = [];
  for (const p of heat || []) if (p.v !== null) slow[slice(p.t)] = Math.max(slow[slice(p.t)] ?? 0, p.v);
  const level = (i) => (slow[i] === undefined ? -1 : HEAT.findIndex(([below]) => slow[i] < below));
  for (let i = 0, j; i < slices; i = j) {
    for (j = i + 1; j < slices && level(j) === level(i);) j++;
    if (level(i) >= 0) root.append(svg('rect', { class: `heat h${level(i)}`, x: L + (i / slices) * (W - L - R), width: ((j - i) / slices) * (W - L - R), y: T, height: H - T - B }));
  }
  for (let v = 0; v <= top + step / 1e6; v += step) {
    root.append(svg('line', { class: v ? 'grid' : 'axis', x1: L, x2: W - R, y1: y(v), y2: y(v) }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, format(v)));
  }
  for (const f of W > 700 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1]) root.append(svg('text', { x: L + f * (W - L - R), y: H - 6, 'text-anchor': f === 0 ? 'start' : f === 1 ? 'end' : 'middle' }, clock(from + f * (to - from))));
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      const d = run.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
      root.append(heat ? svg('path', { class: 'halo', d }) : svg('path', { class: 'area', d: `${d}L${x(run.at(-1).t)} ${y(0)}L${x(run[0].t)} ${y(0)}Z` }), svg('path', { class: 'line', d }));
    }
    run = [];
  };
  for (const p of points) { if (p.v === null || (run.length && p.t - run.at(-1).t > 120e3 + (to - from) / 200)) flush(); if (p.v !== null) run.push(p); }
  flush();
  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' }), dot = svg('circle', { class: 'dot', r: 5 });
  const tip = h('div', { class: 'tip', hidden: true });
  const rest = () => { const p = known.at(-1); dot.setAttribute('cx', x(p.t)); dot.setAttribute('cy', y(p.v)); cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  root.append(cross, dot);
  box.addEventListener('pointermove', (e) => {
    const r = root.getBoundingClientRect(), scale = Math.min(r.width / W, r.height / H), left = (r.width - W * scale) / 2;
    const t = from + (((e.clientX - r.left - left) / scale - L) / (W - L - R)) * (to - from);
    const p = known.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    cross.setAttribute('x1', x(p.t)); cross.setAttribute('x2', x(p.t)); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x(p.t)); dot.setAttribute('cy', y(p.v));
    const ms = slow[slice(p.t)];
    fill(tip, h('b', {}, format(p.v)), clock(p.t), ms !== undefined && h('div', {}, `Tick time ${ms < 10 ? ms.toFixed(2) : ms.toFixed(0)} ms`));
    tip.hidden = false;
    const px = left + x(p.t) * scale;
    tip.style.left = px > r.width / 2 ? 'auto' : `${px + 12}px`;
    tip.style.right = px > r.width / 2 ? `${r.width - px + 12}px` : 'auto';
  });
  box.addEventListener('pointerleave', rest);
  rest();
  box.append(root, tip);
  return box;
}

const share = (n, all) => `${((100 * n) / all).toFixed(n && n < all ? 1 : 0)}%`;
export const legend = (series) => h('div', { class: 'legend' }, series.map((c) => h('span', { class: `key s${c.slot}` }, c.label)));

/** Parts of a whole. Every part is also written out beside the ring, so colour is never the only cue. */
export function donut(parts) {
  const all = parts.reduce((a, p) => a + p.n, 0), R = 62, around = 2 * Math.PI * R;
  const root = svg('svg', { viewBox: '0 0 160 160', role: 'img', 'aria-label': parts.map((p) => `${p.label}: ${p.n}`).join(', ') });
  let at = 0;
  const shown = parts.filter((p) => p.n), gap = shown.length > 1 ? 2 : 0;
  for (const p of shown) {
    const length = (around * p.n) / all;
    const arc = svg('circle', { class: `arc s${p.slot}`, cx: 80, cy: 80, r: R, 'stroke-dasharray': `${Math.max(1, length - gap)} ${around}`, 'stroke-dashoffset': -at, transform: 'rotate(-90 80 80)' });
    arc.append(svg('title', {}, `${p.label}: ${p.n} (${share(p.n, all)})`));
    root.append(arc);
    at += length;
  }
  root.append(svg('text', { class: 'big', x: 80, y: 84, 'text-anchor': 'middle' }, all.toLocaleString()), svg('text', { x: 80, y: 102, 'text-anchor': 'middle' }, 'total'));
  return h('div', { class: 'donut' }, root, h('div', { class: 'parts' }, parts.map((p) => [h('span', { class: `key s${p.slot}` }, p.label), h('span', { class: 'num' }, p.n.toLocaleString()), h('span', { class: 'num muted' }, share(p.n, all))])));
}

/** Stacked columns over time. values[i][k] belongs to times[i] and series[k]; marks are the columns with a server start. */
export function stackChart({ label, times, daily, series, values, marks }) {
  const W = wideWidth(), H = 190, L = 40, R = 8, T = 16, B = 24, box = h('div', { class: 'chart wide short' });
  const sums = values.map((v) => v.reduce((a, b) => a + b, 0)), peak = Math.max(4, ...sums), step = Math.max(1, [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => s * 4 >= peak) || Math.ceil(peak / 4)), top = step * Math.ceil(peak / step);
  const slot = (W - L - R) / times.length, width = Math.max(1, Math.min(24, slot - 2)), x = (i) => L + slot * i + (slot - width) / 2, y = (v) => H - B - (v / top) * (H - T - B);
  const day = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }), hour = (t) => `${day(t)}, ${clock(t)}`;
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${label}: ${series.map((c) => `${c.label} ${c.n}`).join(', ')}` });
  for (let v = 0; v <= top; v += step) root.append(svg('line', { class: v ? 'grid' : 'axis', x1: L, x2: W - R, y1: y(v), y2: y(v) }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v));
  const every = Math.ceil(times.length / (W > 700 ? 8 : 4));
  times.forEach((t, i) => {
    let base = 0;
    values[i].forEach((n, k) => { if (n) { root.append(svg('rect', { class: `col s${series[k].slot}`, x: x(i), width, y: y(base + n), height: Math.max(1, y(base) - y(base + n) - (base ? 1.5 : 0)) })); base += n; } });
    if (i % every === 0 && W - x(i) > 60) root.append(svg('text', { x: x(i), y: H - 6 }, times.length > 30 || daily ? day(t) : clock(t)));
  });
  for (const i of marks) root.append(svg('path', { class: 'mark', d: `M${x(i) + width / 2} ${T - 13}l4 4-4 4-4-4z` }));
  const band = svg('rect', { class: 'band', y: T, height: H - T - B, width: slot, visibility: 'hidden' }), tip = h('div', { class: 'tip', hidden: true });
  root.prepend(band);
  box.addEventListener('pointermove', (e) => {
    const r = root.getBoundingClientRect(), i = Math.floor(((e.clientX - r.left) / r.width * W - L) / slot);
    if (i < 0 || i >= times.length) return rest();
    band.setAttribute('x', L + slot * i); band.setAttribute('visibility', 'visible');
    fill(tip, h('b', {}, daily ? day(times[i]) : hour(times[i])), series.map((c, k) => h('div', { class: `key s${c.slot}` }, `${c.label}: ${values[i][k]}`)), marks.includes(i) && h('div', {}, '◆ Server started'));
    tip.hidden = false;
    const px = ((L + slot * i) / W) * r.width;
    tip.style.left = px > r.width / 2 ? 'auto' : `${px + slot + 10}px`;
    tip.style.right = px > r.width / 2 ? `${r.width - px + 10}px` : 'auto';
  });
  const rest = () => { band.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  box.addEventListener('pointerleave', rest);
  box.append(root, tip);
  return h('div', {}, box, marks.length > 0 && h('p', { class: 'hint' }, '◆ The server started in this column.'));
}
