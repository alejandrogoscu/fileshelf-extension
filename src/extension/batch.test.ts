import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBatcher } from './batch';

describe('createBatcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(): { batches: number[][]; push: (item: number) => void; dispose: () => void } {
    const batches: number[][] = [];
    const batcher = createBatcher<number>({ delayMs: 200, flush: (items) => batches.push(items) });
    return { batches, push: (item) => batcher.push(item), dispose: () => batcher.dispose() };
  }

  test('a burst becomes a single flush, 200 ms after its first item', () => {
    const { batches, push } = setup();
    for (let i = 0; i < 300; i += 1) {
      push(i);
      if (i % 6 === 5) vi.advanceTimersByTime(1); // 300 pushes over 50 ms
    }
    vi.advanceTimersByTime(149); // 199 ms after the first push
    expect(batches).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(300);
    expect(batches[0]?.slice(0, 3)).toEqual([0, 1, 2]);
  });

  test('two bursts 500 ms apart flush twice', () => {
    const { batches, push } = setup();
    push(1);
    push(2);
    vi.advanceTimersByTime(500);
    push(3);
    vi.advanceTimersByTime(500);
    expect(batches).toEqual([[1, 2], [3]]);
  });

  test('a steady stream still flushes every 200 ms instead of waiting for silence', () => {
    const { batches, push } = setup();
    for (let ms = 0; ms < 1000; ms += 10) {
      push(ms);
      vi.advanceTimersByTime(10);
    }
    expect(batches.length).toBe(5);
  });

  test('nothing pushed, nothing flushed', () => {
    const { batches } = setup();
    vi.advanceTimersByTime(1000);
    expect(batches).toEqual([]);
  });

  test('dispose drops what is pending', () => {
    const { batches, push, dispose } = setup();
    push(1);
    dispose();
    vi.advanceTimersByTime(1000);
    expect(batches).toEqual([]);
  });
});
