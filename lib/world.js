// Files and database of the world: configuration, resources, players, backups.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';
import { api, command, control, dataFile, unit, waitUp } from './sixm.js';
import { latestVersion } from './download.js';
import { newer } from './release.js';
import * as managed from './managed.js';
import { fail, mutex, readAddress, run, sha256, sleep, text, writeAtomic } from './util.js';
import { tomlGet, tomlSet } from './toml.js';

const files = mutex();
const stamp = () => new Date().toISOString().slice(0, 19).replace(/:/g, '-');

// ---- configuration -----------------------------------------------------------------------------
const CONFIGS = ['server.toml', 'gameplay.toml'];
const configPath = (name) => (CONFIGS.includes(name) ? dataFile(name) : fail(404, 'No such configuration file'));
export async function readConfig(name) {
  const content = await fs.readFile(configPath(name), 'utf8');
  return { name, content, hash: sha256(content) };
}
async function keepCopy(name, content) {
  const dir = path.join(env.state, 'config-history');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await writeAtomic(path.join(dir, `${stamp()}.${name}`), content);
  const old = (await fs.readdir(dir)).filter((f) => f.endsWith(`.${name}`)).sort().slice(0, -30);
  await Promise.all(old.map((f) => fs.rm(path.join(dir, f))));
}
async function checkGameplay(content) {
  const tmp = dataFile(`.gameplay.check.${process.pid}.toml`);
  try {
    await writeAtomic(tmp, content);
    const r = await run(env.binary, ['--check-resources', dataFile('resources'), '--config', tmp], { cwd: env.data });
    if (r.code) fail(422, (r.stdout + r.stderr).replaceAll(tmp, 'gameplay.toml').trim().split('\n').slice(-6).join('\n'));
  } finally { await fs.rm(tmp, { force: true }); }
}
async function applyServerToml(next, old) {
  if (tomlGet(next, 'server', 'id') !== tomlGet(old, 'server', 'id')) fail(422, 'Do not change [server] id: characters and money belong to it.');
  const key = (await fs.readFile(path.join(env.state, 'api.key'), 'utf8')).trim();
  if (!next.includes(sha256(key)) || tomlGet(next, 'management_api', 'enabled') !== true) fail(422, 'The panel needs [management_api] and its key in server.toml. Leave that part as it is.');
  const running = (await unit()).active === 'active';
  await keepCopy('server.toml', old);
  await writeAtomic(dataFile('server.toml'), next);
  if (!running) return { applied: [], requiresRestart: [], message: 'Saved. The server is stopped, so the file is checked when it starts.' };
  try {
    const { result } = await command('config reload');
    return { applied: result.applied, requiresRestart: result.requires_restart };
  } catch (err) {
    await writeAtomic(dataFile('server.toml'), old);
    throw err;
  }
}
export const writeConfig = (name, { content, hash }) => files(async () => {
  if (typeof content !== 'string' || content.length > 1 << 20) fail(400, 'The file is missing or larger than 1 MiB');
  const old = (await readConfig(name)).content;
  if (sha256(old) !== hash) fail(409, 'The file changed since you opened it. Reload it and make your change again.');
  if (name === 'server.toml') return applyServerToml(content, old);
  await checkGameplay(content);
  await keepCopy(name, old);
  await writeAtomic(configPath(name), content);
  return { applied: [], requiresRestart: ['gameplay.toml'] };
});

const FIELDS = { name: ['server', 'name'], description: ['server', 'description'], maxPlayers: ['server', 'max_players'], allowlist: ['access', 'allowlist'], maintenanceMessage: ['access', 'maintenance_message'] };
export async function readSettings() {
  const { content } = await readConfig('server.toml');
  const out = Object.fromEntries(Object.entries(FIELDS).map(([k, [s, key]]) => [k, tomlGet(content, s, key)]));
  out.maintenanceMessage ??= 'The server is under maintenance.';
  if (env.mode === 'managed') out.publicAddress = managed.serverSettings().publicAddress;
  return { ...out, port: tomlGet(content, 'network', 'port'), address: tomlGet(content, 'network', 'address') };
}
export const writeSettings = (body) => files(async () => {
  const quoted = (v, what, limits) => { v = text(v, what, limits); if (/["\\]/.test(v)) fail(400, `${what} cannot contain quotes or backslashes`); return v; };
  const max = Number(body.maxPlayers);
  if (!Number.isInteger(max) || max < 1 || max > 64) fail(400, 'Player slots must be 1 to 64');
  const values = {
    name: quoted(body.name, 'Server name', { min: 1, max: 64 }), description: quoted(body.description, 'Description', { max: 240 }),
    maxPlayers: max, allowlist: body.allowlist === true, maintenanceMessage: quoted(body.maintenanceMessage, 'Maintenance message', { min: 1, max: 200 }),
  };
  let moved = false;
  if (env.mode === 'managed' && body.publicAddress !== undefined) {
    const publicAddress = readAddress(body.publicAddress);
    moved = publicAddress !== managed.serverSettings().publicAddress;
    if (moved) await managed.saveServerSettings({ publicAddress });
  }
  const old = (await readConfig('server.toml')).content;
  let next = old;
  for (const [k, [section, key]] of Object.entries(FIELDS)) next = tomlSet(next, section, key, values[k]);
  const done = next === old ? { applied: [], requiresRestart: [] } : await applyServerToml(next, old);
  return moved ? { ...done, requiresRestart: [...done.requiresRestart, 'public address'] } : done;
});

// ---- resource files ----------------------------------------------------------------------------
const EDITABLE = /\.(lua|toml|json|html|css|js|md|txt|svg)$/i;
const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
export const resourceId = (id) => (typeof id === 'string' && ID.test(id) && !id.includes('..') ? id : fail(400, 'Not a resource id'));
async function resourceFile(id, rel) {
  const base = await fs.realpath(dataFile('resources', resourceId(id))).catch(() => fail(404, 'No such resource'));
  if (typeof rel !== 'string' || !EDITABLE.test(rel) || rel.includes('\0')) fail(400, 'This kind of file cannot be edited here');
  const real = await fs.realpath(path.resolve(base, rel)).catch(() => fail(404, 'No such file'));
  if (!real.startsWith(base + path.sep)) fail(400, 'That path is outside the resource');
  return real;
}
export async function listFiles(id) {
  const base = dataFile('resources', resourceId(id));
  const out = [];
  const walk = async (dir, depth) => {
    for (const d of await fs.readdir(path.join(base, dir), { withFileTypes: true })) {
      const rel = path.join(dir, d.name);
      if (out.length >= 1000) return;
      if (d.isDirectory() && depth < 6) await walk(rel, depth + 1);
      else if (d.isFile()) out.push({ path: rel.replaceAll('\\', '/'), size: (await fs.stat(path.join(base, rel))).size, editable: EDITABLE.test(rel) });
    }
  };
  await walk('', 0).catch((err) => (err.code === 'ENOENT' ? fail(404, 'No such resource') : Promise.reject(err)));
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
export async function readFile(id, rel) {
  const file = await resourceFile(id, rel);
  if ((await fs.stat(file)).size > 1 << 20) fail(413, 'Files over 1 MiB cannot be edited here');
  const content = await fs.readFile(file, 'utf8');
  return { path: rel, content, hash: sha256(content) };
}
export const writeFile = (id, { path: rel, content, hash }) => files(async () => {
  if (typeof content !== 'string' || content.length > 1 << 20) fail(400, 'The file is missing or larger than 1 MiB');
  const file = await resourceFile(id, rel);
  const old = await fs.readFile(file, 'utf8');
  if (sha256(old) !== hash) fail(409, 'The file changed since you opened it. Reload it and make your change again.');
  await keepCopy(`${id}.${rel.replaceAll('/', '_')}`, old);
  await writeAtomic(file, content, (await fs.stat(file)).mode & 0o777);
  const r = await run(env.binary, ['--check-resources', dataFile('resources'), '--config', dataFile('gameplay.toml')], { cwd: env.data });
  return { hash: sha256(content), ok: r.code === 0, check: (r.stdout + r.stderr).trim().split('\n').slice(-8).join('\n') };
});

// ---- players (read-only view of the world database) ---------------------------------------------
function query(job) {
  let db;
  try { db = new DatabaseSync(dataFile('state/gameplay.db'), { readOnly: true }); db.exec('PRAGMA busy_timeout = 2000'); return job(db); }
  catch (err) { console.error('database:', err.message); return fail(503, 'The player database could not be read'); }
  finally { db?.close(); }
}
const SORTS = { name: 'a.display_name COLLATE NOCASE', played: 'played', created: 'a.created_at', seen: 'a.last_seen_at' };
export function players(search = '', offset = 0, sort = 'seen', up = false) {
  const order = `${Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.seen} ${up ? 'ASC' : 'DESC'}`;
  const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  return query((db) => {
    const where = `WHERE a.display_name LIKE ? ESCAPE '\\' OR a.identity LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM characters c WHERE c.account_id = a.id AND c.name LIKE ? ESCAPE '\\')`;
    const total = db.prepare(`SELECT count(*) n FROM accounts a ${where}`).get(like, like, like).n;
    const rows = db.prepare(`SELECT a.identity, a.display_name name, a.created_at created, a.last_seen_at seen,
      (SELECT coalesce(sum(play_time_ms), 0) FROM characters c WHERE c.account_id = a.id) played
      FROM accounts a ${where} ORDER BY ${order}, a.id LIMIT 50 OFFSET ?`).all(like, like, like, offset);
    const day = Date.now() - 86400e3, count = (w, ...v) => db.prepare(`SELECT count(*) n FROM accounts ${w}`).get(...v).n;
    return { total, rows, stats: { all: count(''), day: count('WHERE last_seen_at >= ?', day), newDay: count('WHERE created_at >= ?', day), newWeek: count('WHERE created_at >= ?', day - 6 * 86400e3) } };
  });
}
export const nameOf = (identity) => { try { return query((db) => db.prepare('SELECT display_name n FROM accounts WHERE identity = ?').get(identity)?.n) || ''; } catch { return ''; } };
export function player(identity) {
  return query((db) => {
    const account = db.prepare('SELECT id, identity, display_name name, created_at created, last_seen_at seen FROM accounts WHERE identity = ?').get(identity);
    if (!account) return null;
    const characters = db.prepare('SELECT id, name, state, created_at created, last_played_at played, play_time_ms playTime FROM characters WHERE account_id = ? ORDER BY state, created_at').all(account.id);
    const money = db.prepare("SELECT kind, currency, balance FROM money_accounts WHERE owner_kind = 'character' AND owner_id = ?");
    const vehicles = db.prepare("SELECT model, plate, state FROM vehicles WHERE owner_kind = 'character' AND owner_id = ? AND temporary = 0 LIMIT 50");
    for (const c of characters) { c.money = money.all(c.id); c.vehicles = vehicles.all(c.id); }
    delete account.id;
    return { ...account, characters };
  }) || fail(404, 'That account has never joined this server');
}

// ---- backups -----------------------------------------------------------------------------------
const PLACES = { world: 'state/backups', update: 'backups' };
const backupName = /^[A-Za-z0-9._-]{1,120}$/;
export async function listBackups() {
  const out = [];
  for (const [kind, dir] of Object.entries(PLACES)) {
    for (const name of await fs.readdir(dataFile(dir)).catch(() => [])) {
      if (!(kind === 'world' ? /\.db$/ : /\.tar\.gz$/).test(name) || !backupName.test(name)) continue;
      const s = await fs.lstat(dataFile(dir, name));
      if (s.isFile()) out.push({ kind, name, size: s.size, time: s.mtimeMs });
    }
  }
  return out.sort((a, b) => b.time - a.time);
}
export async function backupFile(kind, name) {
  const hit = (await listBackups()).find((b) => b.kind === kind && b.name === name) || fail(404, 'No such backup');
  return { ...hit, file: dataFile(PLACES[kind], name) };
}
export async function createBackup(prefix = 'manual') {
  const name = `${prefix}-${stamp()}.db`;
  await command('gameplay backup', name);
  await fs.chmod(dataFile(PLACES.world, name), 0o600);
  return name;
}
export async function deleteBackup(kind, name) { await fs.rm((await backupFile(kind, name)).file); }
export async function pruneBackups(keep) {
  const auto = (await listBackups()).filter((b) => b.kind === 'world' && b.name.startsWith('auto-'));
  for (const b of auto.slice(keep)) await fs.rm(dataFile(PLACES.world, b.name));
}
export const restoreBackup = (name) => files(async () => {
  const { file } = await backupFile('world', name);
  const live = dataFile('state/gameplay.db'), next = `${live}.restore`;
  await fs.copyFile(file, next);
  try {
    let ok = false;
    const db = new DatabaseSync(next);
    try {
      ok = db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' && !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'accounts'").get();
      if (ok) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch { ok = false; } finally { db.close(); }
    if (!ok) fail(422, 'That backup is damaged. Nothing was changed.');
    await fs.chmod(next, 0o600);
    await control('stop');
    if (['active', 'deactivating', 'activating'].includes((await unit()).active)) { await sleep(2000); if ((await unit()).active === 'active') fail(502, 'The server did not stop. Nothing was changed.'); }
    const before = `before-restore-${stamp()}.db`;
    try {
      const old = new DatabaseSync(live);
      try { old.prepare('VACUUM INTO ?').run(dataFile(PLACES.world, before)); } finally { old.close(); }
      await fs.chmod(dataFile(PLACES.world, before), 0o600);
      for (const s of ['-wal', '-shm']) await fs.rm(live + s, { force: true });
      await fs.rename(next, live);
    } finally { await control('start'); }
    if (!(await waitUp())) fail(502, `The world was restored, but the server did not come up. The previous world is saved as ${before}.`);
    return before;
  } finally { for (const s of ['', '-wal', '-shm']) await fs.rm(next + s, { force: true }); }
});

// ---- facts for the dashboard -------------------------------------------------------------------
export async function joinInfo() {
  const raw = await fs.readFile(dataFile('JOIN.txt'), 'utf8').catch(() => '');
  const pick = (k) => raw.match(new RegExp(`^${k}\\s{2,}(.*)$`, 'm'))?.[1] || '';
  return { address: pick('Address'), port: pick('Port'), key: pick('TLS key') };
}
let latest = { at: 0, version: '' };
export async function versions(fresh = false) {
  const current = (await fs.readFile(path.join(env.serverDir, 'VERSION'), 'utf8').catch(() => '')).trim();
  if (fresh || Date.now() - latest.at > 3600e3) {
    latest.at = Date.now();
    latest.version = await latestVersion().catch((err) => { if (fresh) throw err; return latest.version; });
  }
  const service = env.mode === 'systemd', settings = service ? await fs.readFile(env.serviceEnv, 'utf8').catch(() => '') : '';
  return { current, latest: latest.version && current && newer(latest.version, current) ? latest.version : null, service, auto: service && !/^SIXM_AUTO_UPDATE="?0/m.test(settings), pinned: settings.match(/^SIXM_VERSION="?([\d.]+)/m)?.[1] || '' };
}
export async function registration() {
  const s = await fs.readFile(dataFile('state/registration-status.json'), 'utf8').then(JSON.parse).catch(() => null);
  return s ? { state: s.state || '', message: s.message || '' } : null;
}
/** The file SixM's own register command writes. A running server picks it up within seconds. */
export async function saveRegistration({ id, key }) {
  if (!/^srv_[0-9a-f]{24}$/.test(id)) fail(400, 'The registration ID is srv_ followed by 24 characters. Copy it from your server\'s page on sixm.win.');
  if (!/^sm1_[A-Za-z0-9_-]{43}$/.test(key)) fail(400, 'The registration key is sm1_ followed by 43 characters. If you lost it, make a new one on sixm.win under Security.');
  await writeAtomic(dataFile('state/registration.json'), JSON.stringify({ id, key }) + '\n');
}
export const health = () => api.get('health');
