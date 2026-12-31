// The server fetches URLs that users type in, so without checks someone could
// make it call internal services (Server-Side Request Forgery, SSRF).
import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['192.0.0.0', 24], ['198.18.0.0', 15], ['224.0.0.0', 3]]) {
  blocked.addSubnet(ip, bits, 'ipv4');
}
// IPv6: only global unicast (2000::/3) is allowed.
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicIp(ip) {
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4');
  // 2002::/16 (6to4) can carry a private IPv4 address inside it.
  return net.isIPv6(ip) && !/^2002:/i.test(ip) && globalV6.check(ip, 'ipv6');
}

export function parseUrl(raw) {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https URLs are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || (net.isIP(host) && !isPublicIp(host))) throw new Error('Private addresses are not allowed');
  return url;
}

// Checking inside the DNS lookup means the address we verify is the one we connect to.
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.every((a) => isPublicIp(a.address))) return callback(new Error('Private address blocked'));
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

// Resolves true when the site answers with a status below 400. Redirects are not followed.
export function checkUrl(raw) {
  return new Promise((resolve) => {
    try {
      const url = parseUrl(raw);
      const req = (url.protocol === 'https:' ? https : http).get(url, { lookup: safeLookup, signal: AbortSignal.timeout(8000) }, (res) => {
        res.destroy();
        resolve(res.statusCode < 400);
      });
      req.on('error', () => resolve(false));
    } catch {
      resolve(false);
    }
  });
}
