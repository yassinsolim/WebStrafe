import type { IncomingHttpHeaders } from 'node:http';
import { isIPv6 } from 'node:net';

export interface OriginPolicy {
  /** exact origins, e.g. https://strafe.yassin.app */
  exact: ReadonlySet<string>;
  /** https hostname suffixes, e.g. -yassins-projects-11732a5e.vercel.app for one team's previews */
  hostSuffixes: readonly string[];
}

function list(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

export function readOriginPolicy(env: NodeJS.ProcessEnv): OriginPolicy {
  return {
    exact: new Set(list(env.WEBSTRAFE_ALLOWED_ORIGINS)),
    hostSuffixes: list(env.WEBSTRAFE_ALLOWED_ORIGIN_SUFFIXES),
  };
}

/**
 * Browsers always send Origin on websocket upgrades; non-browser clients
 * (bots, the bench) may omit it and are allowed. Localhost is always allowed
 * for development.
 */
export function isOriginAllowed(origin: string | undefined, policy: OriginPolicy): boolean {
  if (!origin) {
    return true;
  }
  if (policy.exact.has(origin)) {
    return true;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return true;
  }
  // suffix matches only count over https and must include the leading separator,
  // so "evil-yassins-projects.vercel.app.attacker.com" can't sneak through
  return url.protocol === 'https:'
    && policy.hostSuffixes.some((suffix) => url.hostname.endsWith(suffix) && url.hostname.length > suffix.length);
}

/**
 * Client address for rate limiting. An ipv6 client usually owns a whole /64 and
 * can use a new address for every request, so those count as one client.
 */
export function clientIp(
  headers: IncomingHttpHeaders,
  socketAddress: string | undefined,
  trustProxy: string | undefined,
): string {
  return rateLimitBucket(clientAddress(headers, socketAddress, trustProxy));
}

function rateLimitBucket(raw: string): string {
  const address = raw.split('%')[0];
  if (!isIPv6(address)) {
    return raw;
  }
  // an ipv4 client on a dual-stack socket
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) {
    return mapped[1];
  }
  const [head, tail] = address.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    // a dotted ipv4 ending fills two groups
    const endLength = end.length + (tail.includes('.') ? 1 : 0);
    while (groups.length + endLength < 8) groups.push('0');
    groups.push(...end);
  }
  const network = groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16));
  return `${network.join(':')}::/64`;
}

/**
 * X-Forwarded-For keeps whatever the client sent in front of the proxy's own
 * entry, so its first value is spoofable. Behind Fly (TRUST_PROXY=fly) the edge
 * sets Fly-Client-IP itself, and behind a Cloudflare Tunnel
 * (TRUST_PROXY=cloudflare) it sets CF-Connecting-IP; those are the only headers
 * worth trusting there.
 */
function clientAddress(
  headers: IncomingHttpHeaders,
  socketAddress: string | undefined,
  trustProxy: string | undefined,
): string {
  if (trustProxy === 'fly' || trustProxy === 'cloudflare') {
    const edge = headers[trustProxy === 'fly' ? 'fly-client-ip' : 'cf-connecting-ip'];
    if (typeof edge === 'string' && edge.length > 0) {
      return edge.trim();
    }
  } else if (trustProxy === 'xff-last') {
    // one trusted proxy in front (render): it appends the address it saw, so the
    // rightmost entry is the only one the client can't write
    const forwarded = headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      const parts = forwarded.split(',').map((v) => v.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  } else if (trustProxy === '1') {
    const forwarded = headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
  }
  return socketAddress ?? 'unknown';
}
