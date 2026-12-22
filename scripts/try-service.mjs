// Installs SixM and the panel as Linux services on a throwaway machine, and updates both with the button.
// It changes the whole system, so it only runs in GitHub Actions.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { client, fakeGitHub, until } from './fake-release.mjs';

if (process.env.GITHUB_ACTIONS !== 'true' || process.getuid() !== 0) { console.error('This test only runs as root in GitHub Actions.'); process.exit(1); }
const root = path.resolve(import.meta.dirname, '..'), work = await fs.mkdtemp(path.join(os.tmpdir(), 'panel-service-')), password = 'only for this test';
const OLD = '0.2.43.1', NEW = (await (await fetch('https://downloads.sixm.win/server/latest.txt')).text()).trim();
process.env.SIXM_VERSION = OLD; // for SixM's own installer
const sh = (cmd, ...args) => { const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' }); return { code: r.status, out: (r.stdout + r.stderr).trim() }; };
const must = (cmd, ...args) => { const r = sh(cmd, ...args); assert.equal(r.code, 0, `${cmd} ${args.join(' ')}\n${r.out}`); return r.out; };
const pid = (unit) => must('systemctl', 'show', unit, '-p', 'MainPID', '--value');
const panel = client(40150), signIn = () => panel.post('login', { name: 'tester', password });
const status = async () => { await panel.get('panel').catch(signIn); return panel.get('panel'); };
let bad = false;
try {
  console.log(must('bash', 'install.sh', '--install-sixm', '--name', 'Test RP', '--max-players', '8').split('\n').slice(-6).join('\n'));
  await panel.post('setup', { pin: (await fs.readFile('/var/lib/vicewarden/setup-pin', 'utf8')).trim(), name: 'tester', password });
  await until('the panel talks to the SixM service', async () => (await panel.get('state')).api);
  assert.equal((await panel.get('settings')).name, 'Test RP');
  await panel.post('backups/create');
  assert.match((await panel.post('operators/set', { id: 'sxm_0123456789', role: 'admin' })).message, /admin/);
  assert.ok((await panel.get('diagnostics')).panel.address.split(',').length > 1);
  const before = pid('sixm');
  await panel.post('server/restart', { minutes: 0 });
  assert.notEqual(pid('sixm'), before);
  console.log('ok   backup, in-game staff, addresses, restart');

  for (const args of [['stop', 'vicewarden'], ['start', 'systemd-timesyncd'], ['stop', 'vicewarden-update'], ['stop', 'vicewarden-sixm-update'], ['start', 'sixm-update']]) assert.notEqual(sh('runuser', '-u', 'sixm', '--', 'systemctl', '--no-ask-password', ...args).code, 0, args.join(' '));
  assert.notEqual(sh('runuser', '-u', 'sixm', '--', 'touch', '/opt/vicewarden/x').code, 0);
  console.log('ok   the panel user cannot touch other services or the panel files');

  must('sixm', 'auto-update', 'off');
  const versions = async () => (await panel.get('info')).versions, dropIn = '/etc/systemd/system/vicewarden-sixm-update.service.d';
  assert.equal((await panel.post('server/check')).latest, NEW);
  await fs.mkdir(dropIn, { recursive: true });
  await fs.writeFile(`${dropIn}/test.conf`, '[Service]\nEnvironment=SIXM_DOWNLOADS=file:///nowhere\n');
  must('systemctl', 'daemon-reload');
  await assert.rejects(panel.post('server/update', { minutes: 0 }), /could not read/);
  assert.match((await versions()).problem, /could not read/);
  assert.equal((await versions()).current, OLD);
  await fs.rm(dropIn, { recursive: true });
  must('systemctl', 'daemon-reload');
  assert.deepEqual(await panel.post('server/update', { minutes: 0 }), { version: NEW, now: true });
  assert.deepEqual(await versions().then((v) => [v.current, v.latest, v.problem]), [NEW, null, '']);
  assert.equal((await panel.get('state')).api, true);
  assert.equal((await panel.get('settings')).name, 'Test RP');
  await assert.rejects(panel.post('server/update', { minutes: 0 }), /newest version/);
  console.log(`ok   the button updates SixM ${OLD} to ${NEW}, also with auto-update off`);

  const gh = await fakeGitHub(40999, work);
  for (const unit of ['vicewarden', 'vicewarden-update']) {
    await fs.mkdir(`/etc/systemd/system/${unit}.service.d`, { recursive: true });
    await fs.writeFile(`/etc/systemd/system/${unit}.service.d/test.conf`, `[Service]\nEnvironment=VICEWARDEN_RELEASES=${gh.url}\n`);
  }
  must('systemctl', 'daemon-reload');
  must('systemctl', 'restart', 'vicewarden');
  await until('sign-in', signIn);
  const game = pid('sixm'), first = (await status()).current;

  await gh.publish('90.0.0', { wrong: true });
  assert.equal((await panel.post('panel/check')).latest, '90.0.0');
  await panel.post('panel/update');
  await until('a download with a wrong checksum is refused', async () => { const s = await status(); return !s.running && /checksum/.test(s.error) && s.current === first; });

  await gh.publish('91.0.0', { change: (dir) => fs.writeFile(path.join(dir, 'server.js'), 'process.exit(1);\n') });
  await panel.post('panel/update');
  await until('the old version comes back when the new one does not start', async () => { const s = await status(); return !s.running && /old one is back/.test(s.error) && s.current === first; }, 90000);

  await gh.publish('92.0.0');
  await panel.post('panel/check');
  await panel.post('panel/update');
  await until('the button updates the panel', async () => (await status()).current === '92.0.0');
  await until('the update ends well', async () => { const s = await status(); return !s.running && !s.error && !s.latest; });
  assert.equal(pid('sixm'), game, 'the game server restarted');
  assert.equal((await panel.get('state')).api, true);
  console.log('ok   the game server kept running through all updates');

  must('bash', 'install.sh', '--uninstall', '--purge');
  assert.notEqual(sh('systemctl', 'cat', 'vicewarden').code === 0 && sh('test', '-e', '/opt/vicewarden').code, 0);
  assert.equal(pid('sixm'), game);
  console.log('ok   uninstall leaves the game server alone\nPASS');
} catch (err) { bad = true; console.error(err); for (const u of ['vicewarden', 'vicewarden-update', 'vicewarden-sixm-update', 'sixm']) console.error(`--- ${u}\n${sh('journalctl', '-u', u, '-n', '40', '-o', 'cat', '--no-pager').out}`); }
process.exit(bad ? 1 : 0);
