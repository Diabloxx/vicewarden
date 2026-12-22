// ViceWarden: HTTP server and routes. No dependencies; needs Node 22.13 or newer.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { addresses, isPrivate } from './lib/network.js';
import { env } from './lib/env.js';
import { HttpError, fail, text } from './lib/util.js';
import * as auth from './lib/auth.js';
import * as sixm from './lib/sixm.js';
import * as world from './lib/world.js';
import * as ops from './lib/ops.js';
import * as guide from './lib/guide.js';
import * as panel from './lib/panel-update.js';
import * as records from './lib/records.js';
import { diagnostics, panelLog } from './lib/diagnostics.js';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) { console.error(`The panel needs Node.js 22.13 or newer. This is ${process.versions.node}.`); process.exit(1); }
process.umask(0o077);

const DURATION = /^[1-9]\d{0,3}[mhd]$/;
const identity = (v) => (typeof v === 'string' && /^[a-z]{2,16}:[A-Za-z0-9_.-]{1,64}$/.test(v) ? v : fail(400, 'Use an account id such as sixm:sxm_0123456789'));
const account = (v) => (typeof v === 'string' && /^sxm_[0-9a-z]{10}$/.test(v) ? v : fail(400, 'Use an account id such as sxm_0123456789'));
const result = (d) => ({ message: d.message.trim(), result: d.result });
const minutes = (v) => (Number.isInteger(v) ? v * 60 : fail(400, 'Choose a delay'));

/** Session numbers start over after a restart, so make sure the number still is the player the admin clicked. */
async function sessionOf({ session, identity: id }) {
  const { sessions } = await sixm.api.get('sessions');
  return sessions.find((s) => s.session_id === String(session) && s.identity === id) || fail(409, 'That player is no longer online');
}

// 'METHOD /path': [permission, handler({ body, query, user, req, res }), audit action or none]
const routes = {
  'GET /api/state': ['view', () => ops.state],
  'GET /api/history': ['view', () => ops.getHistory()],
  'GET /api/info': ['view', async () => {
    const [join, versions, registration, settings] = await Promise.all([world.joinInfo(), world.versions(), world.registration(), world.readSettings()]);
    return { join, versions: { ...versions, problem: ops.updateProblem }, registration, settings, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }],

  'POST /api/server/start': ['server.control', () => ops.power('start'), 'server.start'],
  'POST /api/server/stop': ['server.control', ({ body }) => ops.power('stop', text(body.reason, 'Reason', { max: 150 })), 'server.stop'],
  'POST /api/server/restart': ['server.control', ({ body, user }) => ops.restartIn(minutes(body.minutes), body.reason, user.name), 'server.restart'],
  'POST /api/server/cancel': ['server.control', () => ops.cancelCountdown(), 'server.restart.cancel'],
  'POST /api/server/skip': ['server.control', ({ body }) => ops.skipNext(body.on === true), 'server.restart.skip'],
  'POST /api/server/maintenance': ['server.control', async ({ body }) => result(await sixm.command(body.on ? 'maintenance on' : 'maintenance off')), 'server.maintenance'],
  'POST /api/server/check': ['server.control', () => world.versions(true)],
  'POST /api/server/update': ['server.control', async ({ body, user }) => {
    const v = await world.versions(true);
    if (v.pinned) fail(409, `This server is set to stay on SixM ${v.pinned}, in /etc/sixm/sixm.env`);
    if (!v.latest) fail(409, `SixM ${v.current} is the newest version`);
    return { version: v.latest, ...(await ops.restartIn(minutes(body.minutes), `Update to SixM ${v.latest}`, user.name, { updating: true })) };
  }, 'server.update'],
  'POST /api/announce': ['announce', async ({ body }) => result(await sixm.command('announce', text(body.message, 'Message', { min: 1, max: 250 }))), 'announce'],

  'GET /api/players': ['view', ({ query }) => world.players(text(query.get('q') || '', 'Search', { max: 60 }), Math.max(0, Math.min(1e6, parseInt(query.get('offset')) || 0)), query.get('sort') || 'seen', query.get('up') === '1')],
  'GET /api/player': ['view', ({ query }) => { const id = identity(query.get('id')); return { ...world.player(id), actions: records.actionsFor(id) }; }],
  'POST /api/players/kick': ['players.kick', async ({ body, user }) => {
    const s = await sessionOf(body), reason = text(body.reason, 'Reason', { max: 200 });
    const r = result(await sixm.command('kick', s.session_id, ...(reason ? [reason] : [])));
    records.action({ type: 'kick', identity: s.identity, name: s.name, reason, author: user.name });
    return r;
  }, 'player.kick'],
  'POST /api/players/kickall': ['server.control', async ({ body }) => {
    const reason = text(body.reason, 'Reason', { max: 200 }), { sessions } = await sixm.api.get('sessions');
    const done = await Promise.allSettled(sessions.map((s) => sixm.command('kick', s.session_id, ...(reason ? [reason] : []))));
    return { kicked: done.filter((d) => d.status === 'fulfilled').length };
  }, 'player.kickall'],
  'GET /api/actions': ['view', ({ query }) => records.actions({ q: text(query.get('q') || '', 'Search', { max: 60 }), type: query.get('type') || '', author: query.get('author') || '', offset: Math.max(0, Math.min(1e6, parseInt(query.get('offset')) || 0)) })],
  'GET /api/drops': ['view', ({ query }) => records.drops(Date.now() - Math.max(1, Math.min(90 * 24, parseInt(query.get('hours')) || 24)) * 3600e3)],
  'GET /api/serverlog': ['log', ({ query }) => records.events({ kinds: query.has('kinds') ? query.get('kinds').split(',') : undefined, before: Math.max(0, parseInt(query.get('before')) || 0) })],
  'GET /api/diagnostics': ['audit', () => diagnostics()],
  'GET /api/panellog': ['audit', () => panelLog()],
  'GET /api/bans': ['view', async () => (await sixm.command('ban list')).result.bans],
  'POST /api/bans/add': ['players.ban', async ({ body, user }) => {
    const id = identity(body.identity), reason = text(body.reason, 'Reason', { min: 1, max: 200 });
    if (body.duration && !DURATION.test(body.duration)) fail(400, 'Durations look like 30m, 12h or 7d');
    // The server reads the first value as a duration when it looks like one.
    if (!body.duration && /^\d+[smhd]$/.test(reason)) fail(400, 'Write a reason, not a duration');
    const r = result(await sixm.command('ban add', id, ...(body.duration ? [body.duration] : []), reason));
    records.action({ type: 'ban', identity: id, name: world.nameOf(id), reason, length: body.duration || '', author: user.name });
    return r;
  }, 'player.ban'],
  'POST /api/bans/remove': ['players.ban', async ({ body, user }) => {
    const id = identity(body.identity), r = result(await sixm.command('ban remove', id));
    records.action({ type: 'unban', identity: id, name: world.nameOf(id), author: user.name });
    return r;
  }, 'player.unban'],

  'GET /api/allowlist': ['view', async () => (await sixm.command('allowlist list')).result],
  'POST /api/allowlist/add': ['access.manage', async ({ body }) => result(await sixm.command('allowlist add', identity(body.identity))), 'allowlist.add'],
  'POST /api/allowlist/remove': ['access.manage', async ({ body }) => result(await sixm.command('allowlist remove', identity(body.identity))), 'allowlist.remove'],
  'GET /api/operators': ['view', async () => (await sixm.command('operator list')).result.operators],
  'POST /api/operators/set': ['operators', async ({ body }) => {
    if (!['owner', 'admin', 'developer', 'moderator', 'viewer'].includes(body.role)) fail(400, 'Unknown role');
    return { message: await sixm.consoleLine(`operator set ${account(body.id)} ${body.role}`) };
  }, 'operator.set'],
  'POST /api/operators/remove': ['operators', async ({ body }) => ({ message: await sixm.consoleLine(`operator remove ${account(body.id)}`) }), 'operator.remove'],
  'POST /api/money/grant': ['economy', async ({ body }) => {
    if (typeof body.character !== 'string' || !/^[0-9a-f-]{36}$/.test(body.character)) fail(400, 'Unknown character');
    if (!Number.isInteger(body.dollars) || body.dollars < 1 || body.dollars > 1e6) fail(400, 'Enter 1 to 1,000,000 dollars');
    return result(await sixm.command('gameplay grant', body.character, 'USD', body.dollars * 100, text(body.reason, 'Reason', { min: 1, max: 100 })));
  }, 'money.grant'],

  'GET /api/resources': ['view', async () => (await sixm.api.get('resources')).resources],
  'GET /api/resource': ['view', async ({ query }) => (await sixm.command('resource info', world.resourceId(query.get('id')))).result],
  'POST /api/resources/control': ['resources.control', async ({ body }) => {
    if (body.action === 'refresh') return result(await sixm.command('resource refresh'));
    if (!['start', 'stop', 'restart'].includes(body.action)) fail(400, 'Unknown action');
    return result(await sixm.command(`resource ${body.action}`, world.resourceId(body.id)));
  }, 'resource'],
  'GET /api/files': ['files', ({ query }) => world.listFiles(query.get('id'))],
  'GET /api/file': ['files', ({ query }) => world.readFile(query.get('id'), query.get('path'))],
  'POST /api/file': ['files', ({ body }) => world.writeFile(body.id, body), 'file.save'],

  'POST /api/console': ['console', async ({ body, user }) => { const r = result(await sixm.commandLine(body.line)); records.fromCommand(body.line, user.name); return r; }, 'console'],

  'GET /api/settings': ['settings', () => world.readSettings()],
  'POST /api/settings': ['settings', ({ body }) => world.writeSettings(body), 'settings.save'],
  'POST /api/registration': ['settings', ({ body }) => world.saveRegistration(body), 'registration.save'],
  'GET /api/guide': ['view', () => guide.status()],
  'POST /api/guide/install': ['users', ({ body }) => guide.install(body), 'server.install'],
  'POST /api/guide/look': ['users', ({ body }) => guide.look(body)],
  'POST /api/guide/join': ['users', ({ body }) => guide.join(body), 'server.join'],
  'POST /api/guide/reset': ['users', () => guide.reset()],
  'POST /api/guide/finish': ['users', () => guide.finish()],
  'GET /api/config': ['config', ({ query }) => world.readConfig(query.get('name'))],
  'POST /api/config': ['config', ({ body }) => world.writeConfig(body.name, body), 'config.save'],
  'GET /api/schedule': ['view', () => ops.settings],
  'POST /api/schedule': ['settings', ({ body }) => ops.saveSettings(body), 'schedule.save'],

  'GET /api/backups': ['backups.create', () => world.listBackups()],
  'POST /api/backups/create': ['backups.create', async () => ({ name: await world.createBackup() }), 'backup.create'],
  'POST /api/backups/delete': ['backups.manage', ({ body }) => world.deleteBackup(body.kind, body.name), 'backup.delete'],
  'POST /api/backups/restore': ['backups.manage', async ({ body }) => ({ saved: await ops.whileBusy('Restoring a backup', () => world.restoreBackup(body.name)) }), 'backup.restore'],
  'GET /api/backups/download': ['backups.manage', async ({ query, res, user }) => {
    const b = await world.backupFile(query.get('kind'), query.get('name'));
    await ops.audit(user.name, 'backup.download', b.name);
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': b.size, 'Content-Disposition': `attachment; filename="${b.name}"` });
    createReadStream(b.file).on('error', () => res.destroy()).pipe(res);
    return STREAMED;
  }],

  'GET /api/panel': ['panel.update', () => panel.status()],
  'POST /api/panel/check': ['panel.update', () => panel.checkNow()],
  'POST /api/panel/update': ['panel.update', () => panel.update({ players: ops.state.players.length, busy: (job) => ops.whileBusy('Updating the panel', job) }), 'panel.update'],
  'GET /api/audit': ['audit', () => ops.readAudit()],
  'GET /api/users': ['users', () => ({ users: auth.listUsers(), roles: auth.ROLES, needs: auth.NEEDS })],
  'POST /api/users/add': ['users', ({ body, user }) => auth.addUser(user, body), 'user.add'],
  'POST /api/users/update': ['users', ({ body, user }) => auth.updateUser(user, body), 'user.update'],
  'POST /api/users/remove': ['users', ({ body, user }) => auth.removeUser(user, body), 'user.remove'],
  'POST /api/password': ['view', ({ req, res, body, user }) => auth.changePassword(req, res, user, body), 'user.password'],
  'GET /api/events': ['view', events],
};

const STREAMED = Symbol('streamed');
const HEADERS = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

/** Live state for everyone, log lines for those who may read the console. Ends when the sign-in does. */
function events({ req, res, user }) {
  res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  const canLog = user.permissions.includes('log');
  const onState = (s) => { const now = auth.currentUser(req); if (!now || now.permissions.join() !== user.permissions.join()) return res.end(); send('state', s); };
  const onLog = (l) => send('log', [l]);
  send('state', ops.state);
  const onEvent = (e) => send('event', e);
  if (canLog) { send('log', sixm.recentLog()); sixm.bus.on('log', onLog); sixm.bus.on('event', onEvent); }
  sixm.bus.on('state', onState);
  res.on('close', () => { sixm.bus.off('state', onState); sixm.bus.off('log', onLog); sixm.bus.off('event', onEvent); });
  return STREAMED;
}

// Passwords and file contents never reach the audit log.
const describe = (body) => Object.entries(body).filter(([k]) => !['password', 'current', 'pin', 'content', 'hash', 'key', 'restarts', 'backups'].includes(k)).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ');

async function readBody(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) fail(415, 'Send JSON');
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 3 << 20) fail(413, 'Request too large'); chunks.push(c); }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { fail(400, 'Not valid JSON'); }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : fail(400, 'Not valid JSON');
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (req.headers['x-panel'] !== '1') fail(403, 'Request refused');
  if (origin) { let host; try { host = new URL(origin).host; } catch { /* "null" */ } if (host !== req.headers.host) fail(403, 'Request refused'); }
}

async function handleApi(req, res, url) {
  const post = req.method === 'POST';
  if (post) sameOrigin(req);
  const body = post ? await readBody(req) : {};
  const id = `${req.method} ${url.pathname}`;
  if (id === 'GET /api/me') {
    // The name is public anyway: the server tells it to every launcher.
    const server = await world.readSettings().then((s) => s.name, () => '');
    return { user: auth.currentUser(req), setup: auth.needsSetup(), server, guide: !(await guide.isDone()) };
  }
  if (id === 'POST /api/setup') { const name = await auth.setup(req, res, body); await ops.audit(name, 'panel.setup'); return {}; }
  if (id === 'POST /api/login') { const name = await auth.login(req, res, body); await ops.audit(name, 'login'); return {}; }
  if (id === 'POST /api/logout') { auth.logout(req, res); return {}; }
  const user = auth.currentUser(req) || fail(401, 'Sign in first');
  const [permission, handler, action] = (Object.hasOwn(routes, id) && routes[id]) || fail(404, 'Not found');
  if (!user.permissions.includes(permission)) fail(403, 'You do not have permission to do this');
  try {
    const out = await handler({ body, query: url.searchParams, user, req, res });
    if (action) await ops.audit(user.name, action, describe(body));
    if (action && !['announce', 'file.save'].includes(action)) ops.refresh();
    return out;
  } catch (err) {
    if (action) await ops.audit(user.name, `${action}.failed`, `${describe(body)} - ${err.message}`);
    throw err;
  }
}
async function handleStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'Not allowed');
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!/^[a-z0-9-]+\.(html|js|css|svg)$/.test(name)) fail(404, 'Not found');
  const content = await fs.readFile(path.join(env.root, 'public', name)).catch(() => fail(404, 'Not found'));
  res.writeHead(200, { ...HEADERS, 'Cache-Control': 'no-cache', 'Content-Type': TYPES[path.extname(name)] });
  res.end(req.method === 'HEAD' ? undefined : content);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://panel');
    if (!url.pathname.startsWith('/api/')) return await handleStatic(req, res, url);
    const out = await handleApi(req, res, url);
    if (out === STREAMED) return;
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(out ?? {}));
  } catch (err) {
    if (!(err instanceof HttpError)) console.error(err);
    if (res.headersSent) return res.destroy();
    res.writeHead(err instanceof HttpError ? err.status : 500, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: err instanceof HttpError ? err.message : 'Something went wrong in the panel. Its log has the details.' }));
  }
});
server.requestTimeout = 60000;

await fs.mkdir(env.state, { recursive: true, mode: 0o700 });
const pin = await auth.loadUsers();
records.open();
await sixm.followLog();
await ops.startOps();
server.on('error', (err) => { console.error(err.code === 'EADDRINUSE' ? `Port ${env.port} is in use. Is the panel already running? Set PANEL_PORT to use another port.` : err.message); process.kill(process.pid, 'SIGTERM'); });
if (env.bind === 'private') {
  const told = new Set();
  server.on('connection', (socket) => {
    const ip = socket.remoteAddress;
    if (isPrivate(ip)) return;
    socket.destroy();
    if (ip && told.size < 20 && !told.has(ip)) { told.add(ip); console.error(`Refused a connection from ${ip}: the panel only answers private networks.`); }
  });
}
server.listen({ port: env.port, ...(env.bind !== 'private' && { host: env.bind }) }, () => {
  console.log(`ViceWarden is running. Open it at:\n${addresses(env.bind, env.port).map((a) => `  ${a}`).join('\n')}`);
  if (pin) console.log(`First start: enter setup PIN ${pin}`);
});
let closing = false;
async function close(code) {
  if (closing) return;
  closing = true;
  if (env.mode === 'managed' && ops.state.unit.active === 'active') console.log('Stopping the SixM server, then the panel ...');
  await sixm.closeServer().catch((err) => console.error(err));
  await ops.stopOps();
  records.close();
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => close(0));
panel.start(() => close(75)); // the start scripts run it again after 75
