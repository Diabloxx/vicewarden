import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const home = await fs.mkdtemp(path.join(os.tmpdir(), 'panel-auth-')), file = path.join(home, 'users.json'), password = 'only for this test';
process.env.PANEL_STATE = home;
// Accounts as an older version wrote them.
await fs.writeFile(file, JSON.stringify([{ name: 'boss', role: 'owner', password: 'aa:bb', created: 1 }, { name: 'old-admin', role: 'admin', password: 'aa:bb', created: 1 }]));
const auth = await import('../lib/auth.js');
await auth.loadUsers();
after(() => fs.rm(home, { recursive: true, force: true }));
const who = (name) => auth.listUsers().find((u) => u.name === name), boss = who('boss');
const refused = (job, message) => assert.rejects(job, (err) => { assert.match(err.message, message); return true; });

test('accounts from an older version keep their permissions', () => {
  assert.deepEqual(boss.permissions, auth.ROLES.owner);
  assert.deepEqual(who('old-admin').permissions, auth.ROLES.admin);
});
test('a list of permissions is a role when it matches one, and brings along what it needs', () => {
  assert.deepEqual(auth.cleanAccess({ permissions: ['announce', 'players.ban', 'players.kick'] }), { role: 'moderator' });
  assert.deepEqual(auth.cleanAccess({ permissions: auth.ROLES.owner }), { role: 'owner' });
  assert.deepEqual(auth.cleanAccess({ permissions: ['console'] }), { role: 'custom', permissions: ['view', 'log', 'console'] });
  assert.deepEqual(auth.cleanAccess({ role: 'custom', permissions: [] }), { role: 'custom', permissions: ['view'] });
  for (const bad of [{ permissions: ['root'] }, { permissions: 'users' }, { permissions: [['users']] }, { role: 'custom' }, { role: '__proto__' }, {}]) assert.throws(() => auth.cleanAccess(bad), /Unknown/);
});
test('an admin can only give what they have, and not touch someone with more', async () => {
  await auth.addUser(boss, { name: 'helper', password, sixm: '', permissions: ['users', 'players.kick'] });
  const helper = who('helper');
  await refused(auth.addUser(helper, { name: 'friend', password, sixm: '', role: 'owner' }), /only give permissions you have/);
  await refused(auth.addUser(helper, { name: 'friend', password, sixm: '', permissions: ['console'] }), /only give permissions you have/);
  await auth.addUser(helper, { name: 'friend', password, sixm: '', permissions: ['players.kick'] });
  await refused(auth.updateUser(helper, { name: 'friend', permissions: ['players.kick', 'files'] }), /only give permissions you have/);
  for (const change of [{ password }, { sixm: '' }, { permissions: [] }]) await refused(auth.updateUser(helper, { name: 'boss', ...change }), /permissions you do not have/);
  await refused(auth.removeUser(helper, { name: 'old-admin' }), /permissions you do not have/);
  await refused(auth.updateUser(helper, { name: 'HELPER', permissions: [] }), /your own permissions/);
  await refused(auth.removeUser(helper, { name: 'HELPER' }), /remove yourself/);
  await auth.removeUser(helper, { name: 'friend' });
  assert.equal(who('friend'), undefined);
});
test('there is always an owner', async () => {
  await refused(auth.updateUser({ name: 'x', permissions: auth.ROLES.owner }, { name: 'boss', role: 'admin' }), /at least one owner/);
  await refused(auth.removeUser({ name: 'x', permissions: auth.ROLES.owner }, { name: 'boss' }), /at least one owner/);
});
test('what is saved is what an older version can read', async () => {
  await auth.updateUser(boss, { name: 'old-admin', permissions: ['log'] });
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).map((u) => [u.name, u.role, u.permissions]), [['boss', 'owner', undefined], ['old-admin', 'custom', ['view', 'log']], ['helper', 'custom', ['view', 'players.kick', 'users']]]);
  await auth.updateUser(boss, { name: 'old-admin', role: 'moderator' });
  assert.equal(who('old-admin').role, 'moderator');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8'))[1].permissions, undefined);
});
test('every route asks for a permission that exists', async () => {
  const code = await fs.readFile(path.resolve(import.meta.dirname, '../server.js'), 'utf8'), used = [...code.matchAll(/'(?:GET|POST) \/api\/[^']+': \['([^']+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 50);
  for (const p of used) assert.ok(auth.ROLES.owner.includes(p), p);
});
test('the page knows every permission', async () => {
  const dir = path.resolve(import.meta.dirname, '../public'), all = (await Promise.all((await fs.readdir(dir)).filter((f) => f.endsWith('.js')).map((f) => fs.readFile(path.join(dir, f), 'utf8')))).join('\n');
  for (const [, p] of all.matchAll(/\bcan\('([^']+)'\)/g)) assert.ok(auth.ROLES.owner.includes(p), p);
  for (const p of auth.ROLES.owner) if (p !== 'view') assert.ok(all.includes(`['${p}', '`), p);
});
