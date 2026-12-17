/**
 * Collects items and hands them over together, `delayMs` after the first one
 * of each batch. The window opens at the first item and does not stretch, so
 * a steady stream of events still flushes regularly instead of waiting for
 * silence. No `vscode` here: it is tested with fake timers.
 */
export function createBatcher<T>(args: { delayMs: number; flush: (items: T[]) => void }): {
  push(item: T): void;
  dispose(): void;
} {
  const { delayMs, flush } = args;
  let pending: T[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    push(item) {
      pending.push(item);
      timer ??= setTimeout(() => {
        const items = pending;
        pending = [];
        timer = undefined;
        flush(items);
      }, delayMs);
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      pending = [];
    },
  };
}
