import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

test('a release that comes out while the panel runs is found without a restart', async () => {
  const { start, status } = await import('../lib/panel-update.js');
  let version = '0.0.1', down = false;
  mock.method(globalThis, 'fetch', async () => {
    if (down) throw new Error('offline');
    const name = `vicewarden-${version}.tar.gz`;
    return { ok: true, status: 200, json: async () => ({ tag_name: `v${version}`, assets: [{ name, digest: `sha256:${'a'.repeat(64)}`, browser_download_url: `https://github.com/Diabloxx/vicewarden/releases/download/v${version}/${name}` }] }) };
  });
  mock.timers.enable({ apis: ['setInterval'] });
  const wait = async () => { mock.timers.tick(15 * 60e3); await new Promise((r) => setTimeout(r, 20)); return status(); };
  start(() => {});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await status()).latest, null);
  version = '999.0.0';
  assert.equal((await wait()).latest, '999.0.0');
  down = true;
  const offline = await wait();
  assert.equal(offline.latest, '999.0.0');
  assert.match(offline.problem, /could not be reached/);
});
