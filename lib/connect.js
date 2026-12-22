// Creates the panel's API key and turns on SixM's management API. Used by the setup guide, and by install.sh as the sixm
// user:  node connect.js [server name]
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';
import { sha256, writeAtomic } from './util.js';
import { keepLines, tomlGet, tomlSet } from './toml.js';

const KEY_NAME = 'unscripted-panel';

export const connectToml = (source, hash, options) => keepLines(source, (s) => edit(s, hash, options));
function edit(source, hash, { name = '', port } = {}) {
  let out = source;
  if (name) out = tomlSet(out, 'server', 'name', name);
  out = tomlSet(out, 'management_api', 'enabled', true);
  if (port || tomlGet(out, 'management_api', 'port') === undefined) out = tomlSet(out, 'management_api', 'port', port || 30121);
  if ((tomlGet(out, 'management_api', 'requests_per_minute') ?? 0) < 600) out = tomlSet(out, 'management_api', 'requests_per_minute', 600);
  out = tomlSet(out, 'access.assignments', `"api:${KEY_NAME}"`, ['owner']);
  const block = new RegExp(`(\\[\\[management_api\\.keys\\]\\]\\s*\\nname = "${KEY_NAME}"\\s*\\nsha256 = ")[0-9a-f]{64}"`);
  if (block.test(out)) return out.replace(block, `$1${hash}"`);
  return `${out.replace(/\n*$/, '\n')}\n[[management_api.keys]]\nname = "${KEY_NAME}"\nsha256 = "${hash}"\n`;
}

/** Returns whether server.toml changed; a running server needs a restart then. */
export async function connect(options) {
  await fs.mkdir(env.state, { recursive: true, mode: 0o700 });
  const keyFile = path.join(env.state, 'api.key');
  let key = await fs.readFile(keyFile, 'utf8').then((s) => s.trim(), () => '');
  if (!key) { key = `msx_${randomBytes(32).toString('hex')}`; await writeAtomic(keyFile, key + '\n'); }
  const file = path.join(env.data, 'server.toml');
  const old = await fs.readFile(file, 'utf8');
  const next = connectToml(old, sha256(key), options);
  if (next === old) return false;
  await writeAtomic(path.join(env.state, 'server.toml.before-panel'), old);
  await writeAtomic(file, next);
  return true;
}

if (process.argv[1] && path.basename(process.argv[1]) === 'connect.js') {
  process.umask(0o077);
  const name = process.argv[2] || '';
  if (name.length > 64 || /["\\\u0000-\u001f]/.test(name)) throw new Error('The server name must be 1 to 64 characters without quotes or backslashes');
  console.log((await connect({ name })) ? 'changed' : 'unchanged');
}
