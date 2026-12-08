/**
 * Token bucket for actions that reach the agent. A key-repeat loop or a
 * generated expression can dispatch actions without user intent; renders are
 * cheap and stay unlimited, agent turns are not.
 */
export class A2uiEventLimiter {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity = 5,
    private readonly refillMs = 500,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  take(): boolean {
    const now = this.now();
    if (now > this.last) {
      this.tokens = Math.min(this.capacity, this.tokens + (now - this.last) / this.refillMs);
      this.last = now;
    }
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
