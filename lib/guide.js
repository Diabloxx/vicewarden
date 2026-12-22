// First start: puts a SixM server on this machine, step by step, so the browser can show the progress.
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { env, joinedFile, useServer } from './env.js';
import { connect } from './connect.js';
import * as detect from './detect.js';
import { downloadServer, latestVersion, placeServer } from './download.js';
import * as managed from './managed.js';
import { control, waitUp } from './sixm.js';
import { fail, readAddress, run, text, writeAtomic } from './util.js';

const exists = (p) => fs.access(p).then(() => true, () => false);
const doneFile = path.join(env.state, 'guide-done');
export const installed = async () => (await exists(path.join(env.data, 'server.toml'))) && exists(path.join(env.state, 'api.key'));
export const isDone = () => exists(doneFile);
export const finish = () => writeAtomic(doneFile, '');

const STEPS = [['download', 'Download SixM'], ['verify', 'Check the download'], ['create', 'Create the world'], ['connect', 'Connect the panel'], ['start', 'Start the server']];
const JOIN_STEPS = STEPS.slice(3);
let job = { state: 'idle', step: '', error: '', join: false };

/** Read once. With the network in it, the report looks up the name of every open connection and the whole panel waits for that. */
const glibc = (() => { process.report.excludeNetwork = true; return process.report.getReport().header.glibcVersionRuntime; })();
/** Why SixM cannot run here, or nothing. The same limits as SixM's own scripts. */
function problem() {
  if (process.arch !== 'x64') return `SixM needs an x64 processor and this machine is ${process.arch}.`;
  if (env.windows) return '';
  if (process.platform !== 'linux') return 'SixM servers run on Linux and Windows.';
  if (!glibc) return 'SixM needs a Linux with the GNU C library, such as Ubuntu 24.04 or Debian 13. Alpine is not supported.';
  const [a, b] = glibc.split('.').map(Number);
  return a > 2 || b >= 39 ? '' : `SixM needs glibc 2.39 or newer (Ubuntu 24.04, Debian 13) and this system has ${glibc}.`;
}
export async function status() {
  return {
    installed: await installed(), done: await isDone(), mode: env.mode, platform: process.platform, problem: problem(),
    system: `${os.type() === 'Windows_NT' ? 'Windows' : os.type()} ${process.arch}`, folder: env.root, port: env.port,
    found: env.mode === 'managed' && job.state === 'idle' && !(await installed()) ? await detect.find() : [], steps: job.join ? JOIN_STEPS : STEPS, job,
  };
}

export function portFree(port, host = '0.0.0.0') {
  return new Promise((resolve) => {
    const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
    s.listen({ port, host, exclusive: true });
  });
}
export function readOptions(body) {
  const plain = (v, what, limits) => { v = text(v, what, limits); return /["\\]/.test(v) ? fail(400, `${what} cannot contain quotes or backslashes`) : v; };
  const whole = (v, what, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : fail(400, `${what} must be ${min} to ${max}`));
  return { name: plain(body.name, 'Server name', { min: 1, max: 64 }), description: plain(body.description, 'Description', { max: 240 }), maxPlayers: whole(body.maxPlayers, 'Player slots', 1, 64), port: whole(body.port, 'The game port', 1024, 65535), publicAddress: readAddress(body.publicAddress) };
}

export async function install(body) {
  if (env.mode !== 'managed') fail(409, 'SixM is already installed as a service here');
  if (job.state === 'running') fail(409, 'The setup is already running');
  if (await installed()) fail(409, 'The server is already set up');
  if (problem()) fail(409, problem());
  const o = readOptions(body);
  if (o.port === env.port) fail(400, `Port ${o.port} is used by this panel. Choose another game port.`);
  if (!(await portFree(o.port))) fail(409, `Port ${o.port} is already in use on this machine, perhaps by another SixM server. Choose another game port.`);
  begin(() => work(o), 'download', false);
}
function begin(task, step, join) {
  job = { state: 'running', step, error: '', join };
  task().then(() => { job = { ...job, state: 'done', step: '' }; }, (err) => {
    console.error('setup:', err);
    job = { ...job, state: 'failed', error: err.status ? err.message : 'Something went wrong. The panel\'s own log has the details.' };
  });
}
export const reset = () => { if (job.state === 'failed') job = { state: 'idle', step: '', error: '', join: false }; };
export const look = (body) => detect.at(body.folder, body.data);

/** Takes over a SixM server that is already here: its world stays, and the panel runs it from now on. */
export async function join(body) {
  if (env.mode !== 'managed') fail(409, 'The panel is already joined to the SixM service');
  if (job.state === 'running') fail(409, 'The setup is already running');
  if (await installed()) fail(409, 'The server is already set up');
  if (problem()) fail(409, problem());
  const address = readAddress(body.publicAddress);
  const s = await detect.at(body.serverDir, body.data);
  if (s.service) fail(409, 'That server is a Linux service. Join it with sudo ./install.sh.');
  if (s.problem) fail(409, s.problem);
  if (s.running) fail(409, 'That server is running. Stop it where you started it, then try again. The panel starts it again.');
  if (s.port === env.port) fail(409, `That server uses port ${s.port}, and so does this panel. Start the panel with another PANEL_PORT.`);
  if (!(await portFree(s.port))) fail(409, `Port ${s.port} is in use by another program, so that server could not start.`);
  begin(async () => {
    const before = { serverDir: env.serverDir, data: env.data };
    useServer(s);
    try { await connectOn(s.port); await managed.saveServerSettings({ publicAddress: address }); await writeAtomic(joinedFile, JSON.stringify({ serverDir: s.serverDir, data: s.data })); }
    catch (err) { useServer(before); await fs.rm(path.join(env.state, 'api.key'), { force: true }); throw err; }
    await firstStart('The panel is joined, but the server did not come up. Open the panel: the console shows why.');
  }, 'connect', true);
}
const setStep = (name) => { job = { ...job, step: name }; };
async function connectOn(gamePort) {
  setStep('connect');
  let port = 30121;
  while (port === gamePort || port === env.port || !(await portFree(port, '127.0.0.1'))) if (++port > 30220) fail(500, 'No free port was found for the management API');
  await connect({ port });
}
async function firstStart(message) {
  setStep('start');
  await control('start');
  if (!(await waitUp(90000))) fail(500, message);
}
async function work(o) {
  await fs.mkdir(env.home, { recursive: true });
  // A retry after a later step failed keeps what is already in place.
  if (!(await exists(env.binary))) await placeServer(await downloadServer(await latestVersion(), setStep));
  setStep('create');
  await managed.saveServerSettings({ publicAddress: o.publicAddress });
  const s = managed.script({ linux: ['--configure'], windows: ['-Configure'] }, { SIXM_NAME: o.name, SIXM_DESCRIPTION: o.description, SIXM_MAX_PLAYERS: String(o.maxPlayers), SIXM_PORT: String(o.port), SIXM_ADDRESS: '0.0.0.0' });
  const r = await run(s.file, s.args, { cwd: env.home, env: s.env, timeout: 120e3 });
  if (r.code) fail(500, `SixM could not create the world: ${(r.stderr.trim() || r.stdout.trim()).slice(-600)}`);
  await connectOn(o.port);
  await firstStart('The world was created, but the server did not come up. Open the panel: the console shows why.');
}
