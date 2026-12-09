import type { RlnApi } from "./types.js";

/** Async readers-writer lock. Writers are preferred so a backup cannot be starved by polling. */
export class RwLock {
  private readers = 0;
  private writer = false;
  private waitingWriters = 0;
  private queue: Array<() => void> = [];

  private wake(): void {
    const q = this.queue;
    this.queue = [];
    for (const fn of q) fn();
  }

  async acquireShared(): Promise<() => void> {
    while (this.writer || this.waitingWriters > 0) await new Promise<void>((r) => this.queue.push(r));
    this.readers++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.readers--;
      this.wake();
    };
  }

  async acquireExclusive(): Promise<() => void> {
    this.waitingWriters++;
    try {
      while (this.writer || this.readers > 0) await new Promise<void>((r) => this.queue.push(r));
    } finally {
      this.waitingWriters--;
    }
    this.writer = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.writer = false;
      this.wake();
    };
  }
}

/**
 * Wraps an RlnApi so ordinary calls share the node while a lock/backup/unlock cycle runs with
 * exclusive access (RLN's /backup requires the node to be locked).
 */
export class GatedRln {
  readonly lock = new RwLock();
  readonly api: RlnApi;

  constructor(private readonly inner: RlnApi) {
    const gate = this.lock;
    this.api = new Proxy(inner, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if (typeof value !== "function") return value;
        return async (...args: unknown[]) => {
          const release = await gate.acquireShared();
          try {
            return await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          } finally {
            release();
          }
        };
      },
    });
  }

  /** Run `fn` with exclusive access to the raw (ungated) API. */
  async exclusive<T>(fn: (raw: RlnApi) => Promise<T>): Promise<T> {
    const release = await this.lock.acquireExclusive();
    try {
      return await fn(this.inner);
    } finally {
      release();
    }
  }
}

