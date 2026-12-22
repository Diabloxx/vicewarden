import { S, can } from '/store.js';
import { act, ask, button, bytes, clock, field, fill, get, h, post, select, span, table, tr, values, when } from '/ui.js';

const broken = (el) => (err) => fill(el, h('p', { class: 'empty' }, err.message));
const PANEL_ROLES = [['owner', 'Owner'], ['admin', 'Admin'], ['moderator', 'Moderator']];
const roleName = (r) => PANEL_ROLES.find(([id]) => id === r)?.[1] || r;
const passwordField = (hint, required = true) => field('Password', h('input', { name: 'password', type: 'password', required, minlength: 10, autocomplete: 'new-password' }), hint);
const sixmField = (value = '') => field('SixM account', h('input', { name: 'sixm', value, placeholder: 'sxm_0123456789', autocomplete: 'off' }), 'Optional. Shows who this is in game. It gives no in-game role.');

export function adminsPage() {
  const body = h('section', { class: 'panel' }), staff = h('section', { class: 'panel' });
  const load = () => get('users').then((rows) => fill(body, h('div', { class: 'head' }, h('h2', {}, `All admins (${rows.length})`), button('Add admin', add, 'primary')),
    table(['Username', 'SixM account', 'Role', 'Last sign-in', ''], rows.map((u) => tr(h('strong', {}, u.name), u.sixm ? h('span', { class: 'mono' }, u.sixm) : '–', roleName(u.role), h('span', { class: 'time' }, when(u.lastLogin)), h('div', { class: 'row end nowrap' },
      button(u.name === S.me.name ? 'Your account' : 'Edit', () => edit(u), 'small'), u.name !== S.me.name && button('Delete', () => remove(u), 'small danger')))), '')), broken(body));
  const add = () => ask({ title: 'Add an admin', confirm: 'Add admin', fields: [field('Username', h('input', { name: 'name', required: true, minlength: 3, maxlength: 24, autocomplete: 'off' })), passwordField('At least 10 characters. They can change it after signing in.'), field('Role', select({ name: 'role' }, PANEL_ROLES, 'moderator')), sixmField()], submit: (v) => post('users/add', v).then(() => { load(); return `${v.name} can sign in now`; }) });
  const edit = (u) => ask({ title: `Edit ${u.name}`, confirm: 'Save', fields: [u.name !== S.me.name && field('Role', select({ name: 'role' }, PANEL_ROLES, u.role)), sixmField(u.sixm), u.name !== S.me.name && passwordField('Leave empty to keep it. A new password or role signs them out.', false)], submit: (v) => post('users/update', { name: u.name, sixm: v.sixm, ...(v.role && { role: v.role }), ...(v.password && { password: v.password }) }).then(() => { load(); return 'Saved'; }) });
  const remove = (u) => ask({ title: `Delete ${u.name}?`, text: 'They are signed out and lose access to the panel.', confirm: 'Delete admin', danger: true, submit: () => post('users/remove', { name: u.name }).then(() => { load(); return 'Deleted'; }) });
  load();
  operatorTab(staff).load().catch(broken(staff));
  return { title: 'Admins', el: [h('h1', {}, 'Admins'), body, staff,
    h('section', { class: 'panel' }, h('h2', {}, 'What each panel role can do'), h('dl', { class: 'facts' }, h('dt', {}, 'Moderator'), h('dd', {}, 'See the server, kick, ban, announce'), h('dt', {}, 'Admin'), h('dd', {}, 'Also start, stop and restart the server and resources, read the logs, manage the allowlist and make backups'), h('dt', {}, 'Owner'), h('dd', {}, 'Everything, including console commands, settings, files, money, restores and this page')))] };
}
function operatorTab(body) {
  const roles = [['owner', 'Owner'], ['admin', 'Admin'], ['developer', 'Developer'], ['moderator', 'Moderator'], ['viewer', 'Viewer']];
  const load = async () => {
    const rows = await get('operators');
    const form = h('form', { class: 'row nowrap', onsubmit: (e) => { e.preventDefault(); const v = values(form); act(form, () => post('operators/set', { id: v.id.trim(), role: v.role }).then(load), 'Role saved'); } }, h('input', { name: 'id', required: true, placeholder: 'sxm_0123456789', 'aria-label': 'Account id' }), select({ name: 'role', 'aria-label': 'Role' }, roles, 'moderator'), h('button', { type: 'submit' }, 'Set role'));
    fill(body, h('h2', {}, 'In-game staff'), h('p', { class: 'muted' }, 'These accounts can use staff commands in game, such as /kick and /ban. Panel sign-ins are separate.'), can('operators') && form,
      table(['Account', 'Role', 'Managed on', ''], rows.map((o) => tr(h('span', {}, o.name && `${o.name} `, h('span', { class: 'mono muted' }, o.id)), roles.find(([r]) => r === o.role)?.[1] || o.role, o.source === 'website' ? 'sixm.win' : 'This server', can('operators') && o.source !== 'website' && h('div', { class: 'row end' }, button('Remove', (e) => act(e.target, () => post('operators/remove', { id: o.id }).then(load), 'Role removed'), 'small')))), 'No in-game staff yet. Add your own account as owner.'));
  };
  return { load };
}

export function actionLogPage() {
  const body = h('section', { class: 'panel' });
  get('audit').then((rows) => fill(body, table(['Time', 'Who', 'What', 'Details'], rows.map((a) => tr(h('span', { class: 'small time' }, when(a.time)), a.user, h('span', { class: 'mono' }, a.action), h('span', { class: 'small wrap muted' }, a.detail))), 'Nothing yet.')), broken(body));
  return { title: 'Action log', el: [h('div', {}, h('h1', {}, 'Action log'), h('p', { class: 'muted' }, 'What admins and the schedule did in this panel.')), body] };
}
export function panelLogPage() {
  const out = h('div', { class: 'log', tabindex: 0, 'aria-label': 'Panel log' });
  const load = () => get('panellog').then((rows) => { fill(out, rows.map((l) => h('div', { class: l.level === 'error' ? 'error' : '' }, h('span', { class: 't' }, clock(l.time, true)), h('span', { class: 's' }, 'panel'), h('span', {}, l.text)))); out.scrollTop = out.scrollHeight; }, broken(out));
  load();
  return { title: 'Panel log', wide: true, el: [h('section', { class: 'terminal' }, h('div', { class: 'head bar' }, h('h1', {}, 'Panel log'), button('Refresh', load, 'small')), out)] };
}
export function diagnosticsPage() {
  const body = h('div', { class: 'split' });
  const facts = (title, rows) => h('section', { class: 'panel' }, h('h2', {}, title), h('dl', { class: 'facts' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', { class: 'mono wrap' }, v)])));
  const load = () => get('diagnostics').then(({ panel: p, host: o, server: s, processes }) => fill(body,
    facts('Panel', [['Version', p.version], ['Node.js', p.node], ['Uptime', span(p.uptime)], ['Runs SixM', p.mode === 'systemd' ? 'As a Linux service' : 'Itself'], ['Address', p.address], ['Folder', p.folder], ['Data', p.state], ['Records', bytes(p.records)], ['Admins', String(p.accounts)]]),
    facts('Machine', [['System', o.system], ['Name', o.name], ['User', o.user], ['Processor', o.cpu], ['Threads', String(o.threads)], ['CPU use', `${o.cpuUse.toFixed(0)}%`], ['Memory use', `${bytes(o.memory - o.memoryFree)} of ${bytes(o.memory)} (${Math.round(100 * (1 - o.memoryFree / o.memory))}%)`], ['Uptime', span(o.uptime)]]),
    facts('SixM server', [['Version', s.version || 'Unknown'], ['Game port', String(s.port ?? 'Unknown')], ['Folder', s.folder], ['Data', s.data], ['World database', bytes(s.world)]]),
    h('section', { class: 'panel' }, h('h2', {}, 'Processes'), table(['Process', ['Memory', 'num'], ['CPU', 'num']], processes.map((x) => tr(h('div', {}, x.name, x.pid && h('div', { class: 'mono muted' }, `ID ${x.pid}`)), { num: bytes(x.memory) }, { num: `${x.cpu.toFixed(1)}%` })), ''))), broken(body));
  load();
  return { title: 'Diagnostics', el: [h('div', { class: 'head' }, h('h1', {}, 'Diagnostics'), button('Refresh', (e) => act(e.target, load))), body] };
}
export const changePassword = () => ask({ title: 'Change your password', confirm: 'Change password', fields: [field('Current password', h('input', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' })), field('New password', h('input', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password' }), 'At least 10 characters.')], submit: (v) => post('password', v).then(() => 'Password changed') });
