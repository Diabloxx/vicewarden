// The dashboard, and why players leave.
import { S, can, online } from '/store.js';
import { icon } from '/icons.js';
import { ask, button, bytes, donut, fill, get, h, legend, lineChart, plural, post, select, span, stackChart, table, toast, tr, when } from '/ui.js';
import { profile } from '/players.js';

// Fixed order and colour per cause, everywhere.
export const CAUSES = [['left', 'Left'], ['kick', 'Kicked'], ['server', 'Server closed'], ['timeout', 'Timed out'], ['lost', 'Connection lost']];
const count = (drops) => CAUSES.map(([id, label], i) => ({ id, label, slot: i + 1, n: drops.filter((d) => d[1] === id).length }));

export function dashboard() {
  const notes = h('div', { class: 'stack' }), cards = h('div', { class: 'cards3' }), main = h('section', { class: 'panel' }), charts = h('div', { class: 'split' }), side = h('div', { class: 'split' });
  const causes = h('section', { class: 'panel' }), stats = h('section', { class: 'panel' }), ticks = h('section', { class: 'panel' });
  fill(cards, causes, stats, ticks);
  let hours = 24, history = [];
  const range = h('div', { class: 'seg', role: 'group', 'aria-label': 'Chart range' }, [1, 6, 24].map((n) => h('button', { type: 'button', 'aria-pressed': String(n === hours), onclick: (e) => { hours = n; for (const b of range.children) b.setAttribute('aria-pressed', String(b === e.target)); draw(); } }, `${n} h`)));
  const draw = () => {
    const to = Date.now(), from = to - hours * 3600e3, rows = history.filter((r) => r.t >= from);
    const chart = (label, key, format, opt) => lineChart({ label, from, to, format, points: rows.map((r) => ({ t: r.t, v: r.up ? r[key] : null })), ...opt });
    fill(main, h('div', { class: 'head' }, h('h2', {}, 'Players online'), range), chart('Players online', 'players', (v) => String(Math.round(v)), { integer: true, min: 4, wide: true }));
    fill(charts, h('section', { class: 'panel' }, h('h2', {}, 'Tick time, 95th percentile'), chart('Tick time', 'tick', (v) => `${+v.toFixed(2)} ms`, { min: 0.1 })), h('section', { class: 'panel' }, h('h2', {}, 'Server CPU use'), chart('Server CPU use', 'cpu', (v) => `${v < 10 ? +v.toFixed(1) : Math.round(v)}%`, { min: 5 })));
  };
  const load = () => Promise.all([get('history'), get('drops', { hours: 6 })]).then(([rows, d]) => {
    history = rows; draw(); onState();
    fill(causes, h('div', { class: 'head' }, h('h2', {}, 'Why players left, last 6 h'), h('a', { href: '#/drops', class: 'small' }, 'Details')), d.drops.length ? donut(count(d.drops)) : h('p', { class: 'empty' }, 'Nobody has left in the last 6 hours.'));
  }, () => {});
  const stat = (name, value, label) => h('div', { class: 'stat' }, icon(name), h('div', {}, h('div', { class: 'value' }, value), h('div', { class: 'muted small' }, label)));
  function onState() {
    const x = S.state?.health, up = history.length ? (100 * history.filter((r) => r.up).length) / history.length : null, seen = history.filter((r) => r.up).map((r) => r.players).sort((a, b) => a - b);
    fill(stats, h('h2', {}, 'Server'), stat('clock', up === null ? '–' : `${up === 100 ? 100 : Math.min(99.99, up).toFixed(2)}%`, 'Uptime, last 24 h'), stat('trend', seen.length ? String(seen[Math.floor(seen.length / 2)]) : '–', 'Median players, last 24 h'), stat('memory', x ? bytes(x.process.working_set_bytes) : '–', 'Server memory'), stat('resources', x ? `${x.resources.started} of ${x.resources.total}` : '–', x?.resources.failed ? `resources running, ${x.resources.failed} failed` : 'resources running'));
    const t = online() && S.state.ticks, top = t ? Math.max(1, ...t) : 1;
    fill(ticks, h('h2', {}, 'Tick time, last minute'), t ? [h('div', { class: 'bars' }, [['Median', t[0]], ['95%', t[1]], ['99%', t[2]], ['Slowest', t[3]]].map(([label, v]) => { const bar = h('div', { class: 'fill' }); bar.style.width = `${Math.max(0.5, (100 * v) / top)}%`; return [h('span', { class: 'muted' }, label), h('div', { class: 'bar' }, bar), h('span', { class: 'num' }, `${v < 10 ? v.toFixed(2) : v.toFixed(0)} ms`)]; })), h('p', { class: 'hint' }, 'How long the server takes per tick. Above 50 ms it falls behind and players notice.')] : h('p', { class: 'empty' }, online() ? 'SixM reports this once a minute.' : 'The server is not running.'));
    const v = S.info?.versions, recent = x?.errors.recent || [];
    fill(notes,
      x && x.health.status !== 'ok' && h('div', { class: 'note warn' }, `Server health: ${x.health.reasons.join('; ') || x.health.status}`),
      recent.length > 0 && h('div', { class: 'note bad' }, `${plural(x.errors.total, 'error')} since the start.`, can('log') && h('a', { class: 'button small', href: '#/console' }, 'Open console')),
      v && v.latest && v.latest !== v.current && !v.pinned && h('div', { class: 'note' },
        h('span', {}, `SixM ${v.latest} is available. You run ${v.current}. ${v.auto ? 'It installs by itself within the hour once nobody is playing.' : v.service ? 'Auto-update is off. Run sudo sixm update on the server to install it.' : ''}`),
        (v.auto || !v.service) && can('server.control') && button('Install now', () => ask({ title: `Update to ${v.latest}`, confirm: 'Install update', text: 'The server restarts during the update. Nothing is installed while someone is playing. The world is backed up first.', submit: () => post('server/update').then((r) => { S.loadInfo(); return r.version ? `Updated to SixM ${r.version}` : 'Update started. The console shows when the server is back.'; }) }), 'small')));
  }
  const facts = () => {
    if (!S.info) return;
    const j = S.info.join, r = S.info.registration;
    fill(side,
      h('section', { class: 'panel' }, h('div', { class: 'head' }, h('h2', {}, 'How players join'), j.key && button('Copy details', () => navigator.clipboard.writeText(`Address: ${j.address}\nPort: ${j.port}\nTLS key: ${j.key}`).then(() => toast('Join details copied'), () => toast('The browser blocked copying. Select the text instead.', true)), 'small')),
        h('p', { class: 'muted' }, 'In the SixM launcher: Servers, then Add server.'),
        j.key ? h('dl', { class: 'facts' }, h('dt', {}, 'Address'), h('dd', { class: 'mono wrap' }, j.address), h('dt', {}, 'Port'), h('dd', { class: 'mono' }, j.port), h('dt', {}, 'TLS key'), h('dd', { class: 'mono wrap' }, j.key)) : h('p', { class: 'empty' }, 'Available once the server has started.')),
      h('section', { class: 'panel' }, h('h2', {}, 'About this server'), h('dl', { class: 'facts' }, h('dt', {}, 'SixM version'), h('dd', {}, S.info.versions.current || 'Unknown'), h('dt', {}, 'Launcher list'), h('dd', { class: 'wrap' }, r ? r.message || r.state : ['Not registered. ', can('config') ? h('a', { href: '#/settings/launcher' }, 'List it in the launcher') : null]), h('dt', {}, 'Automatic crash restarts'), h('dd', {}, String(S.state?.unit.crashes ?? 0)))));
  };
  fill(causes, h('h2', {}, 'Why players left, last 6 h'), h('p', { class: 'empty' }, 'Loading'));
  load(); facts(); onState();
  const timer = setInterval(load, 30000);
  return { title: 'Dashboard', wide: true, el: [h('h1', { class: 'sr' }, 'Dashboard'), notes, cards, main, charts, side], onState, onInfo: () => { facts(); onState(); }, close: () => clearInterval(timer) };
}

const RANGES = [[24, 'Last 24 hours, by hour'], [168, 'Last 7 days, by hour'], [720, 'Last 30 days, by day'], [2160, 'Last 90 days, by day']];
export function dropsPage() {
  const body = h('div', { class: 'stack' });
  const range = select({ 'aria-label': 'Period', class: 'auto', onchange: () => load() }, RANGES, 168);
  const load = () => get('drops', { hours: range.value }).then(({ drops, restarts, recent }) => {
    const hours = Number(range.value), daily = hours > 168, total = count(drops);
    const start = (t) => { const d = new Date(t); daily ? d.setHours(0, 0, 0, 0) : d.setMinutes(0, 0, 0); return d.getTime(); };
    const times = [];
    for (const d = new Date(start(Date.now() - hours * 3600e3)); d.getTime() <= Date.now(); daily ? d.setDate(d.getDate() + 1) : d.setTime(d.getTime() + 3600e3)) times.push(d.getTime());
    const index = new Map(times.map((t, i) => [t, i]));
    const chart = (title, ids, hint) => {
      const series = total.filter((c) => ids.includes(c.id)), values = times.map(() => series.map(() => 0));
      for (const [t, cause] of drops) { const i = index.get(start(t)), k = series.findIndex((c) => c.id === cause); if (i !== undefined && k >= 0) values[i][k]++; }
      const marks = [...new Set(restarts.map((t) => index.get(start(t))).filter((i) => i !== undefined))];
      return h('section', { class: 'panel' }, h('div', { class: 'head' }, h('div', {}, h('h2', {}, title), h('p', { class: 'muted small' }, hint)), legend(series)), stackChart({ label: title, times, daily, series, values, marks }));
    };
    const all = drops.length;
    fill(body, chart('Expected', ['left', 'kick', 'server'], 'Players who chose to leave, were kicked, or were online when the server closed.'), chart('Unexpected', ['timeout', 'lost'], 'Network trouble or a game that crashed. SixM cannot tell those two apart.'),
      h('section', { class: 'panel' }, h('h2', {}, 'In this period'), h('div', { class: 'totals' }, total.map((c) => h('div', {}, h('div', { class: `key s${c.slot}` }, c.label), h('div', { class: 'value' }, c.n.toLocaleString()), h('div', { class: 'muted small' }, all ? `${((100 * c.n) / all).toFixed(1)}%` : '–'))))),
      h('section', { class: 'panel' }, h('h2', {}, 'Latest unexpected drops'), table(['Player', 'What happened', ['Was online', 'num'], ['Time', 'num']], recent.map((e) => tr(e.identity ? h('button', { type: 'button', class: 'link', onclick: () => profile(e.identity) }, e.name) : e.name || 'Unknown', CAUSES.find(([id]) => id === e.cause)[1], { num: Number(e.detail) > 0 ? span(Number(e.detail)) : '–' }, { num: when(e.time) })), 'None in this period.')));
  }, (err) => fill(body, h('section', { class: 'panel' }, h('p', { class: 'empty' }, err.message))));
  load();
  return { title: 'Player drops', wide: true, el: [h('div', { class: 'head' }, h('h1', {}, 'Player drops'), range), body] };
}
