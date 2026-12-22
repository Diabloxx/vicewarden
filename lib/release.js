// Finds, downloads and checks a ViceWarden release. Used by the panel and, as root, by the update service, so it reads no
// panel settings and trusts nothing the panel could have written.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const REPO = 'Diabloxx/vicewarden';
// The tests point these at a server of their own.
const SOURCE = process.env.VICEWARDEN_RELEASES || `https://api.github.com/repos/${REPO}/releases/latest`;
export const GIT = process.env.VICEWARDEN_GIT || `https://github.com/${REPO}.git`;
const ASSETS = process.env.VICEWARDEN_RELEASES ? new URL('.', SOURCE).href : `https://github.com/${REPO}/releases/download/`;
const MAX = 20 << 20;

const get = async (url, timeout) => {
  const res = await fetch(url, { headers: { 'User-Agent': 'vicewarden' }, signal: AbortSignal.timeout(timeout) }).catch(() => { throw new Error('GitHub could not be reached. Check this machine\'s internet connection.'); });
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests from this address. Try again in an hour.');
  return res;
};
/** Also for SixM, which has versions such as 0.2.43.1 and 0.2.44-rc.1. A release is newer than its candidates. */
export const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('-')[0].split('.').map(Number));
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return b.includes('-') && !a.includes('-');
};
export const versionOf = async (dir) => JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8')).version;

/** Checks what GitHub says about a release: { version, url, sha256, page }. */
export function readRelease(r) {
  const version = String(r?.tag_name).match(/^v(\d{1,6}\.\d{1,6}\.\d{1,6})$/)?.[1], asset = version && r.assets?.find((a) => a.name === `vicewarden-${version}.tar.gz`);
  const sha256 = String(asset?.digest).match(/^sha256:([0-9a-f]{64})$/)?.[1], url = String(asset?.browser_download_url);
  if (!sha256 || !url.startsWith(ASSETS)) throw new Error('The newest release on GitHub is not complete. Try again later.');
  return { version, url, sha256, page: `https://github.com/${REPO}/releases/tag/v${version}` };
}
/** The newest release, or null when there is none yet. */
export async function latest() {
  const res = await get(SOURCE, 15000);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}. Try again later.`);
  return readRelease(await res.json());
}
/** Downloads a release into dir and returns the folder with its files. */
export async function download(release, dir) {
  const res = await get(release.url, 120e3);
  if (!res.ok) throw new Error(`The download failed with ${res.status}. Try again later.`);
  const chunks = [];
  let size = 0;
  for await (const c of res.body) { size += c.length; if (size > MAX) throw new Error('The download is larger than a release can be, so it was not used.'); chunks.push(c); }
  const data = Buffer.concat(chunks);
  if (createHash('sha256').update(data).digest('hex') !== release.sha256) throw new Error('The download does not match its checksum, so it was not used.');
  const file = path.join(dir, 'release.tar.gz'), tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  await fs.writeFile(file, data);
  await new Promise((resolve, reject) => execFile(tar, ['-xzf', file, '-C', dir, ...(process.platform === 'win32' ? [] : ['--no-same-owner'])], { timeout: 60000, windowsHide: true }, (err, out, stderr) => (err ? reject(new Error(`The download could not be extracted: ${(stderr || err.message).trim().slice(0, 200)}`)) : resolve())));
  await fs.rm(file);
  const folder = path.join(dir, `vicewarden-${release.version}`);
  if (await versionOf(folder).catch(() => '') !== release.version) throw new Error('The download is not the version it says it is, so it was not used.');
  return folder;
}
