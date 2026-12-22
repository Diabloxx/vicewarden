// Runs a copy of the panel with its start script and updates it with the button.  npm run test:update
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { client, copyPanel, fakeGitHub, sleep, until } from './fake-release.mjs';

const windows = process.platform === 'win32', work = await fs.mkdtemp(path.join(os.tmpdir(), 'panel-update-')), home = path.join(work, 'my panel'), PORT = 40991, password = 'only for this test';
const gh = await fakeGitHub(40992, work), panel = client(PORT);
await copyPanel(home, '1.0.0');
await fs.writeFile(path.join(home, 'notes.txt'), 'mine');
const env = { ...process.env, PANEL_HOME: '', PANEL_MODE: '', PANEL_STATE: '', PANEL_PORT: String(PORT), VICEWARDEN_RELEASES: gh.url, CI: '1' };
const child = windows ? spawn('cmd.exe', ['/d', '/c', 'start-panel.cmd'], { cwd: home, env }) : spawn('bash', [path.join(home, 'start-panel.sh')], { env });
let output = '', code;
for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { output += d; });
child.once('exit', (c) => { code = c; });
const signIn = () => panel.post('login', { name: 'tester', password });
const version = async () => (await signIn(), (await panel.get('panel')).current);
let bad = false;
try {
  await until('panel answers', () => panel.get('me'));
  await panel.post('setup', { pin: (await fs.readFile(path.join(home, 'data', 'panel', 'setup-pin'), 'utf8')).trim(), name: 'tester', password });
  assert.equal((await panel.post('panel/check')).latest, null);
  await assert.rejects(panel.post('panel/update'), /newest version/);
  await gh.publish('1.4.0', { wrong: true });
  await assert.rejects(panel.post('panel/update'), /checksum/);
  await gh.publish('1.4.1', { change: (dir) => fs.writeFile(path.join(dir, 'package.json'), '{"version":"9.9.9"}') });
  await assert.rejects(panel.post('panel/update'), /not the version/);
  assert.equal(JSON.parse(await fs.readFile(path.join(home, 'package.json'), 'utf8')).version, '1.0.0');
  console.log('ok   a wrong download changes nothing');
  // The new start scripts are longer, as they may be while they run.
  await gh.publish('1.10.0', { change: async (dir) => { for (const f of ['start-panel.sh', 'start-panel.cmd']) { const t = await fs.readFile(path.join(dir, f), 'utf8'); await fs.writeFile(path.join(dir, f), t.replace(/^(#!.*|@echo off)\r?\n/, (m) => m + `${f.endsWith('sh') ? '#' : 'rem'} ${'longer '.repeat(20)}\n`.repeat(5))); } } });
  assert.equal((await panel.post('panel/check')).latest, '1.10.0');
  assert.deepEqual(await panel.post('panel/update'), { restarting: true });
  await until('the new version runs, with the same accounts', async () => (await version()) === '1.10.0');
  await gh.publish('1.11.0');
  await panel.post('panel/update');
  await until('a second update works', async () => (await version()) === '1.11.0');
  assert.equal(await fs.readFile(path.join(home, 'notes.txt'), 'utf8'), 'mine');
  await assert.rejects(fs.access(path.join(home, '.update')));
  if (!windows) { child.kill('SIGTERM'); await until('SIGTERM to the start script stops the panel', async () => code !== undefined && await panel.get('me').then(() => false, () => true)); }
  console.log('PASS');
} catch (err) { bad = true; console.error(err, `\n--- panel output\n${output}`); }
if (code === undefined) windows ? spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']) : child.kill('SIGTERM');
await sleep(2000);
await fs.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch((err) => console.error('cleanup:', err.message));
process.exit(bad ? 1 : 0);
