// Updates of the panel itself. A service install has its own root service for it (update-service.js). A panel that was started
// with the start script replaces its files and lets that script start it again.
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';
import { GIT, download, latest, newer, versionOf } from './release.js';
import { fail, run } from './util.js';

const UNIT = 'vicewarden-update.service', EVERY = 15 * 60e3; // GitHub allows 60 requests an hour
const service = env.mode === 'systemd', restarts = process.env.VICEWARDEN_RESTARTS === '1';
const current = await versionOf(env.root); // the version that runs, also after its files were replaced
let release = null, checked = 0, problem = '', running = false, waiting = false, timer, restart = () => {};
const exists = (p) => fs.access(p).then(() => true, () => false);

async function check() {
  try { release = await latest(); problem = ''; } catch (err) { problem = err.message; }
  checked = Date.now();
}
/** Looks for a new version now and every 15 minutes. again() ends the panel so that the start script runs the new one. */
export function start(again) { restart = again; check(); timer = setInterval(check, EVERY); timer.unref(); }

async function unit() {
  if (!service) return { running, error: '' };
  const r = await run(env.systemctl, ['show', UNIT, '-p', 'LoadState,ActiveState,Result']), is = Object.fromEntries(r.stdout.trim().split('\n').map((l) => l.split('=')));
  const failed = is.Result && is.Result !== 'success';
  const last = failed ? (await run(env.journalctl, ['-u', UNIT, '-n', '30', '-o', 'cat', '--no-pager'])).stdout.split('\n').filter((l) => l.startsWith('error: ')).at(-1) : '';
  return { missing: is.LoadState !== 'loaded', running: is.ActiveState === 'activating', error: failed ? last?.slice(7) || 'The update failed. See: journalctl -u vicewarden-update' : '' };
}
export async function status() {
  const u = await unit();
  return { current, latest: release && newer(release.version, current) ? release.version : null, page: release?.page, checked, problem, running: u.running, error: u.error, setup: !!u.missing, service, restarts: service || restarts, waiting };
}
export async function checkNow() { await check(); if (problem) fail(502, problem); return status(); }

export async function update({ players, busy }) {
  if (service) {
    const u = await unit();
    if (u.missing) fail(409, 'Run sudo ./install.sh once more on the server. After that the panel can update itself.');
    if (u.running) fail(409, 'An update is already running');
    const r = await run(env.systemctl, ['start', '--no-block', UNIT]);
    if (r.code) fail(502, `The update could not be started: ${r.stderr.trim().slice(0, 200)}`);
    return { restarting: true };
  }
  if (running) fail(409, 'An update is already running');
  if (waiting) fail(409, 'The update is installed. Stop the panel and start it again.');
  if (players) fail(409, 'Someone is playing. The game server restarts with the panel, so update when nobody is online.');
  await checkNow();
  if (!release || !newer(release.version, current)) fail(409, `ViceWarden ${current} is the newest version`);
  running = true;
  try {
    await busy(async () => {
      if (await exists(path.join(env.root, '.git'))) await pull(release.version); else await replace(release);
    });
  } catch (err) { fail(err.status || 500, err.message); } finally { running = false; }
  waiting = true;
  if (restarts) setTimeout(restart, 500);
  return { restarting: restarts };
}
/** A folder made with git clone follows the release tag, so git keeps working there. */
async function pull(version) {
  const git = async (...args) => { const r = await run('git', ['-C', env.root, ...args], { timeout: 120e3, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }); if (r.code) fail(409, `Git could not update this folder: ${r.stderr.trim().slice(0, 300)}`); };
  await git('fetch', '--quiet', GIT, `refs/tags/v${version}:refs/tags/v${version}`);
  await git('merge', '--quiet', '--ff-only', `v${version}`);
}
/** Swaps every file and folder of the release in. data/ and anything else in the folder is left alone. */
async function replace(next) {
  const work = path.join(env.root, '.update'), old = path.join(work, 'old');
  await fs.rm(work, { recursive: true, force: true });
  await fs.mkdir(old, { recursive: true }).catch((err) => fail(403, `The panel may not write in ${env.root}: ${err.code}`));
  const done = [];
  try {
    const from = await download(next, work);
    for (const name of (await fs.readdir(from)).filter((n) => n !== 'data')) {
      const target = path.join(env.root, name), had = await exists(target);
      if (had) await fs.rename(target, path.join(old, name));
      done.push([name, had]);
      await fs.rename(path.join(from, name), target);
    }
  } catch (err) {
    for (const [name, had] of done.reverse()) { await fs.rm(path.join(env.root, name), { recursive: true, force: true }); if (had) await fs.rename(path.join(old, name), path.join(env.root, name)); }
    throw err;
  } finally { await fs.rm(work, { recursive: true, force: true }).catch(() => {}); }
}
