import { Injectable } from '@nestjs/common';

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_ADDRESSES = 10_000;

/** Blocks an address for a while after too many failed logins. Kept in memory only. */
@Injectable()
export class LoginLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  isBlocked(address: string, now = Date.now()): boolean {
    const entry = this.failures.get(address);
    if (!entry) return false;

    if (entry.resetAt <= now) {
      this.failures.delete(address);
      return false;
    }

    return entry.count >= MAX_FAILURES;
  }

  recordFailure(address: string, now = Date.now()) {
    const entry = this.failures.get(address);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }

    if (this.failures.size >= MAX_TRACKED_ADDRESSES) {
      for (const [key, value] of this.failures) {
        if (value.resetAt <= now) this.failures.delete(key);
      }
      if (this.failures.size >= MAX_TRACKED_ADDRESSES) {
        const oldest = this.failures.keys().next().value;
        if (oldest !== undefined) this.failures.delete(oldest);
      }
    }

    this.failures.set(address, { count: 1, resetAt: now + WINDOW_MS });
  }

  recordSuccess(address: string) {
    this.failures.delete(address);
  }
}
