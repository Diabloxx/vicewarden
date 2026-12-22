import { S, can, online } from '/store.js';
import { act, ask, button, bytes, check, field, fill, get, h, plural, post, select, table, toast, tr, values, when } from '/ui.js';
import { editor } from '/editor.js';

const applied = (r) => r.message || (r.requiresRestart?.length ? 'Saved. Restart the server to use the change.' : 'Saved and applied');
export function settingsPage(tab = 'general') {
  const body = h('section', { class: 'panel' });
  const show = { general: generalTab, schedule: scheduleTab, launcher: launcherTab }[tab] || generalTab;
  show(body, tab).catch((err) => fill(body, h('p', { class: 'empty' }, err.message)));
  return { title: 'Settings', el: [h('h1', {}, 'Settings'), h('div', { class: 'tabs', role: 'tablist' }, [['general', 'General'], ['schedule', 'Schedule'], ['launcher', 'Launcher list']].map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => { location.hash = `#/settings/${id}`; } }, label))), body] };
}
async function generalTab(body) {
  const s = await get('settings');
  const form = h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); const v = values(form); act(form, () => post('settings', { ...v, maxPlayers: Number(v.maxPlayers) }).then((r) => { S.loadInfo(); return r; }), applied); } },
    field('Server name', h('input', { name: 'name', value: s.name, required: true, maxlength: 64 }), 'Shown in the launcher and in game.'),
    field('Description', h('textarea', { name: 'description', rows: 2, maxlength: 240, value: s.description })),
    h('div', { class: 'cols' }, field('Player slots', h('input', { name: 'maxPlayers', type: 'number', min: 1, max: 64, value: s.maxPlayers, required: true })), field('Maintenance message', h('input', { name: 'maintenanceMessage', value: s.maintenanceMessage, required: true, maxlength: 200 }), 'What players read when only staff can join.')),
    s.publicAddress !== undefined && field('Public address', h('input', { name: 'publicAddress', value: s.publicAddress, maxlength: 253, autocapitalize: 'none', placeholder: 'Detected when empty' }), 'The IP address or domain in the join details.'),
    check('Only accounts on the allowlist can join', { name: 'allowlist', checked: s.allowlist }),
    h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Save settings')));
  const on = S.state?.health?.server.maintenance;
  const maintenance = h('div', { class: 'note' }, on ? 'Maintenance mode is on. Only staff can join.' : 'Maintenance mode is off.', online() && button(on ? 'Turn off' : 'Turn on', (e) => act(e.target, () => post('server/maintenance', { on: !on }).then(async () => { S.state.health.server.maintenance = !on; await generalTab(body); }), on ? 'Maintenance mode is off' : 'Maintenance mode is on'), 'small'));
  fill(body, maintenance, form, h('p', { class: 'hint' }, S.info?.versions.service ? `The game port is ${s.port}. To change it, run sudo sixm set port on the server, which also updates the firewall.` : `The game port is ${s.port}. To change it, edit [network] port in server.toml and restart the server.`));
}
async function scheduleTab(body) {
  const s = await get('schedule');
  const form = h('form', { class: 'stack', onsubmit: (e) => {
    e.preventDefault();
    const v = values(form);
    act(form, () => post('schedule', { restarts: { enabled: v.rOn, times: v.times.split(/[\s,]+/).filter(Boolean), warnMinutes: Number(v.warn) }, backups: { enabled: v.bOn, time: v.bTime, keep: Number(v.keep) } }), 'Schedule saved');
  } },
  h('h2', {}, 'Daily restarts'), check('Restart the server every day', { name: 'rOn', checked: s.restarts.enabled }),
  h('div', { class: 'cols' }, field('Times', h('input', { name: 'times', value: s.restarts.times.join(', '), placeholder: '06:00, 18:00' }), 'Separate several times with commas.'), field('Warn players', select({ name: 'warn' }, [1, 5, 10, 15, 30].map((n) => [n, `${plural(n, 'minute')} before`]), s.restarts.warnMinutes))),
  h('h2', {}, 'Daily backups'), check('Back up the world every day', { name: 'bOn', checked: s.backups.enabled }),
  h('div', { class: 'cols' }, field('Time', h('input', { name: 'bTime', type: 'time', value: s.backups.time, required: true })), field('Backups to keep', h('input', { name: 'keep', type: 'number', min: 1, max: 60, value: s.backups.keep, required: true }), 'Only automatic backups are deleted.')),
  h('p', { class: 'hint' }, `Times use the server's time zone (${S.info?.timezone || 'local'}). Nothing runs while the server is stopped.`),
  h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Save schedule')));
  fill(body, form);
}
async function launcherTab(body) {
  const { registration: r } = await get('info');
  const form = h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); const v = values(form); act(form, () => post('registration', { id: v.id.trim(), key: v.key.trim() }).then(() => form.reset()), 'Saved. The server reports to sixm.win within a minute.'); } },
    field('Registration ID', h('input', { name: 'id', required: true, placeholder: 'srv_...', autocomplete: 'off' })), field('Registration key', h('input', { name: 'key', type: 'password', required: true, placeholder: 'sm1_...', autocomplete: 'off' }), 'Shown once on sixm.win. The panel does not show it again.'), h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Save registration')));
  fill(body, h('div', { class: 'note wrap' }, r ? r.message || r.state : 'This server is not registered, so the launcher does not list it. Players can still add it by address, port and TLS key.'),
    h('p', {}, 'Create a server on ', h('a', { href: 'https://sixm.win/developers/servers/new', target: '_blank', rel: 'noreferrer' }, 'sixm.win'), ', set its directory visibility to Public, then enter its ID and key here.'), form);
}
export function configPage(name = 'server.toml') {
  if (name !== 'gameplay.toml') name = 'server.toml';
  const body = h('section', { class: 'panel' });
  fileTab(body, name).catch((err) => fill(body, h('p', { class: 'empty' }, err.message)));
  return { title: 'Config editor', wide: true, el: [h('h1', {}, 'Config editor'), h('div', { class: 'tabs', role: 'tablist' }, ['server.toml', 'gameplay.toml'].map((id) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === name), onclick: () => { location.hash = `#/config/${id}`; } }, id))), body] };
}
async function fileTab(body, name) {
  const file = await get('config', { name });
  fill(body, h('p', { class: 'muted' }, name === 'server.toml' ? 'Checked and applied by the running server when you save. A file with mistakes is not kept.' : 'Gameplay, permissions and in-game owners. Checked when you save, used after the next restart.'),
    editor({ title: name, file, save: async (content, hash) => { toast(applied(await post('config', { name, content, hash }))); return (await get('config', { name })).hash; } }));
}


export function backupsPage() {
  const body = h('section', { class: 'panel' });
  const load = () => get('backups').then((rows) => fill(body, table(['Backup', 'Made', ['Size', 'num'], ''], rows.map((b) => tr(h('div', {}, h('span', { class: 'mono wrap' }, b.name), h('div', { class: 'small muted' }, b.kind === 'update' ? 'Made by SixM before an update. Restore by hand.' : b.name.startsWith('auto-') ? 'Automatic' : b.name.startsWith('before-restore-') ? 'Saved before a restore' : 'Manual')), when(b.time), { num: bytes(b.size) },
    can('backups.manage') && h('div', { class: 'row end nowrap' }, h('a', { class: 'button small', href: `/api/backups/download?${new URLSearchParams({ kind: b.kind, name: b.name })}` }, 'Download'), b.kind === 'world' && button('Restore', () => restore(b), 'small'), button('Delete', () => ask({ title: 'Delete this backup?', text: b.name, confirm: 'Delete backup', danger: true, submit: () => post('backups/delete', b).then(() => { load(); return 'Backup deleted'; }) }), 'small danger')))), 'No backups yet.')), (err) => fill(body, h('p', { class: 'empty' }, err.message)));
  const restore = (b) => ask({ title: 'Restore this backup?', confirm: 'Restore and restart', danger: true, text: `The server stops, and characters, money and vehicles go back to ${when(b.time)}. The current world is saved as a backup first. ${plural(S.state?.players.length || 0, 'player')} online.`, fields: [field('Type RESTORE to confirm', h('input', { name: 'sure', required: true, pattern: 'RESTORE', autocomplete: 'off' }))], submit: () => post('backups/restore', { name: b.name }).then((r) => { load(); return `World restored. The previous one is ${r.saved}`; }) });
  load();
  return { title: 'Backups', el: [h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Backups'), h('p', { class: 'muted' }, 'Copies of the world database: accounts, characters, money, vehicles and homes.')), button('Back up now', (e) => act(e.target, () => post('backups/create').then((r) => { load(); return r; }), (r) => `Saved ${r.name}`), 'primary')), body] };
}
