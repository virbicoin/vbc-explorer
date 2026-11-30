/**
 * subscribeNewHeads() (hooks/useNewBlocks.ts): the subscription to a node's new block headers
 * over WebSocket that tells the pages when to read their data again. The socket is a fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeNewHeads } from '@/hooks/useNewBlocks';

class FakeSocket {
  static opened: FakeSocket[] = [];
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.opened.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }
  /** The node accepts the connection and answers the subscription. */
  accept() {
    this.onopen?.();
    this.message({ jsonrpc: '2.0', id: 1, result: '0xa92702c87d4e97f0' });
  }
  message(body: unknown) {
    this.onmessage?.({ data: typeof body === 'string' ? body : JSON.stringify(body) });
  }
  head(number: string) {
    this.message({
      jsonrpc: '2.0',
      method: 'eth_subscription',
      params: { subscription: '0xa92702c87d4e97f0', result: { number, hash: '0x01' } },
    });
  }
}
const Socket = FakeSocket as unknown as typeof WebSocket;
const last = () => FakeSocket.opened[FakeSocket.opened.length - 1];

beforeEach(() => {
  FakeSocket.opened = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('subscribeNewHeads', () => {
  it('subscribes to newHeads and passes on each announced height', () => {
    const heights: number[] = [];
    const states: boolean[] = [];
    subscribeNewHeads(
      'wss://ws.example',
      (height) => heights.push(height),
      (live) => states.push(live),
      Socket
    );
    expect(last().url).toBe('wss://ws.example');
    expect(last().sent).toEqual([]);
    last().onopen?.();
    expect(JSON.parse(last().sent[0])).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_subscribe',
      params: ['newHeads'],
    });
    // live only once the node has answered the subscription
    expect(states).toEqual([]);
    last().message({ jsonrpc: '2.0', id: 1, result: '0xa92702c87d4e97f0' });
    expect(states).toEqual([true]);

    last().head('0x347793');
    last().head('0x347794');
    expect(heights).toEqual([3438483, 3438484]);
  });

  it('ignores what is no head: other answers, a missing number, text that is no JSON', () => {
    const heights: number[] = [];
    subscribeNewHeads('wss://ws.example', (height) => heights.push(height), undefined, Socket);
    last().accept();
    last().message('not json');
    last().message({ jsonrpc: '2.0', id: 7, result: '0x1' });
    last().message({ jsonrpc: '2.0', method: 'eth_subscription', params: { result: {} } });
    last().message({
      jsonrpc: '2.0',
      method: 'eth_subscription',
      params: { result: { number: 'zz' } },
    });
    last().message({ jsonrpc: '2.0', method: 'other', params: { result: { number: '0x5' } } });
    expect(heights).toEqual([]);
  });

  it('connects again after the socket closes: 5 s, then 10 s, and 5 s again after a subscription', () => {
    const states: boolean[] = [];
    subscribeNewHeads(
      'wss://ws.example',
      () => {},
      (live) => states.push(live),
      Socket
    );
    last().accept();
    last().close();
    expect(states).toEqual([true, false]);
    vi.advanceTimersByTime(4999);
    expect(FakeSocket.opened).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.opened).toHaveLength(2);

    // this one closes before it subscribed: the next try waits twice as long
    last().close();
    vi.advanceTimersByTime(9999);
    expect(FakeSocket.opened).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.opened).toHaveLength(3);

    last().accept();
    last().close();
    vi.advanceTimersByTime(5000);
    expect(FakeSocket.opened).toHaveLength(4);
  });

  it('gives up a URL that never lets it subscribe, after three connections', () => {
    subscribeNewHeads('ws://127.0.0.1:1', () => {}, undefined, Socket);
    last().close();
    vi.advanceTimersByTime(5000);
    last().close();
    vi.advanceTimersByTime(10000);
    last().close();
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.opened).toHaveLength(3);
  });

  it('stop() closes the socket and does not connect again', () => {
    const states: boolean[] = [];
    const subscription = subscribeNewHeads(
      'wss://ws.example',
      () => {},
      (live) => states.push(live),
      Socket
    );
    last().accept();
    subscription.stop();
    expect(last().closed).toBe(true);
    expect(states).toEqual([true, false]);
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.opened).toHaveLength(1);

    // stopped while waiting to reconnect
    const second = subscribeNewHeads('wss://ws.example', () => {}, undefined, Socket);
    last().close();
    second.stop();
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.opened).toHaveLength(2);
  });
});
