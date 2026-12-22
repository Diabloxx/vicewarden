import { S, can, online } from '/store.js';
import { act, ask, button, field, fill, get, h, money, plural, post, select, span, table, toast, tr, values, when } from '/ui.js';

const kick = (p) => ask({ title: `Kick ${p.name}`, confirm: 'Kick player', danger: true, fields: [field('Reason', h('input', { name: 'reason', maxlength: 200, placeholder: 'Optional' }))], submit: (v) => post('players/kick', { session: p.session, identity: p.identity, reason: v.reason }) });
const ACTIONS = { kick: 'Kicked', ban: 'Banned', unban: 'Ban lifted' };
const DURATIONS = [['1h', '1 hour'], ['6h', '6 hours'], ['1d', '1 day'], ['3d', '3 days'], ['7d', '1 week'], ['30d', '30 days'], ['', 'Permanent']];
export const ban = (p, done) => ask({
  title: p ? `Ban ${p.name}` : 'Ban an account', confirm: 'Ban', danger: true, text: p ? p.identity : 'Works for accounts that never joined.',
  fields: [!p && field('Account id', h('input', { name: 'identity', required: true, placeholder: 'sixm:sxm_0123456789' })), field('Length', select({ name: 'duration' }, DURATIONS, '1d')), field('Reason', h('input', { name: 'reason', required: true, maxlength: 200 }))],
  submit: (v) => post('bans/add', { identity: p ? p.identity : v.identity.trim(), duration: v.duration, reason: v.reason }).then((r) => { done?.(); return r; }),
});

export async function profile(identity) {
  let p;
  try { p = await get('player', { id: identity }); } catch (err) { return toast(err.message, true); }
  const now = S.state?.players.find((s) => s.identity === identity);
  const close = () => dialog.close();
  const dialog = h('dialog', { onclose: () => dialog.remove() }, h('div', { class: 'stack' }, h('div', {}, h('h2', {}, p.name), h('span', { class: 'mono muted' }, p.identity)),
    h('dl', { class: 'facts' }, h('dt', {}, 'Status'), h('dd', {}, now ? `Online for ${span(Date.now() - now.since)}` : 'Offline'), h('dt', {}, 'First joined'), h('dd', {}, when(p.created)), h('dt', {}, 'Last seen'), h('dd', {}, when(p.seen))),
    p.actions.length > 0 && h('div', { class: 'stack tight' }, h('h3', {}, 'History'), p.actions.map((a) => h('div', { class: 'small' }, h('span', { class: `act ${a.type}` }, ACTIONS[a.type]), ` ${when(a.time)} by ${a.author}${a.reason ? `: ${a.reason}` : ''}`))),
    p.characters.map((c) => h('div', { class: 'note' }, h('div', {}, h('strong', {}, c.name), c.state === 'retired' && ' (retired)', h('div', { class: 'small muted' }, `${span(c.playTime)} played · ${c.money.map((m) => `${money(m.balance)} ${m.kind}`).join(' · ') || 'no money'} · ${plural(c.vehicles.length, 'vehicle')}`)),
      can('economy') && online() && c.state === 'active' && button('Give money', () => { close(); grant(c); }, 'small'))),
    h('div', { class: 'row end' }, can('players.moderate') && now && button('Kick', () => { close(); kick(now); }), can('players.moderate') && online() && button('Ban', () => { close(); ban(p); }, 'danger'), button('Close', close))));
  document.body.append(dialog);
  dialog.showModal();
}
const grant = (c) => ask({ title: `Give money to ${c.name}`, confirm: 'Give money', text: 'Creates new money in the character\'s bank account.', fields: [field('Dollars', h('input', { name: 'dollars', type: 'number', min: 1, max: 1000000, step: 1, required: true })), field('Reason', h('input', { name: 'reason', required: true, maxlength: 100 }), 'Kept in the server\'s ledger.')], submit: (v) => post('money/grant', { character: c.id, dollars: Number(v.dollars), reason: v.reason }).then(() => `${money(v.dollars * 100)} given to ${c.name}`) });


const search = (placeholder, run) => { let wait; return h('input', { type: 'search', placeholder, 'aria-label': placeholder, oninput: () => { clearTimeout(wait); wait = setTimeout(run, 250); } }); };
const tile = (label, value) => h('div', { class: 'panel tile' }, h('div', { class: 'muted' }, label), h('div', { class: 'value' }, value));
const plus = (n) => `+${n.toLocaleString()}`;
const pager = (offset, total, go) => total > 50 && h('div', { class: 'row end' }, h('span', { class: 'muted small' }, `${offset + 1}–${Math.min(offset + 50, total)} of ${total.toLocaleString()}`), h('button', { type: 'button', class: 'small', disabled: !offset, onclick: () => go(offset - 50) }, 'Previous'), h('button', { type: 'button', class: 'small', disabled: offset + 50 >= total, onclick: () => go(offset + 50) }, 'Next'));

export function playersPage() {
  let offset = 0, sort = 'seen', up = false, asked = 0, last = null;
  const tiles = h('div', { class: 'tiles' }), list = h('section', { class: 'panel' });
  const q = search('Player, character or account id', () => { offset = 0; load(); });
  const by = (key, label, cls) => [h('button', { type: 'button', class: 'link sort', onclick: () => { up = sort === key ? !up : key === 'name'; sort = key; offset = 0; load(); } }, label, sort === key ? (up ? ' ▲' : ' ▼') : ''), cls];
  const draw = () => {
    const r = last, now = new Set((S.state?.players || []).map((p) => p.identity));
    fill(tiles, tile('Total players', r.stats.all.toLocaleString()), tile('Players last 24 h', r.stats.day.toLocaleString()), tile('New last 24 h', plus(r.stats.newDay)), tile('New last 7 days', plus(r.stats.newWeek)));
    fill(list, table([by('name', 'Name'), 'Account', by('played', 'Play time', 'num'), by('created', 'First joined', 'num'), by('seen', 'Last seen', 'num')], r.rows.map((p) => tr(h('span', { class: now.has(p.identity) ? 'status good' : '' }, h('button', { type: 'button', class: 'link', onclick: () => profile(p.identity) }, p.name || 'Unnamed'), now.has(p.identity) && h('span', { class: 'sr' }, ' (online)')), h('span', { class: 'mono' }, p.identity), { num: span(p.played) }, { num: when(p.created) }, { num: when(p.seen) })), q.value ? 'No player matches that.' : 'Nobody has joined yet.'), pager(offset, r.total, (n) => { offset = n; load(); }));
  };
  const load = async () => {
    const mine = ++asked;
    try { const r = await get('players', { q: q.value, offset, sort, up: up ? 1 : 0 }); if (mine === asked) { last = r; draw(); } }
    catch (err) { fill(list, h('p', { class: 'empty' }, err.message)); }
  };
  load();
  let count = S.state?.players.length;
  return { title: 'Players', el: [h('h1', {}, 'Players'), tiles, h('section', { class: 'panel' }, q), list], onState: () => { if (S.state.players.length !== count) { count = S.state.players.length; load(); } } };
}

export function historyPage(tab = 'actions') {
  if (tab !== 'bans') tab = 'actions';
  const body = h('div', { class: 'stack' });
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, [['actions', 'All actions'], ['bans', 'Active bans']].map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => { location.hash = `#/history/${id}`; } }, label)));
  const load = tab === 'bans' ? bansTab(body) : actionsTab(body);
  return { title: 'History', el: [h('div', { class: 'head' }, h('h1', {}, 'History'), can('players.moderate') && button('Ban an account', () => ban(null, load))), tabs, body] };
}
function actionsTab(body) {
  let offset = 0, asked = 0;
  const tiles = h('div', { class: 'tiles' }), list = h('section', { class: 'panel' });
  const again = () => { offset = 0; load(); };
  const q = search('Player, account, reason or action ID', again), type = select({ 'aria-label': 'Type', onchange: again }, [['', 'Any type'], ['kick', 'Kicks'], ['ban', 'Bans'], ['unban', 'Lifted bans']], ''), author = select({ 'aria-label': 'Admin', onchange: again }, [['', 'By any admin']], '');
  fill(body, tiles, h('section', { class: 'panel filters' }, q, type, author), list);
  const load = async () => {
    const mine = ++asked;
    try {
      const r = await get('actions', { q: q.value, type: type.value, author: author.value, offset });
      if (mine !== asked) return;
      const chosen = author.value;
      fill(author, [['', 'By any admin'], ...r.authors.map((a) => [a, a])].map(([v, label]) => h('option', { value: v, selected: v === chosen }, label)));
      fill(tiles, tile('Kicks', r.stats.kicks.toLocaleString()), tile('Kicks last 7 days', plus(r.stats.kicksWeek)), tile('Bans', r.stats.bans.toLocaleString()), tile('Bans last 7 days', plus(r.stats.bansWeek)));
      fill(list, table(['Action', 'Player', 'Reason', 'By', ['Time', 'num']], r.rows.map((a) => tr(h('div', {}, h('span', { class: `act ${a.type}` }, ACTIONS[a.type]), a.length && ` ${a.length}`, h('div', { class: 'mono muted' }, a.id)), h('button', { type: 'button', class: 'link', onclick: () => profile(a.identity) }, a.name || a.identity), h('span', { class: 'wrap' }, a.reason || '–'), a.author, { num: when(a.time) })), 'No kicks or bans yet. They appear here whether they are given in the panel, the console or the game.'), pager(offset, r.total, (n) => { offset = n; load(); }));
    } catch (err) { fill(list, h('p', { class: 'empty' }, err.message)); }
  };
  load();
  return load;
}
function bansTab(body) {
  const load = () => get('bans').then((rows) => fill(body, h('section', { class: 'panel' }, table(['Account', 'Reason', 'Until', ''], rows.map((b) => tr(h('span', { class: 'mono' }, b.identity), h('span', { class: 'wrap' }, b.reason.trim()), b.expires ? when(Date.parse(b.expires)) : 'Permanent', can('players.moderate') && h('div', { class: 'row end' }, button('Lift ban', (e) => act(e.target, () => post('bans/remove', { identity: b.identity }).then(load), 'Ban lifted'), 'small')))), 'No active bans.'))), (err) => fill(body, h('section', { class: 'panel' }, h('p', { class: 'empty' }, err.message))));
  load();
  return load;
}

export function allowlistPage() {
  const body = h('div', { class: 'stack' });
  const load = () => get('allowlist').then((r) => {
    const form = h('form', { class: 'row nowrap', onsubmit: (e) => { e.preventDefault(); act(form, () => post('allowlist/add', { identity: values(form).identity.trim() }).then(load), 'Added to the allowlist'); } }, h('input', { name: 'identity', required: true, placeholder: 'sixm:sxm_0123456789', 'aria-label': 'Account id' }), h('button', { type: 'submit', class: 'primary' }, 'Add'));
    const flip = async () => { await post('settings', { ...(await get('settings')), allowlist: !r.enforced }); await load(); S.loadInfo(); };
    fill(body, h('div', { class: `note ${r.enforced ? '' : 'warn'}` }, r.enforced ? 'The allowlist is on: only these accounts can join.' : 'The allowlist is off: anyone can join, and changes here have no effect yet.', can('config') && button(r.enforced ? 'Turn off' : 'Turn on', (e) => act(e.target, flip, r.enforced ? 'The allowlist is off' : 'The allowlist is on'), 'small')),
      h('section', { class: 'panel' }, h('h2', {}, plural(r.entries.length, 'allowed account')), can('access.manage') && form,
        table(['Account', 'Added', ''], r.entries.map((a) => tr(h('span', { class: 'mono' }, a.identity), when(Date.parse(a.added)), can('access.manage') && h('div', { class: 'row end' }, button('Remove', (e) => act(e.target, () => post('allowlist/remove', { identity: a.identity }).then(load), 'Removed'), 'small')))), 'No accounts on the list.')));
  }, (err) => fill(body, h('section', { class: 'panel' }, h('p', { class: 'empty' }, err.message))));
  load();
  return { title: 'Allowlist', el: [h('h1', {}, 'Allowlist'), body] };
}
