// Stands in for GitHub in the update tests: serves this folder as a release with another version number.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const PARTS = ['server.js', 'package.json', 'lib', 'public', 'deploy', 'install.sh', 'start-panel.sh', 'start-panel.cmd', 'README.md'];
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
export async function copyPanel(to, version) {
  await fs.mkdir(to, { recursive: true });
  for (const p of PARTS) await fs.cp(path.join(root, p), path.join(to, p), { recursive: true });
  const file = path.join(to, 'package.json'), pkg = JSON.parse(await fs.readFile(file, 'utf8'));
  await fs.writeFile(file, JSON.stringify({ ...pkg, version: version || pkg.version }));
}
export async function fakeGitHub(port, work) {
  let current = null;
  const server = http.createServer(async (req, res) => {
    if (!current) return res.writeHead(404).end();
    if (req.url === '/latest') return res.end(JSON.stringify(current));
    res.end(await fs.readFile(path.join(work, path.basename(req.url))));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${port}/latest`,
    close: () => server.close(),
    /** change(folder) may break the release; wrong makes its checksum wrong. */
    async publish(version, { change = async () => {}, wrong } = {}) {
      const name = `vicewarden-${version}`, dir = path.join(work, name);
      await copyPanel(dir, version);
      await change(dir);
      if (spawnSync(tar, ['-czf', `${name}.tar.gz`, name], { cwd: work }).status) throw new Error('tar failed');
      const digest = createHash('sha256').update(await fs.readFile(path.join(work, `${name}.tar.gz`))).digest('hex');
      current = { tag_name: `v${version}`, assets: [{ name: `${name}.tar.gz`, digest: `sha256:${wrong ? '0'.repeat(64) : digest}`, browser_download_url: `http://127.0.0.1:${port}/${name}.tar.gz` }] };
    },
  };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function client(port) {
  let cookie = '';
  const api = async (method, route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/${route}`, { method, headers: { cookie, ...(body && { 'Content-Type': 'application/json', 'X-Panel': '1' }) }, body: body && JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
    const data = await res.json();
    if (!res.ok) throw new Error(`${route}: ${res.status} ${data.error}`);
    return data;
  };
  return { get: (route) => api('GET', route), post: (route, body = {}) => api('POST', route, body) };
}
export async function until(what, job, ms = 60000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { const v = await Promise.resolve().then(job).catch((err) => { last = err; }); if (v) { console.log(`ok   ${what}`); return v; } }
  throw new Error(`Timed out: ${what}${last ? ` (${last.message})` : ''}`);
}
