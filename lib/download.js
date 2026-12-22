// Fetches an official SixM server package and checks it the way SixM's own updater does: the published SHA-256 of the
// archive, then the checksum of every file in it.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';
import { fail, run } from './util.js';

const VERSION = /^\d+\.\d+\.\d+(\.\d+)?(-[0-9A-Za-z.]+)?$/;
const get = async (url, timeout) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout) }).catch(() => fail(502, 'downloads.sixm.win could not be reached. Check this machine\'s internet connection.'));
  return res.ok ? res : fail(502, `downloads.sixm.win answered ${res.status} for ${path.posix.basename(new URL(url).pathname)}`);
};
export async function latestVersion() {
  const v = (await (await get(`${env.downloads}/latest.txt`, 10000)).text()).trim();
  return VERSION.test(v) ? v : fail(502, 'downloads.sixm.win did not give a version');
}
const digest = (file) => new Promise((resolve, reject) => {
  const h = createHash('sha256');
  createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
});
export const tar = env.windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

// Next to the server, so putting it in place is a rename.
const scratch = () => path.join(path.dirname(env.serverDir), '.unscripted-panel-download');
/** Leaves a verified, extracted server in a scratch folder and returns its folder. */
export async function downloadServer(version, step = () => {}) {
  const name = `sixm-server-${version}-${env.windows ? 'windows' : 'linux'}-x64`, file = name + (env.windows ? '.zip' : '.tar.gz');
  const tmp = scratch();
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.mkdir(tmp, { recursive: true });
  step('download');
  const archive = path.join(tmp, file);
  await fs.writeFile(archive, Buffer.from(await (await get(`${env.downloads}/${version}/${file}`, 600e3)).arrayBuffer()));
  step('verify');
  const expected = (await (await get(`${env.downloads}/${version}/${file}.sha256`, 30000)).text()).trim().split(/\s+/)[0].toLowerCase();
  if ((await digest(archive)) !== expected) fail(502, 'The download does not match its published checksum, so it was not used. Try again.');
  const r = await run(tar, ['-xf', archive, '-C', tmp], { timeout: 300e3 });
  if (r.code) fail(500, `The package could not be extracted: ${r.stderr.trim().slice(0, 300)}`);
  const dir = path.join(tmp, name);
  for (const line of (await fs.readFile(path.join(dir, 'SHA256SUMS'), 'utf8')).split(/\r?\n/).filter(Boolean)) {
    const m = line.match(/^([0-9a-f]{64}) [ *](.+)$/i);
    if (!m || (await digest(path.join(dir, m[2]))) !== m[1].toLowerCase()) fail(502, 'A file in the download does not match its checksum, so it was not used. Try again.');
  }
  await fs.rm(archive);
  return dir;
}
/** Puts a downloaded server in place; the one before it stays in server.previous. */
export async function placeServer(dir) {
  const previous = `${env.serverDir}.previous`;
  await fs.rm(previous, { recursive: true, force: true });
  await fs.rename(env.serverDir, previous).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  try { await fs.rename(dir, env.serverDir); }
  catch (err) { await fs.rename(previous, env.serverDir).catch(() => {}); throw err; }
  await fs.rm(scratch(), { recursive: true, force: true });
}
