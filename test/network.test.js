import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addresses, isPrivate } from '../lib/network.js';

test('only private addresses are let in', () => {
  for (const ip of ['127.0.0.1', '::1', '192.168.1.20', '10.8.0.2', '172.31.0.1', '100.101.102.103', '::ffff:192.168.1.20', 'fd7a:115c:a1e0::1', 'fe80::1%eth0']) assert.equal(isPrivate(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '::ffff:8.8.8.8', '2001:db8::1', '', undefined, 'x']) assert.equal(isPrivate(ip), false, String(ip));
});
test('a chosen address is the only one shown', () => {
  assert.deepEqual(addresses('192.168.1.5', 1), ['http://192.168.1.5:1']);
  assert.deepEqual(addresses('fd00::1', 1), ['http://[fd00::1]:1']);
  assert.equal(addresses('private', 1)[0], 'http://127.0.0.1:1');
});
