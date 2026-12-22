// Finds SixM servers that are already on this machine, so the panel can be joined to one of them.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env } from './env.js';
import { fail, forPowerShell, run, text } from './util.js';
import { tomlGet } from './toml.js';

const BINARY = env.windows ? 'sixm-server.exe' : 'sixm-server';
const SERVICE = '/srv/sixm/server';
const exists = (p) => fs.access(p).then(() => true, () => false);
const isServer = (dir) => exists(path.join(dir, 'bin', BINARY));
const real = (p) => fs.realpath(p).catch(() => path.resolve(p));
/** Whether two paths are the same folder, also through links and Windows short names such as RUNNER~1. */
export const same = async (a, b) => path.relative(await real(a), await real(b)) === '';
/** Running servers that use this data folder. */
export async function runningIn(data, live) {
  const out = [];
  for (const p of live || await running()) if (await same(p.data, data)) out.push(p);
  return out;
}

/** Running SixM servers with their folders. Processes of other users are listed too where the system shows them. */
export async function running() {
  const out = [];
  const add = (pid, args) => {
    const i = args.indexOf('--data');
    if (path.basename(args[0] || '') === BINARY && args[i + 1] && i > 0) out.push({ pid, serverDir: path.dirname(path.dirname(args[0])), data: args[i + 1] });
  };
  if (env.windows) {
    const r = await run('powershell.exe', ['-NoProfile', '-Command', `ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter "Name='${BINARY}'" | Select-Object ProcessId,CommandLine)`], { timeout: 20000, env: forPowerShell() });
    if (r.code) console.error(`Could not list the running servers: ${r.stderr.trim().slice(0, 500)}`);
    let rows = [];
    try { rows = JSON.parse(r.stdout || '[]'); } catch { /* nothing readable */ }
    for (const p of rows) add(p.ProcessId, [...String(p.CommandLine || '').matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]));
  } else {
    for (const pid of (await fs.readdir('/proc').catch(() => [])).filter((n) => /^\d+$/.test(n))) {
      add(Number(pid), (await fs.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0'));
    }
  }
  return out;
}

async function inspect(serverDir, data, live) {
  const service = !env.windows && await same(serverDir, SERVICE) && await same(data, '/srv/sixm/sixm-data');
  const out = { serverDir, data, service, version: (await fs.readFile(path.join(serverDir, 'VERSION'), 'utf8').catch(() => '')).trim(), name: '', port: null, running: (await runningIn(data, live)).length > 0, problem: '' };
  if (service) return out;
  try {
    const toml = await fs.readFile(path.join(data, 'server.toml'), 'utf8');
    out.name = tomlGet(toml, 'server', 'name') || '';
    out.port = tomlGet(toml, 'network', 'port') || null;
    for (const p of [data, path.join(data, 'server.toml'), path.join(data, 'state')]) await fs.access(p, fs.constants.R_OK | fs.constants.W_OK);
  } catch (err) {
    out.problem = err.code === 'ENOENT' ? `It has no world yet (${path.join(data, 'server.toml')} is missing). Start it once, or install a new server.` : 'Its files belong to another user. Run the panel as that user.';
  }
  if (!out.problem && !(await exists(path.join(serverDir, env.windows ? 'start.ps1' : 'start.sh')))) out.problem = 'Its start script is missing, so this is not a complete SixM server.';
  return out;
}

/** Looks at running servers and the usual places. It does not search the whole disk. */
export async function find() {
  const live = await running(), dirs = [], found = [];
  const home = os.homedir();
  const roots = [home, ...['Downloads', 'Desktop', 'Documents', 'sixm', 'SixM', 'servers'].map((d) => path.join(home, d)), env.root, path.dirname(env.root), process.cwd(),
    ...(env.windows ? ['C:\\', 'C:\\SixM', 'D:\\', 'D:\\SixM'] : ['/opt', '/opt/sixm'])];
  for (const root of new Set(roots)) {
    for (const d of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!d.isDirectory() || !/sixm|server/i.test(d.name) || d.name.endsWith('.previous')) continue;
      const dir = path.join(root, d.name);
      if (await isServer(dir)) dirs.push(dir);
      else for (const s of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) if (s.isDirectory() && !s.name.endsWith('.previous') && (await isServer(path.join(dir, s.name)))) dirs.push(path.join(dir, s.name));
    }
  }
  const add = async (serverDir, data) => {
    for (const f of found) if (await same(f.data, data)) return;
    found.push(await inspect(serverDir, data, live));
  };
  if (!env.windows && (await isServer(SERVICE)) && (await exists('/etc/systemd/system/sixm.service'))) await add(SERVICE, '/srv/sixm/sixm-data');
  for (const p of live) await add(p.serverDir, p.data);
  for (const dir of dirs) await add(dir, path.join(path.dirname(dir), 'sixm-data'));
  return found;
}

/** The server in a folder the user typed: the server folder itself or the one around it. */
export async function at(folder, data) {
  folder = text(folder, 'The folder', { min: 1, max: 500 });
  data = text(data, 'The data folder', { max: 500 });
  if (!path.isAbsolute(folder) || (data && !path.isAbsolute(data))) fail(400, `Enter the full path, such as ${env.windows ? 'C:\\SixM\\server' : '/home/you/sixm/server'}`);
  folder = path.resolve(folder);
  const inside = (await fs.readdir(folder).catch(() => [])).filter((n) => !n.endsWith('.previous')).map((n) => path.join(folder, n));
  for (const dir of [folder, ...inside]) if (await isServer(dir)) return inspect(dir, data ? path.resolve(data) : path.join(path.dirname(dir), 'sixm-data'), await running());
  return fail(404, `No SixM server was found in ${folder}. It is the folder that contains bin${path.sep}${BINARY}.`);
}
