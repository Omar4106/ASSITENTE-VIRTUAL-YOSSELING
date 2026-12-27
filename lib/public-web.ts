import { lookup } from 'node:dns/promises';
import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';

export class BlockedDestination extends Error {}

const reserved = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [ip, prefix] = cidr.split('/');
  reserved.addSubnet(ip, Number(prefix), isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

export function publicAddress(ip: string) {
  if (isIP(ip) === 4) return !reserved.check(ip, 'ipv4');
  // Only global unicast, excluding special-purpose and transition ranges.
  return isIP(ip) === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !ip.includes('%') && !reserved.check(ip, 'ipv6');
}

async function resolvePublic(host: string, signal: AbortSignal) {
  if (isIP(host)) {
    if (!publicAddress(host)) throw new BlockedDestination();
    return host;
  }
  if (!host.includes('.') || /(?:^|\.)(?:localhost|local|internal|home\.arpa|metadata\.goog|metadata\.google\.internal)$/i.test(host)) {
    throw new BlockedDestination();
  }
  let abort: () => void = () => undefined;
  const timeout = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    const entries = await Promise.race([lookup(host, { all: true, verbatim: true }), timeout]);
    if (!entries.length || entries.some(entry => !publicAddress(entry.address))) throw new BlockedDestination();
    return (entries.find(entry => entry.family === 4) ?? entries[0]).address;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/** GET only. Resolve each URL once, pin the verified IP, retain Host and TLS hostname checks. */
export async function getPublicWeb(
  initial: URL, headers: Record<string, string>, signal: AbortSignal,
): Promise<{ response: Response; finalUrl: string }> {
  let target = initial;
  for (let hop = 0; hop <= 4; hop++) {
    signal.throwIfAborted();
    const tls = target.protocol === 'https:';
    if ((!tls && target.protocol !== 'http:') || target.port || target.username || target.password ||
        target.href.length > 8192 || (!tls && initial.protocol === 'https:')) throw new BlockedDestination();
    const host = target.hostname.replace(/^\[|\]$|\.$/g, '');
    const address = await resolvePublic(host, signal);
    const upstream = await new Promise<IncomingMessage>((resolve, reject) => {
      const get = tls ? httpsGet : httpGet;
      const request = get({
        hostname: address, agent: false, path: target.pathname + target.search,
        headers: { ...headers, Host: target.host, 'Accept-Encoding': 'identity' },
        ...(tls && !isIP(host) ? { servername: host } : {}),
        signal,
      }, resolve);
      request.on('error', reject);
    });
    const status = upstream.statusCode ?? 502;
    if ([301, 302, 303, 307, 308].includes(status)) {
      upstream.destroy();
      if (!upstream.headers.location) throw new BlockedDestination();
      const next = new URL(upstream.headers.location, target);
      if (tls && next.protocol !== 'https:') throw new BlockedDestination();
      target = next;
      continue;
    }
    if (upstream.headers['content-encoding'] && upstream.headers['content-encoding'] !== 'identity') {
      upstream.destroy();
      throw new Error('Unsupported encoding');
    }
    const safeHeaders = new Headers();
    for (const key of ['content-type', 'content-range', 'content-length']) {
      const value = upstream.headers[key];
      if (typeof value === 'string') safeHeaders.set(key, value);
    }
    const noBody = [204, 205, 304].includes(status);
    if (noBody) upstream.destroy();
    const body = noBody ? null : Readable.toWeb(upstream) as unknown as ReadableStream<Uint8Array>;
    return { response: new Response(body, { status, headers: safeHeaders }), finalUrl: target.href };
  }
  throw new BlockedDestination();
}
