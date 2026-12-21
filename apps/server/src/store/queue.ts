/**
 * Runs store writes in order, one at a time, retrying with backoff.
 * The game never waits on the database: callers push and move on.
 */
export class WriteQueue {
  private chain: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(
    private label: string,
    private retries = 4,
    private log: (msg: string) => void = (m) => console.warn(m),
  ) {}

  push(name: string, job: () => Promise<void>) {
    this.pending++;
    this.chain = this.chain.then(async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await job();
          break;
        } catch (e) {
          if (attempt >= this.retries) {
            this.log(`[store:${this.label}] ${name} failed for good: ${(e as Error).message}`);
            break;
          }
          await new Promise((r) => setTimeout(r, 250 * 2 ** attempt));
        }
      }
      this.pending--;
    });
  }

  /** Resolves once everything queued so far has been written (or given up on). */
  flush(): Promise<void> {
    return this.chain;
  }

  get size() {
    return this.pending;
  }
}
