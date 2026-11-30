'use client';

/**
 * Live updates: a page learns of a new block from the node's public WebSocket (`network.wsUrl`
 * in config.json, an `eth_subscribe` to `newHeads`) and then reads its data from the explorer's
 * API as before. The explorer itself serves no WebSocket. Without a URL, or when the socket
 * cannot be reached, the page keeps polling.
 */
import { useEffect, useRef, useState } from 'react';
import { getNetworkConfig, initializeCurrencyConfig } from '@/lib/client-config';

/**
 * The explorer stores a block a moment after the node announces it (the sync asks the node every
 * 2 s and then reads the block): the first read waits for that, the next ones follow 2 s apart.
 */
const FIRST_ASK_MS = 1500;
const ASK_AGAIN_MS = 2000;
const ASK_AT_MOST = 6;
/** A URL that cannot be reached is given up after this many failed connections in a row. */
const GIVE_UP_AFTER = 3;
const FIRST_RECONNECT_MS = 5000;
const LAST_RECONNECT_MS = 60000;

export interface HeadSubscription {
  stop(): void;
}

/**
 * Subscribes to the new block headers of a node over WebSocket and reconnects when the socket
 * closes (5 s, doubling up to a minute). `onHead` gets each announced height, `onState` whether
 * the subscription is live.
 */
export function subscribeNewHeads(
  url: string,
  onHead: (height: number) => void,
  onState: (live: boolean) => void = () => {},
  WebSocketImpl: typeof WebSocket = WebSocket
): HeadSubscription {
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let failures = 0;
  let delay = FIRST_RECONNECT_MS;

  const connect = () => {
    let subscribed = false;
    socket = new WebSocketImpl(url);
    socket.onopen = () => {
      socket?.send(
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_subscribe', params: ['newHeads'] })
      );
    };
    socket.onmessage = (event) => {
      let message: { id?: number; result?: unknown; method?: string; params?: unknown };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.id === 1 && typeof message.result === 'string') {
        subscribed = true;
        failures = 0;
        delay = FIRST_RECONNECT_MS;
        onState(true);
        return;
      }
      const height = (message.params as { result?: { number?: unknown } } | undefined)?.result
        ?.number;
      if (message.method === 'eth_subscription' && typeof height === 'string') {
        const number = Number.parseInt(height, 16);
        if (Number.isSafeInteger(number)) onHead(number);
      }
    };
    socket.onclose = () => {
      onState(false);
      if (stopped) return;
      if (!subscribed && ++failures >= GIVE_UP_AFTER) return;
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, LAST_RECONNECT_MS);
    };
  };
  connect();

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      socket?.close();
    },
  };
}

/**
 * Calls `refresh` when the node announces a block. `refresh` loads the page's data and resolves
 * to the newest block height the page now shows; it is called 1.5 s after the announcement and
 * then every 2 s (six times at most) until that height has reached the announced one. Returns
 * whether the subscription is live, so the page can poll less often while it is.
 */
export function useNewBlocks(refresh: () => Promise<number>): boolean {
  const [live, setLive] = useState(false);
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });

  useEffect(() => {
    let subscription: HeadSubscription | null = null;
    let unmounted = false;
    let announced = 0;
    let asking = false;

    const catchUp = async () => {
      if (asking) return;
      asking = true;
      for (let tries = 0; tries < ASK_AT_MOST && !unmounted; tries++) {
        await new Promise((resolve) =>
          setTimeout(resolve, tries === 0 ? FIRST_ASK_MS : ASK_AGAIN_MS)
        );
        if (unmounted) break;
        const shown = await latest.current().catch(() => 0);
        if (shown >= announced) break;
      }
      asking = false;
    };

    void initializeCurrencyConfig().then(() => {
      const { wsUrl } = getNetworkConfig();
      // a page served over https may only open a wss: socket
      if (unmounted || !wsUrl || (location.protocol === 'https:' && !wsUrl.startsWith('wss:'))) {
        return;
      }
      subscription = subscribeNewHeads(
        wsUrl,
        (height) => {
          announced = Math.max(announced, height);
          void catchUp();
        },
        setLive
      );
    });

    return () => {
      unmounted = true;
      subscription?.stop();
    };
  }, []);

  return live;
}
