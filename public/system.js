import { S, can } from '/store.js';
import { act, ask, button, bytes, clock, field, fill, get, h, post, select, span, table, tr, values, when } from '/ui.js';

const broken = (el) => (err) => fill(el, h('p', { class: 'empty' }, err.message));
const PANEL_ROLES = [['moderator', 'Moderator'], ['admin', 'Admin'], ['owner', 'Owner, all permissions'], ['custom', 'Custom']];
const PERMISSIONS = [
  ['Players', '', [['players.kick', 'Kick'], ['players.ban', 'Ban and lift bans'], ['access.manage', 'Allowlist'], ['economy', 'Give money']]],
  ['Server', '', [['server.control', 'Start, stop, restart and update SixM'], ['resources.control', 'Start and stop resources'], ['announce', 'Send announcements'], ['settings', 'Settings and schedule'], ['backups.create', 'Make backups'], ['log', 'See the console and server log'], ['audit', 'See panel logs and diagnostics'], ['panel.update', 'Update ViceWarden']]],
  ['Full trust', 'Someone with one of these can take over the whole server.', [['console', 'Write in the console'], ['config', 'Config editor'], ['files', 'Edit resource files'], ['backups.manage', 'Restore and download backups'], ['operators', 'In-game staff'], ['users', 'Manage admins']]],
];
const passwordField = (hint, required = true) => field('Password', h('input', { name: 'password', type: 'password', required, minlength: 10, autocomplete: 'new-password' }), hint);
const sixmField = (value = '') => field('SixM account', h('input', { name: 'sixm', value, placeholder: 'sxm_0123456789', autocomplete: 'off' }), 'Optional. Shows who this is in game. It gives no in-game role.');

/** The role and a box for each permission. They follow each other: a role ticks its boxes, and other boxes make it "Custom". */
function accessFields({ roles, needs }, now) {
  const boxes = new Map(PERMISSIONS.flatMap(([, , list]) => list.map(([id]) => [id, h('input', { type: 'checkbox', checked: now.includes(id), disabled: !can(id) })])));
  const ticked = () => [...boxes].filter(([, box]) => box.checked).map(([id]) => id);
  const matching = () => { const t = ['view', ...ticked()]; return Object.keys(roles).find((r) => roles[r].length === t.length && roles[r].every((p) => t.includes(p))) || 'custom'; };
  const role = select({ onchange: () => { if (role.value !== 'custom') for (const [id, box] of boxes) box.checked = roles[role.value].includes(id); } }, PANEL_ROLES.filter(([id]) => id === 'custom' || roles[id].every(can)), matching());
  for (const [id, box] of boxes) box.addEventListener('change', () => {
    if (box.checked && needs[id]) boxes.get(needs[id]).checked = true;
    if (!box.checked) for (const [other, need] of Object.entries(needs)) if (need === id) boxes.get(other).checked = false;
    role.value = matching();
  });
  return { ticked, el: [field('Role', role), PERMISSIONS.map(([title, hint, list]) => h('fieldset', { class: 'permissions' }, h('legend', {}, title), hint && h('p', { class: 'hint' }, hint), list.map(([id, label]) => h('label', { class: 'check' }, boxes.get(id), label))))] };
}
export function adminsPage() {
  const body = h('section', { class: 'panel' }), staff = h('section', { class: 'panel' });
  let all;
  const count = (u) => u.permissions.filter((p) => p !== 'view').length, total = PERMISSIONS.flatMap(([, , list]) => list).length;
  const load = () => get('users').then((r) => { all = r; fill(body, h('div', { class: 'head' }, h('h2', {}, `All admins (${r.users.length})`), button('Add admin', add, 'primary')),
    table(['Username', 'SixM account', 'Role', 'Permissions', 'Last sign-in', ''], r.users.map((u) => { const me = u.name === S.me.name, mine = u.permissions.every(can); return tr(h('strong', {}, u.name), u.sixm ? h('span', { class: 'mono' }, u.sixm) : '–', u.role === 'owner' ? 'Owner' : PANEL_ROLES.find(([id]) => id === u.role)?.[1] || u.role, u.role === 'owner' ? 'All' : `${count(u)} of ${total}`, h('span', { class: 'time' }, when(u.lastLogin)), h('div', { class: 'row end nowrap' },
      mine && button(me ? 'Your account' : 'Edit', () => edit(u), 'small'), mine && !me && button('Delete', () => remove(u), 'small danger'))); }), '')); }, broken(body));
  const add = () => { const access = accessFields(all, all.roles.moderator.filter(can)); ask({ title: 'Add an admin', confirm: 'Add admin', wide: true, fields: [field('Username', h('input', { name: 'name', required: true, minlength: 3, maxlength: 24, autocomplete: 'off' })), passwordField('At least 10 characters. They can change it after signing in.'), sixmField(), access.el], submit: (v) => post('users/add', { ...v, permissions: access.ticked() }).then(() => { load(); return `${v.name} can sign in now`; }) }); };
  const edit = (u) => { const other = u.name !== S.me.name, access = other && accessFields(all, u.permissions); ask({ title: `Edit ${u.name}`, confirm: 'Save', wide: other, fields: [sixmField(u.sixm), other && passwordField('Leave empty to keep it. New permissions or a new password sign them out.', false), other && access.el], submit: (v) => post('users/update', { name: u.name, sixm: v.sixm, ...(other && { permissions: access.ticked() }), ...(v.password && { password: v.password }) }).then(() => { load(); return 'Saved'; }) }); };
  const remove = (u) => ask({ title: `Delete ${u.name}?`, text: 'They are signed out and lose access to the panel.', confirm: 'Delete admin', danger: true, submit: () => post('users/remove', { name: u.name }).then(() => { load(); return 'Deleted'; }) });
  load();
  operatorTab(staff).load().catch(broken(staff));
  return { title: 'Admins', el: [h('h1', {}, 'Admins'), body, staff] };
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
