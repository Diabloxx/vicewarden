import test from 'node:test';
import assert from 'node:assert/strict';
import { tomlGet, tomlSet } from '../lib/toml.js';
import { connectToml } from '../lib/connect.js';

const base = `# top\n[server]\nid = "abc"\nname = "Old" # shown\nmax_players = 16\n\n[access]\nallowlist = false\n\n[management_api]\n# note\nenabled = false\n`;

test('reads strings, numbers and booleans from the right section', () => {
  assert.equal(tomlGet(base, 'server', 'name'), 'Old');
  assert.equal(tomlGet(base, 'server', 'max_players'), 16);
  assert.equal(tomlGet(base, 'access', 'allowlist'), false);
  assert.equal(tomlGet(base, 'access', 'name'), undefined);
});
test('sets a key in place, adds missing keys and sections, keeps the rest', () => {
  const out = tomlSet(tomlSet(tomlSet(base, 'server', 'name', 'New'), 'access', 'maintenance_message', 'Back soon'), 'shutdown', 'grace_seconds', 5);
  assert.equal(tomlGet(out, 'server', 'name'), 'New');
  assert.equal(tomlGet(out, 'access', 'maintenance_message'), 'Back soon');
  assert.equal(tomlGet(out, 'shutdown', 'grace_seconds'), 5);
  assert.ok(out.includes('# top') && out.includes('id = "abc"'));
});
test('connecting twice changes nothing, and a new key replaces the old one', () => {
  const a = connectToml(base, 'a'.repeat(64), { name: 'Unscripted RP' });
  assert.equal(connectToml(a, 'a'.repeat(64), { name: 'Unscripted RP' }), a);
  const b = connectToml(a, 'b'.repeat(64));
  assert.equal(b.match(/\[\[management_api\.keys\]\]/g).length, 1);
  assert.ok(b.includes('b'.repeat(64)) && !b.includes('a'.repeat(64)));
  assert.equal(tomlGet(b, 'management_api', 'enabled'), true);
});
test('keeps Windows line endings', () => {
  const out = connectToml(base.replaceAll('\n', '\r\n'), 'c'.repeat(64), { name: 'New', port: 30125 });
  assert.equal(out.replaceAll('\r\n', '').includes('\n'), false);
  assert.equal(tomlGet(out, 'server', 'name'), 'New');
  assert.equal(tomlGet(out, 'management_api', 'port'), 30125);
  assert.equal(tomlGet(out, 'management_api', 'enabled'), true);
});
