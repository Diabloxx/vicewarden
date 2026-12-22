import { randomBytes, scrypt as scryptCb, timingSafeEqual, randomInt } from 'node:crypto';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs/promises';
import { env } from './env.js';
import { fail, mutex, readJson, sha256, text, writeAtomic } from './util.js';

const scrypt = promisify(scryptCb);
const COOKIE = 'usrp_panel';
const IDLE_MS = 12 * 3600e3, MAX_MS = 7 * 24 * 3600e3;
const usersFile = path.join(env.state, 'users.json');
const pinFile = path.join(env.state, 'setup-pin');

const MODERATOR = ['view', 'players.kick', 'players.ban', 'announce'];
const ADMIN = [...MODERATOR, 'log', 'server.control', 'resources.control', 'access.manage', 'backups.create', 'audit'];
const OWNER = [...ADMIN, 'console', 'settings', 'config', 'files', 'operators', 'economy', 'backups.manage', 'panel.update', 'users'];
/** An owner has every permission, also ones a later version adds. An account with any other set has the role "custom" and a list. */
export const ROLES = { owner: OWNER, admin: ADMIN, moderator: MODERATOR };
/** A permission that is of no use without another one brings that one along. */
export const NEEDS = { console: 'log', 'backups.manage': 'backups.create' };
const permissionsOf = (user) => ROLES[user.role] || (user.permissions || []).filter((p) => OWNER.includes(p));

let users = [];
const sessions = new Map(); // sha256(token) -> { user, created, seen }
const failures = new Map(); // key -> [timestamps]
const lock = mutex();
let dummy;

export async function loadUsers() {
  users = await readJson(usersFile, []);
  dummy = await hash(randomBytes(12).toString('hex'));
  if (users.length) { await fs.rm(pinFile, { force: true }); return null; }
  let pin = await fs.readFile(pinFile, 'utf8').then((s) => s.trim(), () => '');
  if (!pin) { pin = String(randomInt(0, 1e8)).padStart(8, '0'); await writeAtomic(pinFile, pin + '\n'); }
  return pin;
}
const save = () => writeAtomic(usersFile, JSON.stringify(users, null, 2));
const publicUser = (u) => ({ name: u.name, role: u.role, permissions: permissionsOf(u), created: u.created, lastLogin: u.lastLogin || null, sixm: u.sixm || '' });
export const listUsers = () => users.map(publicUser);
export const needsSetup = () => users.length === 0;
const find = (name) => users.find((u) => u.name.toLowerCase() === String(name).toLowerCase());

async function hash(password, salt = randomBytes(16)) {
  const key = await scrypt(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 });
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}
async function verify(password, stored) {
  const [salt, key] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  const again = Buffer.from((await hash(password, salt)).split(':')[1], 'hex');
  return timingSafeEqual(again, key);
}

function limited(key, max, windowMs = 15 * 60e3) {
  const recent = (failures.get(key) || []).filter((t) => Date.now() - t < windowMs);
  if (recent.length) failures.set(key, recent); else failures.delete(key);
  return recent.length >= max;
}
const failed = (key) => failures.set(key, [...(failures.get(key) || []), Date.now()]);

function openSession(user, req, res) {
  const token = randomBytes(32).toString('base64url');
  sessions.set(sha256(token), { name: user.name, created: Date.now(), seen: Date.now() });
  setCookie(req, res, token, MAX_MS / 1000);
}
function setCookie(req, res, value, age) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`);
}
const tokenOf = (req) => (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);

/** The signed-in user of a request, or null. */
export function currentUser(req) {
  const token = tokenOf(req);
  if (!token) return null;
  const id = sha256(token), s = sessions.get(id);
  if (!s) return null;
  const user = find(s.name);
  if (!user || Date.now() - s.seen > IDLE_MS || Date.now() - s.created > MAX_MS) { sessions.delete(id); return null; }
  s.seen = Date.now();
  return { name: user.name, role: user.role, permissions: permissionsOf(user) };
}
const dropSessions = (name) => { for (const [id, s] of sessions) if (s.name === name) sessions.delete(id); };

const cleanName = (name) => {
  name = text(name, 'Username', { min: 3, max: 24 });
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) fail(400, 'Username can use letters, numbers, dot, dash and underscore');
  return name;
};
const cleanPassword = (p) => {
  if (typeof p !== 'string' || p.length < 10) fail(400, 'Password must be at least 10 characters');
  if (p.length > 200) fail(400, 'Password is too long');
  return p;
};
/** What an account may do, from a role or a list of permissions: { role, permissions }, with the list only for "custom". */
export function cleanAccess({ role, permissions }) {
  if (permissions === undefined) return Object.hasOwn(ROLES, role) ? { role } : fail(400, 'Unknown role');
  if (!Array.isArray(permissions) || permissions.some((p) => !OWNER.includes(p))) fail(400, 'Unknown permission');
  const wanted = new Set(['view', ...permissions, ...permissions.map((p) => NEEDS[p]).filter(Boolean)]), list = OWNER.filter((p) => wanted.has(p));
  const same = Object.keys(ROLES).find((r) => ROLES[r].length === list.length && ROLES[r].every((p) => wanted.has(p)));
  return same ? { role: same } : { role: 'custom', permissions: list };
}
/** Nobody hands out more than they have, or touches an account that can do more than they can. */
const within = (me, access, message) => { if (!permissionsOf(access).every((p) => me.permissions.includes(p))) fail(403, message); };
const BEYOND = 'You can only give permissions you have yourself', ABOVE = 'This admin has permissions you do not have, so you cannot change the account';

export const setup = (req, res, { pin, name, password }) => lock(async () => {
  if (users.length) fail(409, 'The panel is already set up. Sign in instead.');
  const ip = req.socket.remoteAddress;
  if (limited('setup', 20) || limited(`setup:${ip}`, 6)) fail(429, 'Too many wrong PINs. Wait 15 minutes.');
  const real = await fs.readFile(pinFile, 'utf8').then((s) => s.trim(), () => '');
  if (!real || sha256(String(pin ?? '').trim()) !== sha256(real)) { failed('setup'); failed(`setup:${ip}`); fail(403, 'That setup PIN is not right'); }
  const user = { name: cleanName(name), role: 'owner', password: await hash(cleanPassword(password)), created: Date.now(), lastLogin: Date.now() };
  users = [user];
  await save();
  await fs.rm(pinFile, { force: true });
  openSession(user, req, res);
  return user.name;
});

export async function login(req, res, { name, password }) {
  if (typeof name !== 'string' || typeof password !== 'string' || password.length > 200) fail(400, 'Enter a username and password');
  const ip = req.socket.remoteAddress, both = `${ip}|${name.toLowerCase().slice(0, 40)}`;
  if (limited(both, 8) || limited(ip, 40)) fail(429, 'Too many failed attempts. Wait 15 minutes.');
  const user = find(name);
  const ok = await verify(password, user ? user.password : dummy);
  if (!user || !ok) { failed(both); failed(ip); fail(401, 'Wrong username or password'); }
  failures.delete(both);
  user.lastLogin = Date.now();
  await lock(save);
  openSession(user, req, res);
  return user.name;
}
export function logout(req, res) {
  const token = tokenOf(req);
  if (token) sessions.delete(sha256(token));
  setCookie(req, res, '', 0);
}

const owners = () => users.filter((u) => u.role === 'owner').length;
const cleanSixm = (id) => { id = text(id, 'SixM account', { max: 40 }).replace(/^sixm:/, ''); return !id || /^sxm_[0-9a-z]{10}$/.test(id) ? id : fail(400, 'A SixM account id looks like sxm_0123456789'); };
export const addUser = (me, { name, password, role, permissions, sixm }) => lock(async () => {
  name = cleanName(name);
  const access = cleanAccess({ role, permissions });
  within(me, access, BEYOND);
  if (find(name)) fail(409, 'That username is taken');
  users.push({ name, sixm: cleanSixm(sixm), ...access, password: await hash(cleanPassword(password)), created: Date.now() });
  await save();
});
export const updateUser = (me, { name, role, permissions, password, sixm }) => lock(async () => {
  const user = find(name) || fail(404, 'No such user');
  within(me, user, ABOVE);
  const access = role !== undefined || permissions !== undefined ? cleanAccess({ role, permissions }) : { role: user.role, permissions: user.permissions };
  const changed = permissionsOf(access).join() !== permissionsOf(user).join();
  if (changed) {
    if (user.name === me.name) fail(409, 'You cannot change your own permissions');
    within(me, access, BEYOND);
    if (user.role === 'owner' && owners() === 1) fail(409, 'The panel needs at least one owner');
  }
  const next = password !== undefined ? await hash(cleanPassword(password)) : user.password;
  if (sixm !== undefined) user.sixm = cleanSixm(sixm);
  // Signed out only when what they may do, or their password, changed.
  if (next !== user.password || changed) dropSessions(user.name);
  user.role = access.role;
  user.permissions = access.permissions;
  user.password = next;
  await save();
});
export const removeUser = (me, { name }) => lock(async () => {
  const user = find(name) || fail(404, 'No such user');
  if (user.name === me.name) fail(409, 'You cannot remove yourself');
  within(me, user, ABOVE);
  if (user.role === 'owner' && owners() === 1) fail(409, 'The panel needs at least one owner');
  users = users.filter((u) => u !== user);
  dropSessions(user.name);
  await save();
});
export const changePassword = (req, res, me, { current, password }) => lock(async () => {
  const user = find(me.name);
  const key = `pw:${user.name}`;
  if (limited(key, 8)) fail(429, 'Too many failed attempts. Wait 15 minutes.');
  if (typeof current !== 'string' || !(await verify(current.slice(0, 200), user.password))) { failed(key); fail(403, 'Your current password is not right'); }
  user.password = await hash(cleanPassword(password));
  dropSessions(user.name);
  await save();
  openSession(user, req, res);
});
