const { EventEmitter } = require('events');

/**
 * PubSubBus provides real-time cross-instance fan-out.
 * - Uses Redis pub/sub (ioredis) when REDIS_URL is configured (G1 multi-instance scaling).
 * - Falls back seamlessly to an in-process EventEmitter when REDIS_URL is omitted.
 */
class PubSubBus {
  constructor({ redisUrl = '', instanceId = 'local' } = {}) {
    this.redisUrl = redisUrl;
    this.instanceId = instanceId;
    this.mode = 'memory';
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(500);
    this.pub = null;
    this.sub = null;
    this.channelPrefix = 'krikbuzz:channel:';
  }

  async init() {
    if (!this.redisUrl) {
      this.mode = 'memory';
      return;
    }

    try {
      const Redis = require('ioredis');
      this.pub = new Redis(this.redisUrl, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
      });
      this.sub = new Redis(this.redisUrl, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
      });

      this.pub.on('error', (err) => {
        console.warn('[PubSub] Redis pub error:', err.message);
      });
      this.sub.on('error', (err) => {
        console.warn('[PubSub] Redis sub error:', err.message);
      });

      await Promise.all([this.pub.connect(), this.sub.connect()]);
      await this.sub.psubscribe(`${this.channelPrefix}*`);

      this.sub.on('pmessage', (_pattern, fullChannel, rawMessage) => {
        const channel = fullChannel.slice(this.channelPrefix.length);
        try {
          const payload = JSON.parse(rawMessage);
          this.emitter.emit(channel, payload);
        } catch (err) {
          console.warn('[PubSub] Failed to parse Redis message:', err.message);
        }
      });

      this.mode = 'redis';
    } catch (err) {
      console.warn('[PubSub] Redis unavailable, falling back to in-memory bus:', err.message);
      await this.closeRedisOnly();
      this.mode = 'memory';
    }
  }

  async publish(channel, payload) {
    if (this.mode === 'redis' && this.pub) {
      await this.pub.publish(`${this.channelPrefix}${channel}`, JSON.stringify(payload));
      return;
    }
    // In-memory delivery
    this.emitter.emit(channel, payload);
  }

  subscribe(channel, listener) {
    this.emitter.on(channel, listener);
    return () => this.emitter.off(channel, listener);
  }

  getRedisClient() {
    return this.mode === 'redis' ? this.pub : null;
  }

  async closeRedisOnly() {
    try {
      if (this.sub) await this.sub.quit();
    } catch (_) {}
    try {
      if (this.pub) await this.pub.quit();
    } catch (_) {}
    this.pub = null;
    this.sub = null;
  }

  async close() {
    this.emitter.removeAllListeners();
    await this.closeRedisOnly();
  }
}

module.exports = { PubSubBus };
