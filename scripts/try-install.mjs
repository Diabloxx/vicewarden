// Runs the panel for real: downloads SixM, installs it, and takes it through its life. Needs internet, about a minute and
// free ports.  npm run test:install
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as detect from '../lib/detect.js';

const root = path.resolve(import.meta.dirname, '..'), home = await fs.mkdtemp(path.join(os.tmpdir(), 'panel-install-'));
const PORT = 40990, GAME = 31990, password = 'only for this test';
// SixM's download server, but which version is the newest is decided here, so there is something to update to.
const REAL = 'https://downloads.sixm.win/server', OLD = '0.2.43.1', NEW = (await (await fetch(`${REAL}/latest.txt`)).text()).trim();
let newest = OLD, broken = false;
const downloads = http.createServer(async (req, res) => {
  if (req.url === '/latest.txt') return res.end(newest);
  if (broken && req.url.endsWith('.sha256')) return res.end('0'.repeat(64));
  const r = await fetch(REAL + req.url).catch(() => null);
  res.writeHead(r?.status || 502).end(r && Buffer.from(await r.arrayBuffer()));
}).listen(40993, '127.0.0.1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = '', panel, output = '';
async function api(method, route, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/${route}`, { method, headers: { cookie, ...(body && { 'Content-Type': 'application/json', 'X-Panel': '1' }) }, body: body && JSON.stringify(body) });
  cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
  const data = await res.json();
  if (!res.ok) throw new Error(`${route}: ${res.status} ${data.error}`);
  return data;
}
const get = (route) => api('GET', route), post = (route, body = {}) => api('POST', route, body);
async function until(what, job, ms = 90000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { const v = await Promise.resolve().then(job).catch(() => false); if (v) { console.log(`ok   ${what}`); return v; } }
  throw new Error(`Timed out: ${what}`);
}
function start() {
  panel = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PANEL_HOME: home, PANEL_PORT: PORT, PANEL_MODE: '', PANEL_DOWNLOADS: 'http://127.0.0.1:40993', NODE_NO_WARNINGS: '1' } });
  panel.gone = new Promise((r) => panel.once('exit', r));
  for (const s of [panel.stdout, panel.stderr]) s.on('data', (d) => { output += d; });
}
const mine = () => detect.runningIn(path.join(home, 'sixm-data'));
const servers = async () => (await mine()).length;
const signIn = () => until('sign-in', () => post('login', { name: 'tester', password }));
const running = () => get('state').then((s) => s.api);
let bad = false;
try {
  start();
  await until('panel answers', () => get('me'));
  await post('setup', { pin: (await fs.readFile(path.join(home, 'panel', 'setup-pin'), 'utf8')).trim(), name: 'tester', password });
  const g = await get('guide');
  assert.equal(g.problem, '');
  await post('guide/install', { name: 'Test RP', description: 'A test', maxPlayers: 8, port: GAME, publicAddress: '127.0.0.1' });
  const job = await until('setup finished', async () => { const { job: j } = await get('guide'); return j.state !== 'running' && j; }, 240000);
  assert.equal(job.state, 'done', job.error);
  assert.equal((await get('settings')).name, 'Test RP');
  await until('join details', async () => (await get('info')).join.key);
  assert.match((await post('operators/set', { id: 'sxm_0123456789', role: 'owner' })).message, /owner/);
  assert.ok((await get('resources')).length > 5);
  await post('backups/create');
  await post('server/stop', { reason: 'test' });
  assert.equal((await get('state')).unit.active, 'inactive');
  assert.deepEqual((await fs.readdir(path.join(home, 'sixm-data'))).filter((f) => f.startsWith('.sixm-stop')), []);
  await post('backups/restore', { name: (await get('backups'))[0].name });
  await until('running after a restore', running);
  await post('server/restart', { minutes: 0 });
  console.log('ok   console, resources, backup, restore, stop, restart');
  const versions = async () => (await get('info')).versions;
  assert.equal((await versions()).current, OLD);
  await assert.rejects(post('server/update', { minutes: 0 }), /newest version/);
  newest = NEW; broken = true;
  assert.equal((await post('server/check')).latest, NEW);
  await assert.rejects(post('server/update', { minutes: 0 }), /checksum/);
  assert.match((await versions()).problem, /checksum/);
  assert.equal((await versions()).current, OLD);
  assert.equal(await running(), true);
  console.log('ok   a wrong SixM download changes nothing');
  broken = false;
  assert.deepEqual(await post('server/update', { minutes: 0 }), { version: NEW, now: true });
  assert.deepEqual(await versions().then((v) => [v.current, v.latest, v.problem]), [NEW, null, '']);
  assert.equal(await running(), true);
  assert.equal((await get('settings')).name, 'Test RP');
  assert.ok((await fs.readdir(path.join(home, 'sixm-data', 'backups'))).some((f) => f.startsWith(`state-${OLD}-`)));
  console.log(`ok   the button updates SixM ${OLD} to ${NEW}`);
  // The panel dies without warning. The next one has to end the old server and run a new one.
  panel.kill('SIGKILL');
  await panel.gone;
  start();
  await signIn();
  await until('recovered after the panel was killed', running);
  assert.equal(await servers(), 1, 'there should be one server');
  await post('server/stop');
  assert.equal(await servers(), 0, 'a server is left');
  console.log('PASS');
} catch (err) { bad = true; console.error(err, `\n--- panel output\n${output}`); } finally {
  await post('server/stop').catch(() => {});
  panel.kill();
  await panel.gone;
  downloads.close();
  // Anything still running would keep this script's output open.
  for (const p of await mine()) try { process.kill(p.pid, 'SIGKILL'); } catch { /* already gone */ }
  await sleep(500);
  await fs.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch((err) => console.error('cleanup:', err.message));
  process.exit(bad ? 1 : 0);
}
