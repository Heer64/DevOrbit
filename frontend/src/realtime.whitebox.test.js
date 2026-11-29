/*
 * [Testing · Sprint 2 · white box] src/realtime.js, the browser side of live updates (US-24 Kanban, US-16 chat).
 * socket.io-client is replaced by a small fake socket, so every branch (shared socket, room join counting,
 * retry after a refused handshake, logout) is driven directly. No server is needed.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const fake = vi.hoisted(() => ({ sockets: [], options: [] }));

vi.mock('socket.io-client', () => ({
  io: (origin, options) => {
    const handlers = new Map();
    const socket = {
      origin,
      connected: false,
      active: false,
      emitted: [],
      connect: vi.fn(),
      disconnect: vi.fn(),
      on(name, fn) {
        if (!handlers.has(name)) handlers.set(name, new Set());
        handlers.get(name).add(fn);
        return socket;
      },
      off(name, fn) {
        handlers.get(name)?.delete(fn);
        return socket;
      },
      emit(name, payload) {
        socket.emitted.push([name, payload]);
      },
      fire(name, payload) {
        for (const fn of [...(handlers.get(name) || [])]) fn(payload);
      },
      count: (name) => handlers.get(name)?.size || 0,
    };
    fake.sockets.push(socket);
    fake.options.push(options);
    return socket;
  },
}));

const { subscribeToProjectEvent, subscribeToUserEvent, subscribeToProjectTasks, disconnectRealtime } = await import('./realtime.js');

const config = { origin: 'http://api.test', getToken: () => 'token-1' };
const latest = () => fake.sockets[fake.sockets.length - 1];

beforeEach(() => {
  disconnectRealtime();
  fake.sockets.length = 0;
  fake.options.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the shared socket', () => {
  test('one socket per tab: a second subscription reuses it', () => {
    subscribeToUserEvent(config, 'notification:created', () => {});
    subscribeToUserEvent(config, 'notification:read', () => {});
    expect(fake.sockets).toHaveLength(1);
    expect(latest().origin).toBe('http://api.test');
    expect(fake.options[0]).toMatchObject({ withCredentials: true, transports: ['websocket', 'polling'] });
  });

  test('the auth callback sends the current token, or an empty one when signed out', () => {
    let token = 'fresh';
    subscribeToUserEvent({ origin: 'o', getToken: () => token }, 'x', () => {});
    const sent = [];
    fake.options[0].auth((value) => sent.push(value));
    token = null;
    fake.options[0].auth((value) => sent.push(value));
    expect(sent).toEqual([{ token: 'fresh' }, { token: '' }]);
  });

  test('a refused handshake retries once after 5 seconds; no second timer while one waits', () => {
    vi.useFakeTimers();
    subscribeToUserEvent(config, 'x', () => {});
    const socket = latest();
    socket.fire('connect_error');
    socket.fire('connect_error'); // timer already waiting
    vi.advanceTimersByTime(4999);
    expect(socket.connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  test('no manual retry while Socket.IO is still retrying by itself', () => {
    vi.useFakeTimers();
    subscribeToUserEvent(config, 'x', () => {});
    const socket = latest();
    socket.active = true;
    socket.fire('connect_error');
    vi.advanceTimersByTime(6000);
    expect(socket.connect).not.toHaveBeenCalled();
  });

  test('logout cancels a waiting retry and closes the socket; the next subscription opens a new one', () => {
    vi.useFakeTimers();
    subscribeToUserEvent(config, 'x', () => {});
    const first = latest();
    first.fire('connect_error');
    disconnectRealtime();
    vi.advanceTimersByTime(6000);
    expect(first.connect).not.toHaveBeenCalled();
    expect(first.disconnect).toHaveBeenCalled();
    subscribeToUserEvent(config, 'x', () => {});
    expect(fake.sockets).toHaveLength(2);
  });

  test('a retry that fires after logout does nothing', () => {
    vi.useFakeTimers();
    subscribeToUserEvent(config, 'x', () => {});
    latest().fire('connect_error');
    // Simulate the timer surviving: clearTimeout is skipped, socket is gone.
    const clear = vi.spyOn(globalThis, 'clearTimeout').mockImplementation(() => {});
    disconnectRealtime();
    clear.mockRestore();
    expect(() => vi.advanceTimersByTime(6000)).not.toThrow();
  });

  test('logout with no socket open is safe', () => {
    expect(() => disconnectRealtime()).not.toThrow();
  });
});

describe('project events and room counting', () => {
  test('joins at once when already connected, and again on every reconnect', () => {
    subscribeToUserEvent(config, 'x', () => {});
    latest().connected = true;
    subscribeToProjectEvent(config, 'p1', 'task:updated', () => {});
    expect(latest().emitted).toEqual([['project:join', { projectId: 'p1' }]]);
    latest().fire('connect');
    expect(latest().emitted).toHaveLength(2);
  });

  test('does not join before the socket is connected', () => {
    subscribeToProjectEvent(config, 'p1', 'task:updated', () => {});
    expect(latest().emitted).toEqual([]);
  });

  test('events for another project are ignored; a payload without a project too', () => {
    const handler = vi.fn();
    subscribeToProjectEvent(config, 'p1', 'message:created', handler);
    latest().fire('message:created', { projectId: 'p2' });
    latest().fire('message:created', undefined);
    latest().fire('message:created', { projectId: 'p1', message: 'hi' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ projectId: 'p1', message: 'hi' });
  });

  test('the room is left only when the last subscription for it stops', () => {
    const stopChat = subscribeToProjectEvent(config, 'p1', 'message:created', () => {});
    const stopBoard = subscribeToProjectEvent(config, 'p1', 'task:updated', () => {});
    const socket = latest();
    socket.connected = true;
    stopChat();
    expect(socket.emitted).toEqual([]);
    expect(socket.count('message:created')).toBe(0);
    stopBoard();
    expect(socket.emitted).toEqual([['project:leave', { projectId: 'p1' }]]);
    expect(socket.count('connect')).toBe(0);
  });

  test('leaving while disconnected sends nothing; stopping twice never goes below zero', () => {
    const stop = subscribeToProjectEvent(config, 'p1', 'task:updated', () => {});
    stop();
    stop();
    expect(latest().emitted).toEqual([]);
  });

  test('user events are delivered and stop after unsubscribing', () => {
    const handler = vi.fn();
    const stop = subscribeToUserEvent(config, 'notification:created', handler);
    latest().fire('notification:created', { unreadCount: 1 });
    stop();
    latest().fire('notification:created', { unreadCount: 2 });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('task subscriptions (US-24 live Kanban)', () => {
  test('created and updated tasks reach onTaskUpdated; deleted tasks reach onTaskDeleted', () => {
    const updated = vi.fn();
    const deleted = vi.fn();
    const stop = subscribeToProjectTasks(config, 'p1', updated, deleted);
    const socket = latest();
    socket.fire('task:updated', { projectId: 'p1', task: { _id: 't1' } });
    socket.fire('task:created', { projectId: 'p1', task: { _id: 't2' } });
    socket.fire('task:deleted', { projectId: 'p1', taskId: 't3' });
    expect(updated.mock.calls).toEqual([[{ _id: 't1' }], [{ _id: 't2' }]]);
    expect(deleted).toHaveBeenCalledWith('t3');
    stop();
    expect(socket.count('task:updated') + socket.count('task:created') + socket.count('task:deleted')).toBe(0);
  });

  test('payloads without a task or task ID are ignored', () => {
    const updated = vi.fn();
    const deleted = vi.fn();
    subscribeToProjectTasks(config, 'p1', updated, deleted);
    latest().fire('task:updated', { projectId: 'p1' });
    latest().fire('task:created', { projectId: 'p1' });
    latest().fire('task:deleted', { projectId: 'p1' });
    expect(updated).not.toHaveBeenCalled();
    expect(deleted).not.toHaveBeenCalled();
  });

  test('without onTaskDeleted, deletions are not listened to', () => {
    subscribeToProjectTasks(config, 'p1', () => {});
    expect(latest().count('task:deleted')).toBe(0);
    expect(latest().count('task:updated')).toBe(1);
  });
});
