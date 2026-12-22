// Live state, history, countdown restarts and the daily schedule.
import path from 'node:path';
import fs from 'node:fs/promises';
import { env } from './env.js';
import { api, bus, command, control, unit, update, waitUp } from './sixm.js';
import * as records from './records.js';
import { createBackup, pruneBackups } from './world.js';
import { HttpError, fail, readJson, text, writeAtomic } from './util.js';

const settingsFile = path.join(env.state, 'settings.json');
const historyFile = path.join(env.state, 'history.json');
const auditFile = path.join(env.state, 'audit.log');

export let state = { unit: { active: 'unknown' }, api: false, players: [], countdown: null, busy: '' };
let history = [], tick = null, ticks = null;
export let settings = { restarts: { enabled: false, times: ['06:00'], warnMinutes: 10 }, backups: { enabled: true, time: '05:30', keep: 7 } };
export const getHistory = () => history;

// ---- audit -------------------------------------------------------------------------------------
export async function audit(user, action, detail = '') {
  const line = { time: Date.now(), user, action, detail: String(detail).slice(0, 500) };
  await fs.appendFile(auditFile, JSON.stringify(line) + '\n', { mode: 0o600 });
  if ((await fs.stat(auditFile)).size > 5 << 20) await fs.rename(auditFile, auditFile + '.1');
}
export async function readAudit(limit = 300) {
  const raw = await fs.readFile(auditFile, 'utf8').catch(() => '');
  return raw.trim().split('\n').filter(Boolean).slice(-limit).reverse().map((l) => JSON.parse(l));
}

// ---- state -------------------------------------------------------------------------------------
bus.on('net', (n) => { tick = n.tick_p95_us / 1000; ticks = [n.tick_p50_us, n.tick_p95_us, n.tick_p99_us, n.tick_max_us].map((v) => v / 1000); });
bus.on('joined', () => refresh());
let refreshing = null;
export function refresh() {
  refreshing ??= (async () => {
    const next = { unit: await unit(), api: false, players: [], countdown: countdown && { at: countdown.at, reason: countdown.reason, by: countdown.by }, busy: state.busy, time: Date.now(), next: nextRestart() };
    if (next.unit.active === 'active') {
      try {
        const [h, s] = await Promise.all([api.get('health'), api.get('sessions')]);
        const { resources, ...rest } = h;
        Object.assign(next, { api: true, health: { ...rest, resources: { total: resources.list.length, started: resources.list.filter((r) => r.state === 'started').length, failed: resources.failed } }, tick, ticks });
        next.players = s.sessions.map((p) => ({ session: p.session_id, identity: p.identity, name: p.name, ping: p.ping_ms, since: Date.parse(p.connected_at) }));
        records.know(next.players);
      } catch (err) { next.problem = err.message; }
    }
    state = next;
    bus.emit('state', state);
  })().catch((err) => console.error('state:', err.message)).finally(() => { refreshing = null; });
  return refreshing;
}
/** A refresh that starts now: one already under way may have read the state before the change. */
const refreshAfter = async () => { await refreshing; return refresh(); };
function sample() {
  const h = state.health;
  history.push({ t: Date.now(), up: state.api ? 1 : 0, players: state.players.length, cpu: h?.process?.cpu_percent ?? null, mem: h?.process?.working_set_bytes ?? null, tick: state.api ? tick : null });
  history = history.slice(-2880);
}
const saveHistory = () => writeAtomic(historyFile, JSON.stringify(history));

// ---- start, stop, restart ----------------------------------------------------------------------
let countdown = null;
async function exclusive(label, job) {
  if (state.busy) fail(409, `Already busy: ${state.busy}`);
  state.busy = label;
  bus.emit('state', state);
  try { return await job(); } finally { state.busy = ''; await refreshAfter(); }
}
export const whileBusy = exclusive;
export async function power(verb, reason = '') {
  if (verb !== 'start' && countdown) await cancelCountdown();
  return exclusive({ start: 'Starting', stop: 'Stopping', restart: 'Restarting' }[verb], async () => {
    // Players see this sentence when the server closes. The server may already be down.
    if (verb !== 'start' && reason) await command('restart reason', reason).catch(() => {});
    await control(verb);
    if (verb !== 'stop' && !(await waitUp())) fail(502, 'The server did not come up. The console shows why.');
  });
}
const clean = (reason) => text(reason, 'Reason', { max: 150 });

export let updateProblem = '';
/** Installs the newest SixM, which restarts the server. */
function updateSixm() {
  return exclusive('Updating SixM', async () => {
    updateProblem = '';
    try {
      const started = state.unit.active === 'active';
      await update();
      if ((started || (await unit()).active === 'active') && !(await waitUp())) fail(502, 'SixM was updated, but the server did not come up. The console shows why.');
    } catch (err) { updateProblem = err.message; throw err; }
  });
}
/** Tells players, then restarts. With nobody online there is nobody to wait for, unless keepTime is set. */
export async function restartIn(seconds, reason, by, { keepTime = false, updating = false } = {}) {
  const restart = (why) => (updating ? updateSixm() : power('restart', why)), action = updating ? 'server.update' : 'server.restart';
  reason = clean(reason);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600) fail(400, 'Choose a delay of up to 60 minutes');
  if (countdown) fail(409, 'A restart is already counting down');
  await refresh();
  if (countdown) fail(409, 'A restart is already counting down');
  if (seconds === 0 || (!keepTime && state.api && state.players.length === 0)) { await restart(reason); return { now: true }; }
  if (!state.api) fail(409, 'The server is not running');
  const mine = { at: Date.now() + seconds * 1000, reason, by };
  countdown = mine;
  try { await command('restart notice', seconds % 60 ? `${seconds}s` : String(seconds / 60), ...(reason ? [reason] : [])); }
  catch (err) { countdown = null; throw err; }
  mine.timer = setTimeout(() => {
    if (countdown !== mine) return;
    countdown = null;
    restart().then(() => audit(by, action, 'countdown finished'), (err) => { console.error('restart:', err.message); audit(by, `${action}.failed`, err.message); });
  }, seconds * 1000 + 1000);
  await refresh();
  return { now: false };
}
export async function cancelCountdown() {
  if (!countdown) fail(409, 'No restart is counting down');
  clearTimeout(countdown.timer);
  countdown = null;
  await command('restart notice', 'cancel').catch(() => {});
  await refresh();
}

// ---- schedule (the time zone of this machine) ---------------------------------------------------
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export async function saveSettings(body) {
  const r = body.restarts || {}, b = body.backups || {};
  const times = [...new Set(r.times)].sort();
  if (!Array.isArray(r.times) || times.length > 12 || !times.every((t) => TIME.test(t))) fail(400, 'Restart times look like 06:00');
  if (r.enabled && !times.length) fail(400, 'Add at least one restart time');
  if (![1, 5, 10, 15, 30].includes(r.warnMinutes)) fail(400, 'Choose how long players are warned');
  if (!TIME.test(b.time)) fail(400, 'The backup time looks like 05:30');
  if (!Number.isInteger(b.keep) || b.keep < 1 || b.keep > 60) fail(400, 'Keep 1 to 60 backups');
  settings = { restarts: { enabled: r.enabled === true, times, warnMinutes: r.warnMinutes }, backups: { enabled: b.enabled === true, time: b.time, keep: b.keep } };
  await writeAtomic(settingsFile, JSON.stringify(settings, null, 2));
  await refreshAfter();
  return settings;
}
/** The next daily restart, and whether someone called it off. */
export function nextRestart(now = Date.now()) {
  const { enabled, times } = settings.restarts;
  if (!enabled) return null;
  const at = Math.min(...[0, 1].flatMap((day) => times.map((t) => { const d = new Date(now); const [h, m] = t.split(':'); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.getTime(); })).filter((t) => t > now));
  return Number.isFinite(at) ? { at, skipped: settings.skip === at } : null;
}
export async function skipNext(on) {
  const next = nextRestart() || fail(409, 'No restart is scheduled');
  settings = { ...settings, skip: on ? next.at : undefined };
  await writeAtomic(settingsFile, JSON.stringify(settings, null, 2));
  // The warning may already be counting down.
  if (on && countdown?.by === 'schedule') await cancelCountdown();
  await refreshAfter();
}
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
let lastMinute = hhmm(Date.now());
const nextSkipped = (t) => Math.abs((settings.skip ?? 0) - t) < 60e3;
export function schedule(now = Date.now()) {
  const minute = hhmm(now);
  if (minute === lastMinute) return;
  lastMinute = minute;
  const { restarts, backups } = settings;
  if (restarts.enabled && state.api && restarts.times.includes(hhmm(now + restarts.warnMinutes * 60e3)) && !nextSkipped(now + restarts.warnMinutes * 60e3)) {
    restartIn(restarts.warnMinutes * 60, 'Scheduled restart', 'schedule', { keepTime: true })
      .then(() => audit('schedule', 'server.restart', `in ${restarts.warnMinutes} min`), (err) => audit('schedule', 'server.restart.failed', err.message));
  }
  if (backups.enabled && state.api && minute === backups.time) {
    createBackup('auto').then(async (name) => { await pruneBackups(backups.keep); await audit('schedule', 'backup.create', name); }, (err) => audit('schedule', 'backup.failed', err.message));
  }
}

export async function startOps() {
  settings = await readJson(settingsFile, settings);
  history = await readJson(historyFile, []).catch(() => []);
  await refresh();
  sample();
  setInterval(refresh, 5000);
  setInterval(sample, 30000);
  setInterval(schedule, 5000);
  const importAudit = () => { if (state.api) records.importAudit().catch((err) => console.error('audit:', err.message)); };
  importAudit();
  setInterval(importAudit, 60000);
  setInterval(() => saveHistory().catch((err) => console.error('history:', err.message)), 300e3);
}
export const stopOps = () => saveHistory().catch(() => {});
export { HttpError };
