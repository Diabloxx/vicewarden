// Facts about the panel, the machine and the game server, and the panel's own log.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addresses } from './network.js';
import { env } from './env.js';
import * as ops from './ops.js';
import { listUsers } from './auth.js';
import { readSettings, versions } from './world.js';

const lines = [];
for (const level of ['log', 'error']) {
  const real = console[level].bind(console);
  console[level] = (...args) => {
    real(...args);
    // Node says this about its built-in SQLite on every start.
    if (/ExperimentalWarning: SQLite/.test(args[0])) return;
    const text = args.map((a) => (a instanceof Error ? a.stack : String(a))).join(' ');
    // The setup PIN is for the terminal only.
    lines.push({ time: Date.now(), level, text: text.replace(/(setup PIN )\d+/, '$1(hidden)').slice(0, 4000) });
    if (lines.length > 500) lines.shift();
  };
}
export const panelLog = () => lines;

const cpuTimes = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return { idle: a.idle + c.times.idle, total: a.total + t }; }, { idle: 0, total: 0 });
const size = (p) => fs.stat(p).then((s) => s.size, () => 0);
export async function diagnostics() {
  const a = cpuTimes(), mine = process.cpuUsage(), t = process.hrtime.bigint();
  await new Promise((r) => setTimeout(r, 400));
  const b = cpuTimes(), used = process.cpuUsage(mine), ms = Number(process.hrtime.bigint() - t) / 1e6;
  const cpus = os.cpus(), [v, settings, pkg] = await Promise.all([versions(), readSettings(), fs.readFile(path.join(env.root, 'package.json'), 'utf8').then(JSON.parse)]);
  const game = ops.state.health?.process;
  return {
    panel: { version: pkg.version, node: process.versions.node, uptime: process.uptime() * 1000, mode: env.mode, folder: env.root, state: env.state, address: addresses(env.bind, env.port).join(', '), accounts: listUsers().length, records: await size(path.join(env.state, 'records.db')) },
    host: { system: `${os.type()} ${os.release()}`, name: os.hostname(), user: os.userInfo().username, cpu: cpus[0]?.model.trim() || 'Unknown', threads: cpus.length, cpuUse: 100 * (1 - (b.idle - a.idle) / Math.max(1, b.total - a.total)), memory: os.totalmem(), memoryFree: os.availableMemory?.() ?? os.freemem(), uptime: os.uptime() * 1000 },
    server: { version: v.current, folder: env.serverDir, data: env.data, port: settings.port, world: await size(path.join(env.data, 'state/gameplay.db')) },
    processes: [{ name: 'Panel', pid: process.pid, memory: process.memoryUsage.rss(), cpu: (used.user + used.system) / 10 / ms }, ...(game ? [{ name: 'SixM server', pid: null, memory: game.working_set_bytes, cpu: game.cpu_percent }] : [])],
  };
}
