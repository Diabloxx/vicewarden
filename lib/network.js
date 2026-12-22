// Who may reach the panel. Unless PANEL_BIND names an address, it listens on every network of this machine and only talks to
// private addresses: this machine, the local network, and VPNs such as Tailscale.
import { BlockList, isIPv4 } from 'node:net';
import os from 'node:os';

const nearby = new BlockList();
for (const [net, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10]]) nearby.addSubnet(net, bits, 'ipv4');
nearby.addAddress('::1', 'ipv6');
nearby.addSubnet('fc00::', 7, 'ipv6');
nearby.addSubnet('fe80::', 10, 'ipv6');

export function isPrivate(address) {
  const ip = String(address || '').replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  try { return nearby.check(ip, isIPv4(ip) ? 'ipv4' : 'ipv6'); } catch { return false; }
}
/** The addresses to open in a browser. Bridges of containers and virtual machines are left out. */
export function addresses(bind, port) {
  if (bind !== 'private' && bind !== '0.0.0.0' && bind !== '::') return [`http://${bind.includes(':') ? `[${bind}]` : bind}:${port}`];
  let all = {};
  try { all = os.networkInterfaces(); } catch { /* a sandbox may forbid it; the panel works without the list */ }
  const own = Object.entries(all).filter(([name]) => !/^(docker|br-|veth|virbr|vEthernet)/.test(name)).flatMap(([, list]) => list)
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.') && (bind !== 'private' || isPrivate(a.address)));
  return ['127.0.0.1', ...own.map((a) => a.address)].map((ip) => `http://${ip}:${port}`);
}
