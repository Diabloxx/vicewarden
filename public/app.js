// Sign-in, the frame around every page, the server controls and the live connection.
import { S, can, online } from '/store.js';
import { act, ask, button, field, fill, get, h, plural, post, select, span, values } from '/ui.js';
import { icon } from '/icons.js';
import { progress, showGuide } from '/guide.js';
import { dashboard, dropsPage } from '/insights.js';
import { allowlistPage, historyPage, playersPage, profile } from '/players.js';
import { consolePage, resourcesPage, serverLogPage } from '/live.js';
import { backupsPage, configPage, settingsPage } from '/settings.js';
import { actionLogPage, adminsPage, changePassword, diagnosticsPage, panelLogPage } from '/system.js';
import { WARNINGS, checkUpdates } from '/updates.js';

const app = document.getElementById('app');
let page = null, stream = null, controls, nav, main, roster, notice, shown = '';

// ---- sign in -----------------------------------------------------------------------------------
const brand = () => h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), h('span', {}, 'ViceWarden ', h('small', {}, 'for SixM')));
function gate(setup, server) {
  const form = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault();
    if (await act(form, () => post(setup ? 'setup' : 'login', values(form)))) boot();
  } },
  setup && progress(0), setup || !server ? h('h1', {}, setup ? 'Create your account' : 'Sign in') : h('div', {}, h('h1', {}, server), h('p', { class: 'muted' }, 'Sign in to continue')),
  setup && field('Setup PIN', h('input', { name: 'pin', required: true, inputmode: 'numeric', autocomplete: 'one-time-code' }), 'Shown in the terminal where the panel started or was installed.'),
  field('Username', h('input', { name: 'name', required: true, autocomplete: 'username', autocapitalize: 'none' })),
  field('Password', h('input', { name: 'password', type: 'password', required: true, minlength: setup ? 10 : undefined, autocomplete: setup ? 'new-password' : 'current-password' }), setup && 'At least 10 characters.'),
  h('button', { type: 'submit', class: 'primary' }, setup ? 'Create account' : 'Sign in'));
  fill(app, h('div', { class: 'gate' }, brand(), form));
  form.elements[0].focus();
}

// ---- server controls ---------------------------------------------------------------------------
let quietSince;
function describe() {
  const s = S.state;
  if (!s) return ['', 'Connecting'];
  if (s.busy) return ['warn', s.busy];
  const u = s.unit.active;
  if (online()) quietSince = undefined;
  if (u === 'active') return online() ? ['good', 'Online'] : ['warn', s.problem && s.time - (quietSince ??= s.time) > 30e3 ? 'Not answering' : 'Starting'];
  return u === 'failed' ? ['bad', 'Crashed'] : u === 'inactive' ? ['bad', 'Offline'] : ['warn', u];
}
const reason = () => field('Reason players see', h('input', { name: 'reason', maxlength: 150, placeholder: 'Optional' }));
const count = () => S.state.players.length;
const announce = () => ask({ title: 'Announce to everyone', confirm: 'Send announcement', fields: [field('Message', h('input', { name: 'message', required: true, maxlength: 250, autofocus: true }))], submit: (v) => post('announce', v).then(() => 'Announcement sent') });
const restart = () => ask({
  title: 'Restart the server', confirm: 'Restart',
  text: count() ? `${plural(count(), 'player')} online. They see the countdown in game.` : 'Nobody is online, so the server restarts right away.',
  fields: [field('When', select({ name: 'minutes' }, WARNINGS, count() ? 5 : 0)), reason()],
  submit: (v) => post('server/restart', { minutes: Number(v.minutes), reason: v.reason }).then((r) => (r.now ? 'Server restarted' : 'Countdown started')),
});
const stop = () => ask({ title: 'Stop the server', confirm: 'Stop server', danger: true, text: `Everyone is disconnected and nobody can join until you start it again. ${plural(count(), 'player')} online.`, fields: [reason()], submit: (v) => post('server/stop', v).then(() => 'Server stopped') });
const kickAll = () => ask({ title: 'Kick everyone', confirm: 'Kick everyone', danger: true, text: `${plural(count(), 'player')} online. They can join again right away.`, fields: [reason()], submit: (v) => post('players/kickall', v).then((r) => `${plural(r.kicked, 'player')} kicked`) });
const left = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

let drawn = '', version;
function drawControls() {
  version.textContent = [S.info?.versions.current && `SixM ${S.info.versions.current}`, S.panel && `ViceWarden ${S.panel.current}`].filter(Boolean).join(' · ');
  const v = S.info?.versions;
  notice.hidden = !((can('panel.update') && S.panel?.latest) || (can('server.control') && v?.latest && !v.pinned));
  const s = S.state, [tone, label] = describe(), up = s?.unit.active === 'active', busy = !!s?.busy, x = s?.health, may = can('server.control');
  const name = x?.server.name || S.info?.settings.name || 'SixM server', c = s?.countdown, next = s?.next;
  const facts = [['Server', label, tone], ['Uptime', x ? span(x.server.uptime_s * 1000) : '–'], ['Players', `${s?.players.length ?? 0} / ${x?.sessions.capacity ?? S.info?.settings.maxPlayers ?? '–'}`], ['Allowlist', S.info ? (S.info.settings.allowlist ? 'On' : 'Off') : '–'], ...(s?.unit.crashes ? [['Crash restarts', String(s.unit.crashes), 'warn']] : []), ['Maintenance', x ? (x.server.maintenance ? 'On' : 'Off') : '–', x?.server.maintenance ? 'warn' : '']];
  const wait = c ? `Restarting in ${left(c.at - Date.now())}` : next ? (next.skipped ? 'Cancelled' : `in ${span(next.at - Date.now())}`) : 'Not scheduled';
  document.title = `${online() ? `(${count()}) ` : ''}${page?.title || 'Panel'} · ${name}`;
  // Redrawing only on a change keeps keyboard focus on the buttons.
  const key = JSON.stringify([name, facts, wait, up, busy, next, !!c, online()]);
  if (key === drawn) return;
  drawn = key;
  const tool = (what, label, run, off, cls = '') => h('button', { type: 'button', class: `tool ${cls}`, title: label, 'aria-label': label, disabled: off, onclick: run }, icon(what));
  nav.querySelector('.server-name').textContent = name;
  fill(controls,
    (may || can('announce')) && h('div', { class: 'tools' },
      may && (up ? tool('power', 'Stop the server', stop, busy, 'danger') : tool('play', 'Start the server', (e) => act(e.currentTarget, () => post('server/start'), 'Server started'), busy || !s, 'primary')),
      may && tool('restart', 'Restart the server', restart, busy || !up || !!c), may && tool('kickall', 'Kick everyone', kickAll, busy || !online() || !count()), can('announce') && tool('announce', 'Announce', announce, !online())),
    h('dl', { class: 'badges' }, facts.map(([k, v, t]) => [h('dt', {}, k), h('dd', { class: t || '' }, v)])),
    h('div', { class: 'next' }, h('strong', {}, 'Next restart'), h('div', { class: c || (next && !next.skipped) ? 'soon' : 'muted' }, wait),
      h('div', { class: 'row' }, can('settings') && h('a', { class: 'button small', href: '#/settings/schedule' }, next ? 'Edit' : 'Set up'),
        may && (c ? button('Cancel', (e) => act(e.target, () => post('server/cancel'), 'Restart cancelled'), 'small') : next && button(next.skipped ? 'Restore' : 'Cancel', (e) => act(e.target, () => post('server/skip', { on: !next.skipped }), next.skipped ? 'The restart is back on' : 'That restart is skipped. Later ones stay.'), 'small')))));
}

// ---- player list -------------------------------------------------------------------------------
function makeRoster() {
  const total = h('div', { class: 'value' }), list = h('div', { class: 'roster' });
  const filter = h('input', { type: 'search', placeholder: 'Filter by name or ID', 'aria-label': 'Filter online players', oninput: () => draw() });
  let before = '';
  const draw = () => {
    const all = S.state?.players || [], q = filter.value.trim().toLowerCase(), rows = all.filter((p) => `${p.session} ${p.name} ${p.identity}`.toLowerCase().includes(q));
    const key = JSON.stringify([rows.map((p) => [p.session, p.name, Math.round(p.ping / 20)]), all.length, q, online()]);
    if (key === before) return;
    before = key;
    total.textContent = String(all.length);
    fill(list, rows.length ? rows.map((p) => h('button', { type: 'button', onclick: () => profile(p.identity) }, h('span', { class: 'id' }, p.session), h('span', { class: 'who' }, p.name || 'Joining'), h('span', { class: 'muted small' }, `${p.ping} ms`))) : h('p', { class: 'empty' }, all.length ? 'Nobody matches that.' : online() ? 'No players online.' : 'The server is not running.'));
  };
  return { el: h('aside', { class: 'right', 'aria-label': 'Online players' }, h('section', { class: 'panel count' }, h('span', { class: 'round' }, icon('users')), h('div', {}, total, h('div', { class: 'muted' }, 'Players'))), h('section', { class: 'panel' }, h('div', { class: 'keyed' }, filter, h('kbd', {}, 'Ctrl K')), list)), draw, filter };
}

// ---- frame -------------------------------------------------------------------------------------
const PAGES = [
  ['dashboard', 'Dashboard', 'view', dashboard, 'dashboard'], ['console', 'Live console', 'log', consolePage, 'console'], ['resources', 'Resources', 'view', resourcesPage, 'resources'], ['log', 'Server log', 'log', serverLogPage, 'eye'], ['config', 'Config editor', 'config', configPage, 'file'],
  ['players', 'Players', 'view', playersPage], ['history', 'History', 'view', historyPage], ['drops', 'Player drops', 'view', dropsPage], ['allowlist', 'Allowlist', 'view', allowlistPage], ['admins', 'Admins', 'users', adminsPage], ['settings', 'Settings', 'settings', settingsPage],
  ['backups', 'Backups', 'backups.create', backupsPage, 'system'], ['diagnostics', 'Diagnostics', 'audit', diagnosticsPage, 'system'], ['panel-log', 'Panel log', 'audit', panelLogPage, 'system'], ['actions', 'Action log', 'audit', actionLogPage, 'system'],
];
const allowed = () => PAGES.filter((p) => can(p[2]));
function route() {
  if (!S.me) return;
  if (location.hash !== shown && S.dirty() && !confirm('Discard your unsaved changes?')) { history.replaceState(null, '', shown || '#/dashboard'); return; }
  S.dirty = () => false;
  shown = location.hash;
  const [, id, arg] = location.hash.split('/');
  const entry = allowed().find((p) => p[0] === id) || PAGES[0];
  page?.close?.();
  page = entry[3](arg ? decodeURIComponent(arg) : undefined);
  main.className = page.wide ? 'wide' : '';
  fill(main, page.el);
  for (const a of app.querySelectorAll('nav a')) a.getAttribute('href') === `#/${entry[0]}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  app.querySelector('.system').classList.toggle('current', entry[4] === 'system');
  app.querySelector('.shell').classList.toggle('home', entry[0] === 'dashboard');
  closeMenus();
  drawControls();
  scrollTo(0, 0);
}
const closeMenus = (except) => { for (const d of app.querySelectorAll('details[open]')) if (d !== except) d.open = false; app.querySelector('.shell')?.classList.remove('open'); };
const shownInfo = () => { if (S.me && controls) drawControls(); page?.onInfo?.(); };
S.loadInfo = () => {
  // Apart from each other, so the panel can still be updated while the SixM server has a problem.
  if (can('panel.update')) get('panel').then((r) => { S.panel = r; shownInfo(); }, () => {});
  return get('info').then((r) => { S.info = r; shownInfo(); }, () => {});
};
function connect() {
  stream?.close();
  stream = new EventSource('/api/events');
  stream.addEventListener('state', (e) => {
    const before = S.state?.unit.active + S.state?.api + S.state?.busy;
    S.state = JSON.parse(e.data);
    drawControls(); roster.draw();
    page?.onState?.();
    if (before !== S.state.unit.active + S.state.api + S.state.busy) S.loadInfo();
  });
  let first = true;
  stream.addEventListener('log', (e) => {
    const lines = JSON.parse(e.data);
    if (first) { first = false; S.log = lines; page?.onLogReset?.(); } else { S.log.push(...lines); if (S.log.length > 2000) S.log.splice(0, 500); page?.onLog?.(lines); }
  });
  stream.addEventListener('event', (e) => page?.onEvent?.(JSON.parse(e.data)));
  stream.addEventListener('error', () => { first = true; const again = () => { if (stream?.readyState === EventSource.CLOSED) setTimeout(connect, 3000); }; get('me').then((r) => (r.user ? again() : signedOut()), again); });
}
function signedOut() { if (S.updating) return location.reload(); if (!S.me) return; S.me = null; stream?.close(); stream = null; page?.close?.(); page = null; S.dirty = () => false; document.querySelectorAll('dialog').forEach((d) => d.remove()); document.title = 'ViceWarden'; gate(false, S.info?.settings.name); }
async function boot() {
  let r;
  try { r = await get('me'); } catch { fill(app, h('div', { class: 'gate' }, brand(), h('p', { class: 'muted' }, 'The panel is not answering. Trying again.'))); return void setTimeout(boot, 3000); }
  if (!r.user) return gate(r.setup, r.server);
  S.me = r.user;
  if (r.guide && can('users')) return showGuide(app, brand, boot);
  const link = ([id, label, , , ic]) => h('a', { href: `#/${id}` }, ic && ic !== 'system' && icon(ic), label), pages = allowed(), system = pages.filter((p) => p[4] === 'system');
  main = h('main'); controls = h('section', { class: 'panel controls', 'aria-label': 'Server controls' }); roster = makeRoster(); version = h('p', { class: 'version' }); notice = h('a', { class: 'button small update', href: '#/dashboard', hidden: true, 'aria-label': 'Update available' }, 'Update', h('span', {}, ' available')); drawn = '';
  nav = h('section', { class: 'panel' }, h('strong', { class: 'server-name' }), h('nav', { 'aria-label': 'Server' }, pages.filter((p) => p[4] && p[4] !== 'system').map(link)));
  const menu = (cls, label, items) => h('details', { class: `menu ${cls}`, ontoggle: (e) => { if (e.target.open) for (const d of app.querySelectorAll('details[open]')) if (d !== e.target) d.open = false; } }, h('summary', {}, label, icon('down')), h('div', { class: 'items' }, items));
  fill(app, h('div', { class: 'shell' },
    h('header', { class: 'top' }, h('button', { type: 'button', class: 'burger tool', 'aria-label': 'Menu', onclick: () => app.querySelector('.shell').classList.toggle('open') }, icon('menu')), brand(),
      h('nav', { 'aria-label': 'Panel' }, pages.filter((p) => !p[4]).map(link), h('div', { class: 'system', hidden: !system.length }, menu('', 'System', system.map(link)))),
      notice, menu('account', S.me.name, [button('Change password', () => { closeMenus(); changePassword(); }), (can('server.control') || can('panel.update')) && button('Check for updates', () => { closeMenus(); checkUpdates(); }), button('Sign out', () => post('logout').finally(signedOut))])),
    h('div', { class: 'left' }, nav, controls, version), main, roster.el));
  shown = location.hash;
  route(); roster.draw();
  connect();
  S.loadInfo();
}
window.addEventListener('hashchange', route);
window.addEventListener('signed-out', signedOut);
window.addEventListener('click', (e) => { if (S.me && !e.target.closest('details')) for (const d of app.querySelectorAll('details[open]')) d.open = false; });
window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'k' && S.me && roster?.el.offsetParent) { e.preventDefault(); roster.filter.focus(); } });
setInterval(() => { if (S.me && S.state && controls) drawControls(); }, 1000);
setInterval(() => S.me && S.loadInfo(), 300e3);
boot();
