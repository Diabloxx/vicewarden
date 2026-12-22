import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newer, readRelease } from '../lib/release.js';

const release = (over = {}, asset = {}) => ({ tag_name: 'v1.2.0', assets: [{ name: 'vicewarden-1.2.0.tar.gz', digest: `sha256:${'a'.repeat(64)}`, browser_download_url: 'https://github.com/Diabloxx/vicewarden/releases/download/v1.2.0/vicewarden-1.2.0.tar.gz', ...asset }], ...over });
test('versions are compared as numbers', () => {
  assert.deepEqual([['1.10.0', '1.9.9'], ['2.0.0', '1.99.99'], ['1.0.1', '1.0.0'], ['1.0.0', '1.0.0'], ['1.0.0', '1.0.1'], ['0.2.43.1', '0.2.43'], ['0.2.44', '0.2.43.1'], ['0.2.43', '0.2.43.1'], ['0.2.44', '0.2.44-rc.1'], ['0.2.44-rc.1', '0.2.44']].map(([a, b]) => newer(a, b)), [true, true, true, false, false, true, true, false, true, false]);
});
test('only a complete release from the project is used', () => {
  assert.equal(readRelease(release()).version, '1.2.0');
  for (const bad of [null, {}, release({ tag_name: 'v1.2.0; rm' }), release({ tag_name: '../1.2.0' }), release({ assets: [] }), release({}, { digest: null }), release({}, { name: 'other.tar.gz' }), release({}, { browser_download_url: 'https://github.com/Someone/else/releases/download/v1/x' }), release({}, { browser_download_url: 'http://github.com/Diabloxx/vicewarden/releases/download/x' })]) assert.throws(() => readRelease(bad), /not complete/);
});
