// Runs as root from vicewarden-update.service. The panel can start that service and nothing more: which version is
// installed is decided here. install.sh puts the old version back when the new one does not start.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { download, latest, newer, versionOf } from './release.js';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vicewarden-'));
let code = 1;
try {
  const current = await versionOf(path.resolve(import.meta.dirname, '..')), release = await latest();
  if (!release || !newer(release.version, current)) { console.log(`ViceWarden ${current} is the newest version`); code = 0; } else {
    console.log(`Updating ViceWarden ${current} to ${release.version}`);
    code = spawnSync('bash', [path.join(await download(release, dir), 'install.sh'), '--update'], { stdio: 'inherit' }).status ?? 1;
  }
} catch (err) { console.error(`error: ${err.message}`); }
await fs.rm(dir, { recursive: true, force: true });
process.exit(code);
