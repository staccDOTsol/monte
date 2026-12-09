/**
 * kash-dash: realtime telemetry plane for the Kash / toroSOL / Holosol stack.
 *
 *   POST /ingest   Mac1 telemetry hub pushes a snapshot (Bearer DASH_TOKEN)
 *   GET  /latest   last snapshot JSON
 *   GET  /stream   Server-Sent Events, one frame per snapshot
 *   GET  /ws       WebSocket, same frames
 *   GET  /         the dashboard (assets)
 *
 * All fan-out lives in one Durable Object so every viewer sees the same frame.
 */

import { publicSnapshot } from './revenue-integrity';

export interface Env {
  HUB: DurableObjectNamespace;
  ASSETS: Fetcher;
  DASH_TOKEN: string;
  BUILD_ID?: string;
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

export class Hub {
  state: DurableObjectState;
  sockets = new Set<WebSocket>();
  last = '{}';

  constructor(state: DurableObjectState) {
    this.state = state;
    state.blockConcurrencyWhile(async () => {
      this.last = (await state.storage.get<string>('latest')) ?? '{}';
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/m2' && req.method === 'POST') {
      const body = await req.text();
      await this.state.storage.put('m2', body);
      await this.state.storage.put('m2At', Date.now());
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', ...CORS } });
    }
    if (url.pathname === '/m2') {
      const body = (await this.state.storage.get<string>('m2')) ?? '{}';
      const at = (await this.state.storage.get<number>('m2At')) ?? 0;
      return new Response(JSON.stringify({ at, body }), { headers: { 'content-type': 'application/json', ...CORS } });
    }

    if (url.pathname === '/snapshot' && req.method === 'POST') {
      const body = await req.text();
      this.last = body;
      this.state.storage.put('latest', body);
      const published = publicSnapshot(body);
      let sent = 0;
      for (const ws of this.sockets) {
        try {
          ws.send(published);
          sent++;
        } catch {
          this.sockets.delete(ws);
        }
      }
      return new Response(JSON.stringify({ ok: true, fanout: sent }), {
        headers: { 'content-type': 'application/json', ...CORS },
      });
    }

    if (url.pathname === '/ws') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      this.sockets.add(server);
      try {
        server.send(publicSnapshot(this.last));
      } catch {
        /* ignore */
      }
      server.addEventListener('close', () => this.sockets.delete(server));
      server.addEventListener('error', () => this.sockets.delete(server));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/latest') {
      return new Response(publicSnapshot(this.last), { headers: { 'content-type': 'application/json', ...CORS } });
    }

    return new Response('hub', { status: 200, headers: CORS });
  }
}

/**
 * One poll per isolate, fanned out to every SSE client attached to it.
 * Without this each viewer costs its own DO read every 900ms.
 */
const sseClients = new Set<(frame: string) => void>();
let pumpTimer: ReturnType<typeof setInterval> | null = null;
let pumpStub: DurableObjectStub | null = null;
let pumpLast = '';

function startPump(stub: DurableObjectStub) {
  if (pumpTimer) return;
  pumpStub = stub;
  pumpTimer = setInterval(async () => {
    if (!sseClients.size) {
      clearInterval(pumpTimer);
      pumpTimer = null;
      return;
    }
    try {
      const r = await pumpStub!.fetch('https://hub/latest');
      const body = publicSnapshot(await r.text());
      if (body && body !== pumpLast) {
        pumpLast = body;
        const frame = `data: ${body}\n\n`;
        for (const send of sseClients) {
          try {
            send(frame);
          } catch {
            sseClients.delete(send);
          }
        }
      } else {
        for (const send of sseClients) {
          try {
            send(': keepalive\n\n');
          } catch {
            sseClients.delete(send);
          }
        }
      }
    } catch {
      /* keep pumping */
    }
  }, 250);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const stub = env.HUB.get(env.HUB.idFromName('kash2'));

    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

    if (url.pathname === '/ingest' || url.pathname === '/snapshot') {
      const auth = req.headers.get('authorization') ?? '';
      if (env.DASH_TOKEN && auth !== `Bearer ${env.DASH_TOKEN}`) {
        return new Response('unauthorized', { status: 401, headers: CORS });
      }
      const body = await req.text();
      return stub.fetch('https://hub/snapshot', { method: 'POST', body });
    }

    if (url.pathname === '/m2') {
      if (req.method === 'POST') {
        const auth = req.headers.get('authorization') ?? '';
        if (env.DASH_TOKEN && auth !== `Bearer ${env.DASH_TOKEN}`) return new Response('unauthorized', { status: 401, headers: CORS });
        const body = await req.text();
        return stub.fetch('https://hub/m2', { method: 'POST', body });
      }
      return stub.fetch('https://hub/m2');
    }

    if (url.pathname === '/version') {
      return new Response(JSON.stringify({ build: env.BUILD_ID ?? 'unset' }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });
    }

    if (url.pathname === '/latest' || url.pathname === '/stats') {
      const cache = caches.default;
      const key = new Request(`${url.origin}/latest?publication=receipt-gate-v2`);
      const hit = await cache.match(key);
      if (hit) {
        const body = await hit.text();
        return new Response(body, {
          headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=1, stale-while-revalidate=5', 'x-cache': 'HIT', ...CORS },
        });
      }
      const upstream = await stub.fetch('https://hub/latest');
      const body = publicSnapshot(await upstream.text());
      const res = new Response(body, {
        headers: { 'x-build': env.BUILD_ID ?? 'unset', 'content-type': 'application/json', 'cache-control': 'public, max-age=1, stale-while-revalidate=5', 'x-cache': 'MISS', ...CORS },
      });
      const toCache = new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=1' } });
      await cache.put(key, toCache);
      return res;
    }

    if (url.pathname === '/ws') {
      const upstream: any = await stub.fetch('https://hub/ws', { headers: req.headers });
      const client = upstream.webSocket;
      if (!client) return new Response('no websocket', { status: 500, headers: CORS });
      // The hub can outlive a Worker deployment while old sockets are attached.
      // Enforce publication at the edge too, so a new subscriber never gets a raw frame.
      const [viewer, relay] = Object.values(new WebSocketPair());
      relay.accept();
      client.addEventListener('message', (event: MessageEvent) => {
        if (typeof event.data === 'string' && relay.readyState === 1) relay.send(publicSnapshot(event.data));
      });
      client.addEventListener('close', () => relay.close(1000, 'upstream closed'));
      relay.addEventListener('close', () => client.close(1000, 'viewer closed'));
      client.addEventListener('error', () => relay.close(1011, 'upstream error'));
      relay.addEventListener('error', () => client.close(1011, 'viewer error'));
      client.accept();
      return new Response(null, { status: 101, webSocket: viewer });
    }

    if (url.pathname === '/stream') {
      const enc = new TextEncoder();
      let send: (frame: string) => void = () => {};
      const stream = new ReadableStream({
        start(ctrl) {
          const push = (frame: string) => ctrl.enqueue(enc.encode(frame));
          send = push;
          sseClients.add(push);
          startPump(stub);
          push(`retry: 1500\n\nevent: hello\ndata: {"ok":true}\n\n`);
          stub
            .fetch('https://hub/latest')
            .then((r) => r.text())
            .then((body) => {
              const published = publicSnapshot(body);
              if (published !== '{}') push(`data: ${published}\n\n`);
            })
            .catch(() => {});
        },
        cancel() {
          sseClients.delete(send);
        },
      });
      return new Response(stream, {
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
          ...CORS,
        },
      });
    }

    const assetRes = await env.ASSETS.fetch(req);
    const isDoc = url.pathname === '/' || url.pathname.endsWith('.html');
    const headers = new Headers(assetRes.headers);
    headers.set('cache-control', isDoc ? 'no-store, must-revalidate' : 'public, max-age=3600');
    headers.set('x-dash', 'kash');
    return new Response(assetRes.body, { status: assetRes.status, headers });
  },
};

