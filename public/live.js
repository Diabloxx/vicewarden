import { S, can } from '/store.js';
import { act, button, bytes, check, clock, fill, get, h, post, span, table, toast, tr } from '/ui.js';
import { editor } from '/editor.js';
import { profile } from '/players.js';

const STATES = { started: ['good', 'Running'], stopped: ['', 'Stopped'], failed: ['bad', 'Failed'] };
export function resourcesPage(id) {
  if (id) return resourcePage(id);
  const body = h('section', { class: 'panel' }), search = h('input', { type: 'search', placeholder: 'Filter', 'aria-label': 'Filter resources', oninput: () => draw() });
  let rows = [];
  const run = (e, action, name) => act(e.target, () => post('resources/control', { action, id: name }).finally(load), action === 'refresh' ? 'Resource folder scanned' : `${name}: ${action} done`);
  const draw = () => fill(body, table(['Resource', 'Version', 'State', ['Memory', 'num'], ''], rows.filter((r) => r.id.includes(search.value.trim().toLowerCase())).map((r) => {
    const [tone, label] = STATES[r.state] || ['warn', r.state];
    return tr(h('a', { href: `#/resources/${r.id}` }, r.id), r.version, h('div', {}, h('span', { class: `status ${tone}` }, label), r.last_error && h('div', { class: 'small wrap muted' }, r.last_error)), { num: r.memory_bytes ? bytes(r.memory_bytes) : '–' },
      can('resources.control') && h('div', { class: 'row end nowrap' }, r.state === 'started' ? [button('Restart', (e) => run(e, 'restart', r.id), 'small'), button('Stop', (e) => run(e, 'stop', r.id), 'small danger')] : button('Start', (e) => run(e, 'start', r.id), 'small')));
  }), 'No resource matches that.'));
  const load = () => get('resources').then((r) => { rows = r; draw(); }, (err) => fill(body, h('p', { class: 'empty' }, err.message)));
  load();
  return { title: 'Resources', el: [h('div', { class: 'head' }, h('h1', {}, 'Resources'), h('div', { class: 'row nowrap' }, search, can('resources.control') && button('Scan for new', (e) => run(e, 'refresh')))), body] };
}
function resourcePage(id) {
  const about = h('section', { class: 'panel' }), files = h('section', { class: 'panel' }), list = (a) => (a?.length ? a.join(', ') : 'None');
  const load = () => get('resource', { id }).then((r) => fill(about, h('dl', { class: 'facts' }, h('dt', {}, 'State'), h('dd', {}, h('span', { class: `status ${(STATES[r.state] || ['warn'])[0]}` }, (STATES[r.state] || [0, r.state])[1])), h('dt', {}, 'Version'), h('dd', {}, r.version), h('dt', {}, 'Depends on'), h('dd', {}, list(r.dependencies)), h('dt', {}, 'Used by'), h('dd', {}, list(r.dependents)), h('dt', {}, 'Permissions'), h('dd', { class: 'wrap' }, list(r.permissions_granted)), r.permissions_missing?.length > 0 && [h('dt', {}, 'Not granted'), h('dd', { class: 'wrap' }, `${list(r.permissions_missing)} (add them to [grants] in gameplay.toml)`)], r.last_error && [h('dt', {}, 'Last error'), h('dd', { class: 'wrap' }, r.last_error)])), (err) => fill(about, h('p', { class: 'empty' }, err.message)));
  const listFiles = () => get('files', { id }).then((rows) => fill(files, h('h2', {}, 'Files'), table(['File', ['Size', 'num']], rows.map((f) => tr(f.editable ? h('button', { type: 'button', class: 'link mono', onclick: () => open(f.path) }, f.path) : h('span', { class: 'mono' }, f.path), { num: bytes(f.size) })), 'This folder is empty.')), (err) => fill(files, h('p', { class: 'empty' }, err.message)));
  const open = async (path) => {
    try {
      const f = await get('file', { id, path });
      fill(files, editor({ title: path, file: f, back: listFiles, save: async (content, hash) => {
        const r = await post('file', { id, path, content, hash });
        toast(r.ok ? 'Saved. Restart the resource to use it.' : `Saved, but the check found problems:\n${r.check}`, !r.ok);
        return r.hash;
      } }));
    } catch (err) { toast(err.message, true); }
  };
  load();
  if (can('files')) listFiles();
  return { title: id, el: [h('div', { class: 'head' }, h('div', {}, h('a', { href: '#/resources', class: 'small' }, 'All resources'), h('h1', {}, id)), can('resources.control') && button('Restart resource', (e) => act(e.target, () => post('resources/control', { action: 'restart', id }).finally(load), `${id} restarted`), 'primary')), about, can('files') && files] };
}


const TEXTS = {
  admit: (d) => `Connection ${d.session} accepted (game ${d.release})`, join: (d) => `Player ${d.session} joined`, login: (d) => `Player ${d.session} is playing ${d.character}${d.resumed ? ' (reconnected)' : ''}`,
  cleanup: (d) => `Connection ${d.session} closed${d.graceful ? '' : ' without goodbye'}`, kick: (d) => `Player ${d.session} kicked: ${d.reason ?? ''}`, reject: (d) => (d.detail ? `Connection refused: ${d.detail}` : `Connection ended by the server (code ${d.reason})`),
  announce: (d) => `Announcement: ${d.text}`, listen: (d) => `Listening on port ${d.port}`, gameplay_ready: (d) => `World ready, ${d.resources} resources`, resource_log: (d) => String(d.message).replaceAll('\t', ' '), console: (d) => d.output,
};
function logLine(l) {
  const d = l.data;
  let text = l.text ?? '', source = '', level = '';
  if (l.cmd) { text = l.cmd; source = S.me.name; level = 'cmd'; } else if (d) {
    const { event, ...rest } = d;
    source = d.resource || event || '';
    text = TEXTS[event]?.(d) ?? Object.entries(rest).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join('  ');
    level = /error|critical|failed/.test(`${d.level} ${event}`) ? 'error' : /warn|reject|refused/.test(`${d.level} ${event}`) ? 'warning' : '';
  }
  return { search: `${source} ${text}`.toLowerCase(), level, build: () => h('div', { class: level }, h('span', { class: 't' }, clock(l.time, true)), h('span', { class: 's', title: source }, source), h('span', {}, text)) };
}
const sent = [];
const SAVED = 'panel.saved-commands';
const savedCommands = () => { try { return JSON.parse(localStorage.getItem(SAVED)) || []; } catch { return []; } };
const plainLine = (l) => { const x = logLine(l).build(); return [...x.children].map((c) => c.textContent).join('  '); };
export function consolePage() {
  const out = h('div', { class: 'log', tabindex: 0, 'aria-label': 'Server log' });
  const filter = h('input', { type: 'search', placeholder: 'Filter', 'aria-label': 'Filter log', oninput: () => all() }), problems = h('input', { type: 'checkbox', onchange: () => all() });
  const keep = (x) => (!problems.checked || x.level === 'error' || x.level === 'warning') && x.search.includes(filter.value.trim().toLowerCase());
  const add = (lines) => {
    const stick = out.scrollHeight - out.scrollTop - out.clientHeight < 60;
    out.append(...lines.map(logLine).filter(keep).map((x) => x.build()));
    while (out.childElementCount > 1500) out.firstChild.remove();
    if (stick) out.scrollTop = out.scrollHeight;
  };
  const all = () => { out.replaceChildren(); add(S.log); out.scrollTop = out.scrollHeight; };
  let at = sent.length;
  const line = h('input', { name: 'line', 'aria-label': 'Console command', placeholder: 'Type a command, for example help', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', onkeydown: (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    at = Math.max(0, Math.min(sent.length, at + (e.key === 'ArrowUp' ? -1 : 1)));
    line.value = sent[at] || '';
  } });
  const form = h('form', { class: 'prompt', onsubmit: async (e) => {
    e.preventDefault();
    const v = line.value.trim();
    if (!v) return;
    sent.push(v); at = sent.length; line.value = '';
    const local = (x) => { const l = { time: Date.now(), ...x }; S.log.push(l); add([l]); };
    local({ cmd: v });
    try { const r = await post('console', { line: v }); if (r.message) local({ text: r.message }); } catch (err) { local({ data: { event: 'error', level: 'error', message: err.message } }); }
    out.scrollTop = out.scrollHeight;
  } }, line, h('button', { type: 'submit' }, 'Send'));
  const download = () => {
    const url = URL.createObjectURL(new Blob([S.log.map((l) => `${new Date(l.time).toISOString()} ${plainLine(l).replace(/^\S+\s+/, '')}`).join('\n')], { type: 'text/plain' }));
    h('a', { href: url, download: `console-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.log` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const saved = () => {
    const list = h('div', { class: 'stack tight' }), dialog = h('dialog', { onclose: () => dialog.remove() });
    const keepAll = (next) => { localStorage.setItem(SAVED, JSON.stringify(next)); draw(); };
    const draw = () => { const all = savedCommands(); fill(list, all.length ? all.map((c) => h('div', { class: 'row nowrap' }, h('button', { type: 'button', class: 'grow mono left', onclick: () => { line.value = c; dialog.close(); line.focus(); } }, c), button('Remove', () => keepAll(all.filter((x) => x !== c)), 'small'))) : h('p', { class: 'empty' }, 'No saved commands yet.')); };
    const add = h('form', { class: 'row nowrap', onsubmit: (e) => { e.preventDefault(); const v = add.elements.command.value.trim(); if (v) keepAll([...new Set([...savedCommands(), v])]); add.reset(); } }, h('input', { name: 'command', 'aria-label': 'Command to save', placeholder: 'Command', value: line.value }), h('button', { type: 'submit' }, 'Save'));
    draw();
    dialog.append(h('div', { class: 'stack' }, h('h2', {}, 'Saved commands'), h('p', { class: 'muted' }, 'Choose one to put it in the command line. They are kept in this browser.'), list, add, h('div', { class: 'row end' }, button('Close', () => dialog.close()))));
    document.body.append(dialog);
    dialog.showModal();
  };
  setTimeout(all);
  return { title: 'Live console', wide: true, el: [h('section', { class: 'terminal' }, h('div', { class: 'head bar' }, h('h1', {}, 'Live console'), h('div', { class: 'row' }, h('label', { class: 'check' }, problems, 'Problems only'), filter, can('console') && button('Saved', saved, 'small'), button('Clear', () => out.replaceChildren(), 'small'), button('Download', download, 'small'))), out, can('console') && form)], onLog: add, onLogReset: all };
}

// ---- server log --------------------------------------------------------------------------------
const KINDS = [['join', 'Joins'], ['leave', 'Leaves'], ['refused', 'Refused joins'], ['announce', 'Announcements'], ['server', 'Starts and stops'], ['resource', 'Resource failures']];
const WHY = { left: 'left the game', kick: 'was kicked', server: 'was disconnected, the server closed', timeout: 'timed out', lost: 'lost connection or crashed' };
const eventText = (e) => {
  const who = h('button', { type: 'button', class: 'link', disabled: !e.identity, onclick: () => profile(e.identity) }, e.name || `Player ${e.session}`);
  if (e.kind === 'join') return [who, ` joined${e.detail && e.detail !== e.name ? ` as ${e.detail}` : ''}`, e.identity && h('span', { class: 'muted' }, ` ${e.identity}`)];
  if (e.kind === 'leave') return [who, ` ${WHY[e.cause] || 'left'}`, Number(e.detail) > 0 && h('span', { class: 'muted' }, ` after ${Number(e.detail) < 60000 ? `${Math.round(Number(e.detail) / 1000)} s` : span(Number(e.detail))}`)];
  if (e.kind === 'refused') return ['Refused: ', e.detail];
  return [e.kind === 'announce' ? 'Announcement: ' : '', e.detail];
};
export function serverLogPage() {
  const on = new Set(KINDS.map(([k]) => k)), out = h('div', { class: 'log events', tabindex: 0, 'aria-label': 'Server log' });
  let rows = [], asked = 0;
  const older = button('View older', (e) => act(e.target, async () => { const more = await load(rows[0]?.id); rows = [...more, ...rows]; draw(false); if (more.length < 200) older.disabled = true; }), 'small');
  const load = (before = 0) => (on.size ? get('serverlog', { kinds: [...on].join(','), before }) : []);
  const draw = (bottom = true) => {
    const first = out.scrollHeight - out.scrollTop;
    let day = '';
    fill(out, rows.length ? rows.map((e) => { const d = new Date(e.time).toLocaleDateString([], { dateStyle: 'full' }); return [d !== day && h('div', { class: 'day' }, day = d), h('div', { class: e.kind }, h('span', { class: 't' }, clock(e.time, true)), h('span', {}, eventText(e)))]; }) : h('p', { class: 'empty' }, 'Nothing here yet. Joins, leaves and server starts appear as they happen.'));
    out.scrollTop = bottom ? out.scrollHeight : out.scrollHeight - first;
  };
  const refresh = async () => { const mine = ++asked; try { const r = await load(); if (mine === asked) { rows = r; older.disabled = r.length < 200; draw(); } } catch (err) { fill(out, h('p', { class: 'empty' }, err.message)); } };
  refresh();
  return { title: 'Server log', wide: true, el: [h('div', { class: 'with-filters' }, h('section', { class: 'panel' }, h('h1', {}, 'Server log'), h('fieldset', { class: 'plain' }, h('legend', {}, 'Show'), KINDS.map(([k, label]) => check(label, { checked: true, onchange: (e) => { e.target.checked ? on.add(k) : on.delete(k); refresh(); } }))), older, h('p', { class: 'hint' }, 'Kept for 90 days.')), out)],
    onEvent: (e) => { if (on.has(e.kind)) { const stick = out.scrollHeight - out.scrollTop - out.clientHeight < 60; rows.push(e); rows.sort((a, b) => a.time - b.time || a.id - b.id); draw(stick); } } };
}
