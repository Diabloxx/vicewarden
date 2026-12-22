// Everything that talks to the SixM server: its management API, console FIFO, systemd unit and journal.
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';
import { HttpError, fail, run, sleep, text } from './util.js';
import { tomlGet } from './toml.js';
import * as managed from './managed.js';

const own = env.mode === 'managed';

export const bus = new EventEmitter();
bus.setMaxListeners(200);
export const dataFile = (...p) => path.join(env.data, ...p);

// ---- management API ----------------------------------------------------------------------------
const STATUS = { 'not-found': 404, 'invalid-argument': 400, 'invalid-config': 422, 'permission-denied': 403, conflict: 409 };
async function call(method, route, body) {
  let key, toml;
  try {
    key = (await fs.readFile(path.join(env.state, 'api.key'), 'utf8')).trim();
    toml = await fs.readFile(dataFile('server.toml'), 'utf8');
  } catch { fail(503, own ? 'The panel cannot read the SixM server settings in its data folder.' : 'The panel cannot read the SixM server settings. Run the installer again.'); }
  const port = tomlGet(toml, 'management_api', 'port') || 30121;
  let res, json;
  try {
    res = await fetch(`http://127.0.0.1:${port}/api/v1/${route}`, {
      method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) },
    });
    json = await res.json();
  } catch { fail(503, 'The SixM server is not answering'); }
  if (json.ok) return json.data;
  if (res.status === 401) fail(502, own ? 'The SixM server refused this panel. Another panel may have been joined to it since.' : 'The SixM server refused the panel key. Run the installer again.');
  const err = new HttpError(STATUS[json.error?.code] || 502, json.error?.message || 'The SixM server returned an error');
  err.code = json.error?.code;
  throw err;
}
export const api = { get: (route) => call('GET', route) };
export const command = (name, ...args) => call('POST', 'commands', { command: name, args: args.map(String) });
export const commandLine = (line) => call('POST', 'commands', { line: text(line, 'Command', { min: 1, max: 1000 }) });

/**
 * The server console. Only for operators: set through the API they are stored as "website" entries, which the sixm.win
 * dashboard may overwrite; set on the console they are "local" and stay. The reply arrives in the log.
 */
export async function consoleLine(line) {
  line = text(line, 'Command', { min: 1, max: 500 });
  const reply = new Promise((resolve) => {
    const done = (v) => { clearTimeout(timer); bus.off('log', on); resolve(v); };
    const on = (l) => { if (l.data?.event === 'console') done(l.data); };
    const timer = setTimeout(() => done(null), 6000);
    bus.on('log', on);
  });
  if (own) managed.write(line);
  else await writeFifo(line);
  const r = await reply;
  if (!r) fail(504, 'The SixM console did not reply');
  if (!r.ok) fail(400, r.output || r.error || r.message || 'The SixM console refused the command');
  return r.output;
}
async function writeFifo(line) {
  let handle;
  try {
    handle = await fs.open(env.fifo, constants.O_WRONLY | constants.O_NONBLOCK);
    await handle.write(line + '\n');
  } catch { fail(503, 'The SixM console is not available. Is the server running?'); } finally { await handle?.close(); }
}

// ---- service -----------------------------------------------------------------------------------
export async function unit() {
  if (own) return managed.unit();
  const r = await run(env.systemctl, ['show', env.unit, '-p', 'ActiveState,SubState,NRestarts,Result'], { timeout: 8000 });
  const o = Object.fromEntries(r.stdout.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return { active: o.ActiveState || 'unknown', sub: o.SubState || '', result: o.Result || '', crashes: Number(o.NRestarts || 0) };
}
export async function control(verb) {
  if (own) return managed.control(verb);
  const r = await run(env.systemctl, ['--no-ask-password', verb, env.unit], { timeout: 90000 });
  if (r.code) fail(502, `systemd could not ${verb} the server: ${r.stderr.trim().split('\n')[0] || 'unknown error'}`);
}
/** Installs the newest SixM. A service install has a root service for it that runs SixM's own updater. */
export async function update() {
  if (own) return managed.update();
  const show = async (name) => Object.fromEntries((await run(env.systemctl, ['show', name, '-p', 'LoadState,ActiveState,Result'])).stdout.trim().split('\n').map((l) => l.split('=')));
  if ((await show('sixm-update.service')).ActiveState === 'activating') fail(409, 'SixM is looking for an update by itself right now. Try again in a minute.');
  if ((await show(env.updateUnit)).LoadState !== 'loaded') fail(409, 'Run sudo ./install.sh once more on the server. After that the panel can update SixM.');
  // Returns when the update is done.
  const r = await run(env.systemctl, ['--no-ask-password', 'start', env.updateUnit], { timeout: 900e3 });
  if (!r.code) return;
  const said = (await run(env.journalctl, ['-u', env.updateUnit, '-n', '60', '-o', 'cat', '--no-pager'])).stdout.split('\n').map((l) => l.match(/^(?:sixm|error): (.+)/)?.[1]).filter(Boolean).at(-1);
  fail(502, said || `The update failed. See: journalctl -u ${env.updateUnit}`);
}
export async function waitUp(ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    try { if ((await api.get('status')).state === 'running') return true; } catch { /* still starting */ }
    if ((await unit()).active === 'failed') return false;
  }
  return false;
}

// ---- log ---------------------------------------------------------------------------------------
const ring = [];
let nextId = 1;
export const recentLog = () => ring;
function push(time, message) {
  let data = null;
  if (message[0] === '{') { try { data = JSON.parse(message); } catch { /* plain text */ } }
  if (!data && !message.trim()) return;
  const line = { id: nextId++, time, data, text: data ? undefined : message.slice(0, 4000) };
  // Periodic statistics are not log lines anyone reads; the dashboard uses them.
  if (data?.event === 'net_stats') return void bus.emit('net', data);
  if (/_stats$/.test(data?.event || '')) return;
  ring.push(line);
  if (ring.length > 1500) ring.splice(0, 300);
  bus.emit('log', line);
}
let follower, stopping = false;
export async function followLog() {
  if (own) return managed.follow(push);
  follower = spawn(env.journalctl, ['-u', env.unit, '-f', '-n', '600', '-o', 'json', '--no-pager'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let rest = '';
  follower.stdout.setEncoding('utf8');
  follower.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const l of lines) {
      try {
        const j = JSON.parse(l);
        const msg = Array.isArray(j.MESSAGE) ? Buffer.from(j.MESSAGE).toString('utf8') : String(j.MESSAGE ?? '');
        push(Math.round(Number(j.__REALTIME_TIMESTAMP) / 1000), msg);
      } catch { /* not a journal line */ }
    }
  });
  follower.on('error', (err) => console.error('journalctl:', err.message));
  // After a restart of journalctl only new lines matter, but re-reading the tail is harmless: clear and refill.
  follower.on('close', () => { if (!stopping) setTimeout(() => { ring.length = 0; followLog(); }, 3000); });
}
export async function closeServer() { stopping = true; follower?.kill(); if (own) await managed.close(); }
