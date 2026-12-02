/**
 * Sliding-window per-user rate limiter for AI Product Architect endpoints.
 */

interface WindowState {
  timestamps: number[];
}

const windows = new Map<string, WindowState>();

export function checkRateLimit(
  userId: string,
  limitPerMinute: number
): { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number } {
  const now = Date.now();
  const windowMs = 60_000;
  const key = `chat:${userId}`;
  const state = windows.get(key) ?? { timestamps: [] };
  state.timestamps = state.timestamps.filter(ts => now - ts < windowMs);

  if (state.timestamps.length >= limitPerMinute) {
    const oldest = state.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    windows.set(key, state);
    return { allowed: false, retryAfterSeconds };
  }

  state.timestamps.push(now);
  windows.set(key, state);
  return { allowed: true, remaining: Math.max(0, limitPerMinute - state.timestamps.length) };
}
