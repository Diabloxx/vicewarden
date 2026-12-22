// What happened on the server: who joined and left and why, and kicks and bans. Kept in the panel's own database.
import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { env } from './env.js';
import { api, bus } from './sixm.js';

let db, put;
const KEEP_MS = 90 * 86400e3, OWN_KEY = 'api:unscripted-panel';
const people = new Map(); // session -> { identity, name }
const inside = new Map(); // session -> when it joined
const kicked = new Set(), refused = new Set(), gone = new Set();

export function open() {
  db = new DatabaseSync(path.join(env.state, 'records.db'));
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, time INTEGER NOT NULL, kind TEXT NOT NULL, session TEXT NOT NULL DEFAULT '', identity TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', cause TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', UNIQUE (time, kind, session));
    CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, time INTEGER NOT NULL, type TEXT NOT NULL, identity TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', length TEXT NOT NULL DEFAULT '', author TEXT NOT NULL, UNIQUE (time, type, author));
    CREATE INDEX IF NOT EXISTS events_kind ON events (kind, time);`);
  // The log is read again after a panel restart; the same line is stored once.
  put = db.prepare('INSERT OR IGNORE INTO events (time, kind, session, identity, name, cause, detail) VALUES (?, ?, ?, ?, ?, ?, ?)');
  bus.on('log', (l) => { if (l.data) try { onLog(l.time, l.data); } catch (err) { console.error('records:', err.message); } });
  const prune = () => db.prepare('DELETE FROM events WHERE time < ?').run(Date.now() - KEEP_MS);
  prune();
  setInterval(prune, 86400e3).unref();
}
export const close = () => db?.close();
/** Called with every fresh player list, so a leave can be shown with a name. */
export function know(players) {
  for (const p of players) {
    const session = String(p.session);
    people.set(session, { identity: p.identity, name: p.name });
    if (!gone.has(session) && !inside.has(session)) inside.set(session, p.since);
  }
}
/** SixM does not log each player when it closes, so everyone still inside leaves here. */
function everyoneOut(time) {
  for (const [session, since] of inside) { event(time, 'leave', { session, cause: 'server', detail: Math.max(0, time - since) }); gone.add(session); }
  inside.clear();
}

function event(time, kind, { session = '', cause = '', detail = '' } = {}) {
  const who = people.get(session) || { identity: '', name: '' };
  const r = put.run(time, kind, session, who.identity, who.name, cause, String(detail).slice(0, 500));
  if (r.changes) bus.emit('event', { id: Number(r.lastInsertRowid), time, kind, session, ...who, cause, detail: String(detail).slice(0, 500) });
}
/** Why a connection ended, in the words the Player drops page uses. */
export function causeOf(d, wasKicked) {
  if (wasKicked) return 'kick';
  if (d.cause === 'client_bye') return 'left';
  if (d.cause === 'server_close') return 'server';
  return /timeout|idle|silent/.test(d.cause || '') ? 'timeout' : 'lost';
}
function onLog(time, d) {
  const session = String(d.session ?? '');
  switch (d.event) {
    case 'listen':
      everyoneOut(time);
      for (const seen of [people, kicked, refused, gone]) seen.clear();
      return event(time, 'server', { detail: 'The server started' });
    case 'gameplay_stopped': everyoneOut(time); return event(time, 'server', { detail: 'The server stopped' });
    case 'login':
      if (!people.has(session)) people.set(session, { identity: '', name: String(d.character || '') });
      inside.set(session, time);
      // The account name comes with the player list a moment later.
      bus.emit('joined');
      return void setTimeout(() => event(time, 'join', { session, detail: d.resumed ? `${d.character} (reconnected)` : d.character }), 1500);
    case 'login_refused': refused.add(session); return event(time, 'refused', { session, detail: String(d.reason || '').replace(/^refused: /, '') });
    case 'kick': kicked.add(session); return;
    case 'announce': return event(time, 'announce', { detail: d.text });
    case 'resource_failed': return event(time, 'resource', { detail: `${d.resource} failed: ${d.error || d.message || ''}` });
    case 'cleanup': {
      if (gone.has(session)) return;
      gone.add(session); inside.delete(session);
      const cause = causeOf(d, kicked.has(session)), counted = !refused.has(session);
      if (counted) event(time, 'leave', { session, cause, detail: String(d.connected_ms ?? '') });
      kicked.delete(session); refused.delete(session);
      const who = people.get(session);
      return void setTimeout(() => { if (people.get(session) === who) people.delete(session); }, 5000);
    }
  }
}

const KINDS = ['join', 'leave', 'refused', 'announce', 'server', 'resource'];
export function events({ kinds = KINDS, before = 0, limit = 200 } = {}) {
  kinds = kinds.filter((k) => KINDS.includes(k));
  if (!kinds.length) return [];
  return db.prepare(`SELECT * FROM events WHERE kind IN (${kinds.map(() => '?').join(',')}) AND (? = 0 OR (time, id) < (SELECT time, id FROM events WHERE id = ?)) ORDER BY time DESC, id DESC LIMIT ?`).all(...kinds, before, before, limit).reverse();
}
export const drops = (since) => ({
  drops: db.prepare("SELECT time, cause FROM events WHERE kind = 'leave' AND time >= ? ORDER BY time").all(since).map((r) => [r.time, r.cause]),
  restarts: db.prepare("SELECT time FROM events WHERE kind = 'server' AND detail = 'The server started' AND time >= ? ORDER BY time").all(since).map((r) => r.time),
  recent: db.prepare("SELECT time, name, identity, cause, detail FROM events WHERE kind = 'leave' AND cause IN ('timeout', 'lost') AND time >= ? ORDER BY time DESC LIMIT 50").all(since),
});

// ---- kicks and bans ----------------------------------------------------------------------------
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const code = () => Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
export function action({ type, identity, name = '', reason = '', length = '', author, time = Date.now() }) {
  name ||= [...people.values()].find((p) => p.identity === identity)?.name || '';
  db.prepare('INSERT OR IGNORE INTO actions (id, time, type, identity, name, reason, length, author) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(`${type[0].toUpperCase()}-${code()}`, time, type, identity, name, reason, length, author);
}
/** Reads a kick or ban out of a console command, as typed or as SixM's audit log writes it. */
export function parseCommand(line) {
  const words = [...String(line).trim().matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => (m[1] ?? m[2]).replace(/\\(.)/g, '$1'));
  const rest = (n) => words.slice(n).join(' ');
  if (words[0] === 'kick' && /^\d+$/.test(words[1] || '')) return { type: 'kick', session: words[1], reason: rest(2) };
  if (words[0] !== 'ban' || !/^[a-z]+:/.test(words[2] || '')) return null;
  if (words[1] === 'remove') return { type: 'unban', identity: words[2] };
  if (words[1] !== 'add') return null;
  const timed = /^\d+[smhd]$/.test(words[3] || '');
  return { type: 'ban', identity: words[2], length: timed ? words[3] : '', reason: rest(timed ? 4 : 3) };
}
export function fromCommand(line, author, time) {
  const a = parseCommand(line);
  if (!a) return;
  if (a.type === 'kick') Object.assign(a, people.get(a.session) || { identity: `session ${a.session}` });
  action({ ...a, author, time });
}
/** Kicks and bans given in game or on the server console, from SixM's own audit log. */
export async function importAudit() {
  const { entries } = await api.get('audit');
  for (const e of entries) if (e.outcome === 'ok' && e.actor !== OWN_KEY && /^command (kick|ban (add|remove))$/.test(e.action)) fromCommand(e.detail, e.actor, Date.parse(e.time));
}
export function actions({ q = '', type = '', author = '', offset = 0 }) {
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const where = "WHERE (id LIKE ?1 ESCAPE '\\' OR name LIKE ?1 ESCAPE '\\' OR identity LIKE ?1 ESCAPE '\\' OR reason LIKE ?1 ESCAPE '\\') AND (?2 = '' OR type = ?2) AND (?3 = '' OR author = ?3)";
  const count = (kind, since = 0) => db.prepare('SELECT count(*) n FROM actions WHERE type = ? AND time >= ?').get(kind, since).n, week = Date.now() - 7 * 86400e3;
  return {
    total: db.prepare(`SELECT count(*) n FROM actions ${where}`).get(like, type, author).n,
    rows: db.prepare(`SELECT * FROM actions ${where} ORDER BY time DESC LIMIT 50 OFFSET ?4`).all(like, type, author, offset),
    authors: db.prepare('SELECT DISTINCT author FROM actions ORDER BY author').all().map((r) => r.author),
    stats: { kicks: count('kick'), kicksWeek: count('kick', week), bans: count('ban'), bansWeek: count('ban', week) },
  };
}
export const actionsFor = (identity) => db.prepare('SELECT * FROM actions WHERE identity = ? ORDER BY time DESC LIMIT 20').all(identity);
