import { describe, expect, it } from 'vitest';
import { clientIp } from './access';

const viaCloudflare = (ip: string): string => clientIp({ 'cf-connecting-ip': ip }, '127.0.0.1', 'cloudflare');

describe('clientIp rate limit buckets', () => {
  it('counts every address in one ipv6 /64 as the same client', () => {
    const first = viaCloudflare('2001:db8:1:2::1');
    expect(viaCloudflare('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe(first);
    expect(viaCloudflare('2001:0DB8:0001:0002:0:0:0:9')).toBe(first);
    expect(clientIp({}, '2001:db8:1:2::3', undefined)).toBe(first);
  });

  it('keeps different /64 networks apart', () => {
    const seen = ['2001:db8:1:2::1', '2001:db8:1:3::1', '2001:db8::1', '2001:db8:0:2::1', 'fe80::1%eth0', '::1'].map(viaCloudflare);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('treats an ipv4 client the same on a dual-stack socket', () => {
    expect(clientIp({}, '::ffff:203.0.113.9', undefined)).toBe('203.0.113.9');
    expect(clientIp({}, '203.0.113.9', undefined)).toBe('203.0.113.9');
    expect(clientIp({}, undefined, undefined)).toBe('unknown');
  });
});
