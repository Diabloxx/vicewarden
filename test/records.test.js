import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const home = await fs.mkdtemp(path.join(os.tmpdir(), 'panel-test-'));
process.env.PANEL_HOME = home;
delete process.env.PANEL_MODE;
await fs.mkdir(path.join(home, 'panel'));
const records = await import('../lib/records.js');
const { bus } = await import('../lib/sixm.js');
const detect = await import('../lib/detect.js');
records.open();
after(async () => { records.close(); await fs.rm(home, { recursive: true, force: true }); });

test('kicks and bans are read from console commands', () => {
  assert.deepEqual(records.parseCommand('kick 7 "being rude"'), { type: 'kick', session: '7', reason: 'being rude' });
  assert.deepEqual(records.parseCommand('ban add sixm:sxm_1 7d bad words'), { type: 'ban', identity: 'sixm:sxm_1', length: '7d', reason: 'bad words' });
  assert.deepEqual(records.parseCommand('ban add "sixm:sxm_1" "say \\"hi\\""'), { type: 'ban', identity: 'sixm:sxm_1', length: '', reason: 'say "hi"' });
  assert.deepEqual(records.parseCommand('ban remove sixm:sxm_1'), { type: 'unban', identity: 'sixm:sxm_1' });
  for (const line of ['ban list', 'kick', 'kick bob', 'players', '']) assert.equal(records.parseCommand(line), null);
});
test('every way out has a cause', () => {
  const cause = (c, kicked) => records.causeOf({ cause: c }, kicked);
  assert.deepEqual([cause('client_bye'), cause('server_close'), cause('timeout_send_error'), cause('protocol_error'), cause('reject', true), cause('something_new')], ['left', 'server', 'timeout', 'lost', 'kick', 'lost']);
});
test('a line that is read twice counts once, and refused players are not drops', () => {
  const t = Date.now(), log = (time, data) => bus.emit('log', { time, data });
  records.know([{ session: '1', identity: 'sixm:sxm_1', name: 'Ann' }]);
  for (let i = 0; i < 2; i++) log(t, { event: 'cleanup', session: 1, cause: 'client_bye', connected_ms: 5000 });
  log(t + 1, { event: 'login_refused', session: 2, reason: 'refused: banned' });
  log(t + 2, { event: 'cleanup', session: 2, cause: 'client_bye' });
  assert.deepEqual(records.drops(0).drops, [[t, 'left']]);
  assert.deepEqual(records.events().map((e) => [e.kind, e.name, e.detail]), [['leave', 'Ann', '5000'], ['refused', '', 'banned']]);
});
test('players who are online when the server closes are counted once', () => {
  const t = Date.now() + 1000, log = (time, data) => bus.emit('log', { time, data });
  log(t, { event: 'listen', port: 1 });
  records.know([{ session: '7', identity: 'sixm:sxm_7', name: 'Bo', since: t - 4000 }, { session: '8', identity: 'sixm:sxm_8', name: 'Cy', since: t }]);
  log(t + 1, { event: 'cleanup', session: 8, cause: 'client_bye' });
  records.know([{ session: '8', identity: 'sixm:sxm_8', name: 'Cy', since: t }]);
  log(t + 2, { event: 'gameplay_stopped' });
  log(t + 3, { event: 'cleanup', session: 7, cause: 'server_close' });
  log(t + 4, { event: 'listen', port: 1 });
  assert.deepEqual(records.drops(t).drops, [[t + 1, 'left'], [t + 2, 'server']]);
});
test('a server is found by its folder, or by the one around it', async () => {
  const dir = path.join(home, 'games', 'sixm-server-1.0.0'), bin = process.platform === 'win32' ? 'sixm-server.exe' : 'sixm-server';
  await fs.mkdir(path.join(dir, 'bin'), { recursive: true });
  await fs.mkdir(path.join(home, 'games', 'sixm-data', 'state'), { recursive: true });
  for (const f of [path.join('bin', bin), 'start.sh', 'start.ps1']) await fs.writeFile(path.join(dir, f), '');
  await fs.writeFile(path.join(dir, 'VERSION'), '1.0.0\n');
  assert.match((await detect.at(dir)).problem, /no world yet/);
  await fs.writeFile(path.join(home, 'games', 'sixm-data', 'server.toml'), '[server]\nname = "Mine"\n[network]\nport = 31000\n');
  for (const folder of [dir, path.join(home, 'games')]) {
    const s = await detect.at(folder);
    assert.deepEqual([s.name, s.port, s.version, s.serverDir, s.running, s.problem], ['Mine', 31000, '1.0.0', dir, false, '']);
  }
  await assert.rejects(detect.at(path.join(home, 'panel')), /No SixM server/);
  await assert.rejects(detect.at('games'), /full path/);
});
