import { execFile } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs/promises';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };
export const sha256 = (v) => createHash('sha256').update(v).digest('hex');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The environment for Windows PowerShell. Started from PowerShell 7, it would inherit that one's modules, which it cannot load. */
export const forPowerShell = (vars = process.env) => Object.fromEntries(Object.entries(vars).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
export function run(file, args, { timeout = 30000, cwd, env } = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, cwd, env, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr: stderr || (err && typeof err.code !== 'number' ? err.message : '') });
    });
  });
}

/** Writes next to the target and renames, so a crash never leaves half a file. */
export async function writeAtomic(file, content, mode = 0o600) {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmp, content, { mode });
    await fs.rename(tmp, file);
  } catch (err) { await fs.rm(tmp, { force: true }); throw err; }
}

export async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
}

/** One line of user text: no control characters (they could start a second console command). */
export function text(value, what, { min = 0, max = 200 } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') fail(400, `${what} must be text`);
  value = value.trim();
  if (/[\u0000-\u001f\u007f]/.test(value)) fail(400, `${what} must be a single line`);
  if (value.length < min) fail(400, min === 1 ? `${what} is required` : `${what} must be at least ${min} characters`);
  if (value.length > max) fail(400, `${what} can be at most ${max} characters`);
  return value;
}

export function readAddress(value) {
  const address = text(value, 'Public address', { max: 253 });
  return !address || /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(address) ? address : fail(400, 'The public address is an IP address or a host name, without http:// or a port');
}

/** Runs async jobs one after another. */
export function mutex() {
  let last = Promise.resolve();
  return (job) => { const next = last.then(job, job); last = next.catch(() => {}); return next; };
}
