import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startLatencyProxy } from './latencyProxy';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

it('a client that leaves while the proxy still dials the server hangs that call up', async () => {
  // never answers the upgrade, so the proxy's side stays in CONNECTING
  const server = http.createServer();
  const upgrade = once(server, 'upgrade') as Promise<[http.IncomingMessage, Socket]>;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(() => server.close());

  const link = { delayMs: 0, jitterMs: 0, loss: 0, rtoMs: 0 };
  const proxy = await startLatencyProxy(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/`, link);
  cleanups.push(() => proxy.close());

  const client = new WebSocket(`ws://127.0.0.1:${proxy.port}/`);
  await once(client, 'open');
  const [, dialled] = await upgrade;
  cleanups.push(() => dialled.destroy());
  const hungUp = once(dialled, 'end');
  dialled.resume();

  client.close();
  await expect(hungUp).resolves.toBeDefined();
});
