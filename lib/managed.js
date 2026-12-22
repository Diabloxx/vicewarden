// Runs the SixM server as a child of the panel, through SixM's own start script, on Linux and Windows.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';
import { running } from './detect.js';
import { downloadServer, latestVersion, placeServer, tar } from './download.js';
import { fail, forPowerShell, readJson, run, sleep, writeAtomic } from './util.js';

const runFile = path.join(env.state, 'running.json');
let child = null, wanted = false, failed = false, crashes = 0, recent = [], retry = null, emit = () => {}, settings = { publicAddress: '' };
const settingsFile = path.join(env.state, 'server.json');
const say = (text) => emit(Date.now(), text);

/** SixM's start script with its arguments. Settings go in the environment, so no value is ever parsed as an option. */
export function script(args, extra = {}) {
  const environment = { ...process.env, SIXM_NONINTERACTIVE: '1', SIXM_AUTO_UPDATE: '0', SIXM_PUBLIC_ADDRESS: settings.publicAddress, SIXM_CONSOLE_HINT: 'Managed by the panel.', SIXM_REGISTER_HINT: 'save its ID and key in the panel under Settings.', ...extra };
  return env.windows
    ? { file: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(env.serverDir, 'start.ps1'), '-Data', env.data, ...args.windows], env: forPowerShell(environment) }
    : { file: 'bash', args: [path.join(env.serverDir, 'start.sh'), '--data', env.data, ...args.linux], env: environment };
}
export const serverSettings = () => settings;
export async function saveServerSettings(next) { settings = next; await writeAtomic(settingsFile, JSON.stringify(next)); }

export const unit = async () => ({ active: child ? 'active' : failed ? 'failed' : wanted ? 'activating' : 'inactive', sub: '', result: '', crashes });

async function start() {
  if (child) return;
  clearTimeout(retry);
  wanted = true; failed = false;
  const stopName = `.sixm-stop-${randomBytes(16).toString('hex')}`;
  const s = script({ linux: ['--no-update', '--', '--stop-file', stopName], windows: ['-NoUpdate', '-StopFile', stopName] });
  const mine = spawn(s.file, s.args, { env: s.env, cwd: env.home, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  mine.stopName = stopName;
  mine.gone = new Promise((resolve) => { mine.once('close', resolve); mine.once('error', (err) => { say(`The server could not be started: ${err.message}`); resolve(); }); });
  child = mine;
  mine.stdin.on('error', () => {});
  for (const stream of [mine.stdout, mine.stderr]) createInterface({ input: stream }).on('line', say);
  mine.gone.then(async (code) => {
    child = null;
    await fs.rm(path.join(env.data, stopName), { force: true }).catch(() => {});
    if (!wanted) return;
    // It ended by itself. Try again, but not forever.
    crashes++;
    recent = [...recent.filter((t) => Date.now() - t < 600e3), Date.now()];
    if (recent.length > 4) { failed = true; wanted = false; return say('The server stopped five times in ten minutes. Start it again when the problem is fixed.'); }
    say(`The server ended unexpectedly (code ${code ?? 'none'}). Starting it again in 5 seconds.`);
    retry = setTimeout(() => start().catch((err) => say(err.message)), 5000);
  });
  await writeAtomic(runFile, JSON.stringify({ pid: mine.pid, stopName, wanted: true }));
}
async function stop({ remember = true } = {}) {
  wanted = false; failed = false;
  clearTimeout(retry);
  const c = child;
  if (c) {
    await fs.writeFile(path.join(env.data, c.stopName), '');
    const ended = await Promise.race([c.gone.then(() => true), sleep(45000).then(() => false)]);
    if (!ended) { say('The server did not stop in 45 seconds and was ended.'); await endTree(c.pid); await c.gone; }
  }
  if (remember) await writeAtomic(runFile, JSON.stringify({ wanted: false }));
}
const endTree = (pid) => (env.windows ? run('taskkill', ['/PID', String(pid), '/T', '/F']) : process.kill(pid, 'SIGKILL'));
export async function control(verb) {
  if (verb !== 'start') await stop();
  if (verb !== 'stop') { recent = []; await start(); }
}
export function write(line) {
  if (!child?.stdin.writable) fail(503, 'The SixM console is not available. Is the server running?');
  child.stdin.write(line + '\n');
}

/** Panel start: a server left behind by a panel that was killed is stopped first, because its console is lost. */
export async function follow(push) {
  emit = push;
  settings = await readJson(settingsFile, settings);
  const before = await readJson(runFile, {});
  // On Windows the start script dies with the panel and the server does not, so the server itself is looked for too.
  const left = async () => {
    const pids = (await running()).filter((p) => path.relative(p.data, env.data) === '').map((p) => p.pid);
    return pids.length || !isAlive(before.pid) ? pids : [before.pid];
  };
  if (before.pid && before.stopName && (await left()).length) {
    say('Stopping the server left by the previous panel run.');
    await fs.writeFile(path.join(env.data, before.stopName), '').catch(() => {});
    let pids;
    for (const end = Date.now() + 30000; (pids = await left()).length && Date.now() < end;) await sleep(500);
    for (const pid of pids) { say('It did not stop in 30 seconds and was ended.'); await endTree(pid); }
    await fs.rm(path.join(env.data, before.stopName), { force: true });
  }
  if (before.wanted) await start();
}
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
/** Panel stop: the server goes too, and comes back with the panel. */
export async function close() { const keep = wanted; await stop({ remember: false }); await writeAtomic(runFile, JSON.stringify({ wanted: keep })).catch(() => {}); }

export async function update() {
  const version = await latestVersion(), old = (await fs.readFile(path.join(env.serverDir, 'VERSION'), 'utf8')).trim();
  if (version === old) fail(409, `SixM ${old} is the newest version`);
  await fs.access(path.dirname(env.serverDir), fs.constants.W_OK).catch(() => fail(403, `The panel may not write in ${path.dirname(env.serverDir)}, so it cannot update SixM there.`));
  const dir = await downloadServer(version), again = !!child;
  await stop();
  try {
    const backups = path.join(env.data, 'backups');
    await fs.mkdir(backups, { recursive: true });
    const r = await run(tar, ['-czf', path.join(backups, `state-${old}-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '')}Z.tar.gz`), '-C', env.data, 'state'], { timeout: 600e3 });
    if (r.code) fail(500, `The world could not be backed up, so nothing was updated: ${r.stderr.trim().slice(0, 200)}`);
    for (const f of (await fs.readdir(backups)).filter((n) => /^state-.*\.tar\.gz$/.test(n)).map((n) => path.join(backups, n)).sort().slice(0, -3)) await fs.rm(f);
    await placeServer(dir);
  } finally { if (again) await start(); }
  return version;
}
