// Where things are, and how the SixM server is run:
//   managed  the panel downloads SixM and runs it itself (Linux and Windows; everything under data/)
//   systemd  SixM was installed as a Linux service; install.sh sets PANEL_MODE=systemd
// Every path can be overridden, which is how the tests run against a scratch server.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const e = process.env;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = e.PANEL_MODE === 'systemd' ? 'systemd' : 'managed';
const own = path.resolve(e.PANEL_HOME || path.join(root, 'data'));
const home = mode === 'systemd' ? e.SIXM_HOME || '/srv/sixm' : own;
const serverDir = e.SIXM_SERVER_DIR || path.join(home, 'server');
export const env = {
  root, mode, home, serverDir,
  windows: process.platform === 'win32',
  bind: e.PANEL_BIND || 'private', // or one address; see network.js
  port: Number(e.PANEL_PORT || 40150),
  state: e.PANEL_STATE || (mode === 'systemd' ? '/var/lib/vicewarden' : path.join(own, 'panel')),
  binary: path.join(serverDir, 'bin', process.platform === 'win32' ? 'sixm-server.exe' : 'sixm-server'),
  data: e.SIXM_DATA || path.join(home, 'sixm-data'),
  fifo: e.SIXM_FIFO || '/run/sixm/console',
  serviceEnv: e.SIXM_ENV_FILE || '/etc/sixm/sixm.env',
  systemctl: e.PANEL_SYSTEMCTL || '/usr/bin/systemctl',
  journalctl: e.PANEL_JOURNALCTL || '/usr/bin/journalctl',
  unit: 'sixm.service',
  updateUnit: 'vicewarden-sixm-update.service',
  downloads: e.PANEL_DOWNLOADS || 'https://downloads.sixm.win/server',
};
export const joinedFile = path.join(env.state, 'joined.json');
/** Points the panel at a SixM server that was already on this machine. */
export function useServer({ serverDir, data }) {
  Object.assign(env, { serverDir, data, binary: path.join(serverDir, 'bin', path.basename(env.binary)) });
}
if (mode === 'managed') { try { useServer(JSON.parse(readFileSync(joinedFile, 'utf8'))); } catch (err) { if (err.code !== 'ENOENT') throw err; } }
