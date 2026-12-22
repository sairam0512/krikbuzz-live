/**
 * Sliding-window rate limiter supporting both Redis (multi-instance) and in-memory fallback.
 * Default for Fan Chat (M5): 5 messages per 10 seconds per user.
 */
class SlidingWindowRateLimiter {
  constructor({ maxRequests = 5, windowMs = 10000, redisClient = null } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.redisClient = redisClient;
    this.buckets = new Map();
  }

  setRedisClient(client) {
    this.redisClient = client;
  }

  async consume(key) {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    if (this.redisClient) {
      try {
        const redisKey = `krikbuzz:rl:${key}`;
        const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;
        const multi = this.redisClient.multi();
        multi.zremrangebyscore(redisKey, 0, cutoff);
        multi.zcard(redisKey);
        const results = await multi.exec();
        const currentCount = Number(results?.[1]?.[1] || 0);

        if (currentCount >= this.maxRequests) {
          const oldest = await this.redisClient.zrange(redisKey, 0, 0, 'WITHSCORES');
          const oldestTs = oldest && oldest[1] ? Number(oldest[1]) : now;
          const retryAfterMs = Math.max(200, oldestTs + this.windowMs - now);
          return { allowed: false, remaining: 0, retryAfterMs };
        }

        await this.redisClient
          .multi()
          .zadd(redisKey, now, member)
          .pexpire(redisKey, this.windowMs + 1000)
          .exec();

        return {
          allowed: true,
          remaining: Math.max(0, this.maxRequests - currentCount - 1),
          retryAfterMs: 0,
        };
      } catch {
        // Fall through to in-memory limiter if Redis hiccups
      }
    }

    const timestamps = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(200, oldest + this.windowMs - now);
      this.buckets.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);

    // Opportunistic cleanup to prevent unbounded growth
    if (this.buckets.size > 5000) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterMs: 0,
    };
  }
}

module.exports = { SlidingWindowRateLimiter };
